import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Engine, type WorkerLike } from "../src/engine/engine";

// A worker that answers after a while, and can be told to fail.
class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  static failWith: string | undefined;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  readonly seen: { type: string; texts?: string[] }[] = [];
  ended = false;

  constructor() {
    FakeWorker.all.push(this);
  }

  postMessage(message: { id: number; type: string; texts?: string[] }): void {
    this.seen.push(message);
    setTimeout(() => {
      if (this.ended) return;
      if (FakeWorker.failWith && message.type !== "load") this.onmessage?.({ data: { id: message.id, error: FakeWorker.failWith } });
      else this.onmessage?.({ data: { id: message.id, result: message.type === "embed" ? new Int8Array(message.texts!.length * 256) : new Float32Array(256) } });
    }, 10);
  }

  terminate(): void {
    this.ended = true;
  }
}

let loads = 0;
const engine = (maxWorkers = 2) =>
  new Engine({ createWorker: () => new FakeWorker(), loadModel: async () => (loads++, new ArrayBuffer(8)), maxWorkers, idleMs: 1000 });

beforeEach(() => {
  vi.useFakeTimers();
  FakeWorker.all = [];
  FakeWorker.failWith = undefined;
  loads = 0;
});
afterEach(() => vi.useRealTimers());

describe("the pool", () => {
  test("starts nothing before there is work", () => {
    engine();
    expect(FakeWorker.all).toHaveLength(0);
  });

  test("loads the model once per worker and answers in order", async () => {
    const e = engine(1);
    const answers = Promise.all([e.embed(["a", "b"]), e.question("c")]);
    await vi.advanceTimersByTimeAsync(100);
    const [vectors, question] = await answers;
    expect(vectors).toHaveLength(512);
    expect(question).toHaveLength(256);
    expect(loads).toBe(1);
    expect(FakeWorker.all[0]!.seen.map((m) => m.type)).toEqual(["load", "embed", "question"]);
  });

  test("uses more workers for a long queue, up to the limit", async () => {
    const e = engine(3);
    const all = Promise.all(Array.from({ length: 20 }, () => e.embed(["x"])));
    await vi.advanceTimersByTimeAsync(1000);
    await all;
    expect(FakeWorker.all).toHaveLength(3);
  });

  test("a question goes before waiting work", async () => {
    const e = engine(1);
    const done: string[] = [];
    const jobs = [1, 2, 3].map((n) => e.embed(["x"]).then(() => done.push(`batch ${n}`)));
    const question = e.question("now").then(() => done.push("question"));
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([...jobs, question]);
    expect(done.indexOf("question")).toBeLessThanOrEqual(1);
  });

  test("ends the workers when there is nothing to do, and starts again later", async () => {
    const e = engine(1);
    const first = e.embed(["x"]);
    await vi.advanceTimersByTimeAsync(100);
    await first;
    await vi.advanceTimersByTimeAsync(1100);
    expect(FakeWorker.all[0]!.ended).toBe(true);
    const second = e.embed(["x"]);
    await vi.advanceTimersByTimeAsync(100);
    await second;
    expect(FakeWorker.all).toHaveLength(2);
  });

  test("an error reaches the caller and the pool goes on", async () => {
    const e = engine(1);
    FakeWorker.failWith = "out of memory";
    const bad = expect(e.embed(["x"])).rejects.toThrow("out of memory");
    await vi.advanceTimersByTimeAsync(100);
    await bad;
    FakeWorker.failWith = undefined;
    const good = e.embed(["x"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await good).toHaveLength(256);
  });

  test("a worker that dies fails its job, the next job gets a new worker", async () => {
    const e = engine(1);
    const bad = expect(e.embed(["x"])).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(5);
    FakeWorker.all[0]!.onerror?.({ message: "crash" });
    await bad;
    const good = e.embed(["x"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await good).toHaveLength(256);
    expect(FakeWorker.all).toHaveLength(2);
  });

  test("after closing, waiting and new work is refused", async () => {
    const e = engine(1);
    const waiting = expect(e.embed(["x"])).rejects.toThrow(/closed/i);
    e.close();
    await waiting;
    await expect(e.embed(["x"])).rejects.toThrow(/closed/i);
    expect(FakeWorker.all.every((w) => w.ended)).toBe(true);
  });
});
