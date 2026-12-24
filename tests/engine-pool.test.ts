import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Engine, type WorkerLike } from "../src/engine/engine";

interface Message {
  type: string;
  texts?: string[];
  graphics?: boolean;
  asQuestions?: boolean;
}

// The vector of the text "5" is 5, 5, 5, ...
const vectorsOf = (texts: string[]) => Int8Array.from(texts.flatMap((t) => new Array<number>(256).fill(Number(t) || 0)));

// A worker that answers after a while, and can be told to fail.
class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  static failWith: string | undefined;
  static graphics = true; // whether this machine has a usable graphics chip
  static graphicsFail = false;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  readonly seen: Message[] = [];
  ended = false;

  constructor() {
    FakeWorker.all.push(this);
  }

  postMessage(message: Message & { id: number }): void {
    this.seen.push(message);
    setTimeout(() => {
      if (this.ended) return;
      const error = message.type === "load" ? undefined : message.graphics && FakeWorker.graphicsFail ? "device lost" : FakeWorker.failWith;
      const result = message.type === "embed" ? vectorsOf(message.texts!) : message.type === "load" ? !!message.graphics && FakeWorker.graphics : new Float32Array(256);
      this.onmessage?.({ data: error ? { id: message.id, error } : { id: message.id, result } });
    }, 10);
  }

  terminate(): void {
    this.ended = true;
  }
}

let loads = 0;
const engine = (maxWorkers = 2, graphics = false) =>
  new Engine({ createWorker: () => new FakeWorker(), loadModel: async () => (loads++, new ArrayBuffer(8)), maxWorkers, idleMs: 1000, graphics });

beforeEach(() => {
  vi.useFakeTimers();
  FakeWorker.all = [];
  FakeWorker.failWith = undefined;
  FakeWorker.graphics = true;
  FakeWorker.graphicsFail = false;
  loads = 0;
});
afterEach(() => vi.useRealTimers());

describe("the pool", () => {
  test("starts nothing before there is work", () => {
    engine();
    expect(FakeWorker.all).toHaveLength(0);
  });

  test("loads the model once per worker, and takes a question first when both come together", async () => {
    const e = engine(1);
    const answers = Promise.all([e.embed(["a", "b"]), e.question("c")]);
    await vi.advanceTimersByTimeAsync(100);
    const [vectors, question] = await answers;
    expect(vectors).toHaveLength(512);
    expect(question).toHaveLength(256);
    expect(loads).toBe(1);
    expect(FakeWorker.all[0]!.seen.map((m) => m.type)).toEqual(["load", "question", "embed"]);
  });

  test("the nearest notes are computed without loading the model", async () => {
    const e = engine(1);
    const answer = e.near(new Float32Array(256), 1);
    await vi.advanceTimersByTimeAsync(100);
    await answer;
    expect(loads).toBe(0);
    expect(FakeWorker.all[0]!.seen.map((m) => m.type)).toEqual(["near"]);
  });

  test("a worker that cannot start is an error, not silence", async () => {
    const e = new Engine({
      createWorker: () => {
        throw new Error("Workers are blocked.");
      },
      loadModel: async () => new ArrayBuffer(8),
      maxWorkers: 2,
      idleMs: 1000,
      graphics: false,
    });
    const answers = Promise.allSettled([e.embed(["a"]), e.question("b")]);
    await vi.advanceTimersByTimeAsync(100);
    for (const answer of await answers) expect(answer).toMatchObject({ status: "rejected", reason: { message: "Workers are blocked." } });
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

  test("ends the workers at once when it is told to rest", async () => {
    const e = engine();
    e.rest();
    const first = e.embed(["a"]);
    await vi.advanceTimersByTimeAsync(100);
    await first;
    expect(FakeWorker.all[0]!.ended).toBe(false);
    e.rest();
    expect(FakeWorker.all[0]!.ended).toBe(true);
    const again = e.embed(["b"]);
    await vi.advanceTimersByTimeAsync(100);
    await again;
    expect(FakeWorker.all).toHaveLength(2);
  });

  // iPadOS stops the timers of an app in the background, so the usual wait would keep the model in memory.
  test("told to rest in the middle of work, it ends the workers as soon as the work is done", async () => {
    const e = engine();
    const first = e.embed(["a"]);
    await vi.advanceTimersByTimeAsync(15);
    e.rest();
    expect(FakeWorker.all[0]!.ended).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(await first).toHaveLength(256);
    expect(FakeWorker.all[0]!.ended).toBe(true);
  });

  test("work that comes after that is done, and the workers stay for the usual time", async () => {
    const e = engine(1);
    const first = e.embed(["a"]);
    await vi.advanceTimersByTimeAsync(15);
    e.rest();
    const second = e.question("b");
    await vi.advanceTimersByTimeAsync(50);
    await Promise.all([first, second]);
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0]!.ended).toBe(false);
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

describe("with a graphics chip", () => {
  const notes = Array.from({ length: 40 }, (_, n) => [n, n + 40, n + 80].map(String));
  const all = (e: Engine) => Promise.all(notes.map((texts) => e.embed(texts)));
  const right = notes.map((texts) => vectorsOf(texts));
  const embeds = () => FakeWorker.all.flatMap((w) => w.seen.filter((m) => m.type === "embed"));

  test("one worker does a large amount of text in few large pieces, and everyone gets the right vectors", async () => {
    const answers = all(engine(4, true));
    await vi.advanceTimersByTimeAsync(200);
    expect(await answers).toEqual(right);
    expect(FakeWorker.all).toHaveLength(1);
    expect(embeds().every((m) => m.graphics)).toBe(true);
    expect(embeds().length).toBeLessThan(5);
  });

  test("work that comes while it is starting waits for it", async () => {
    const e = engine(4, true);
    const answers = all(e);
    await vi.advanceTimersByTimeAsync(5);
    const late = e.embed(["7"]);
    await vi.advanceTimersByTimeAsync(200);
    await answers;
    expect(await late).toEqual(vectorsOf(["7"]));
    expect(FakeWorker.all).toHaveLength(1);
  });

  test("notes and words to search with never share a message, because they are read differently", async () => {
    const e = engine(4, true);
    const answers = Promise.all([all(e), e.embed(["5"], true), e.embed(["6"], true), e.embed(["7"])]);
    await vi.advanceTimersByTimeAsync(300);
    const [, five, six, seven] = await answers;
    expect([five, six, seven]).toEqual([["5"], ["6"], ["7"]].map(vectorsOf));
    const words = embeds().filter((m) => m.asQuestions);
    expect(words.map((m) => m.texts)).toEqual([["5", "6"]]);
  });

  test("a few texts are not worth starting it", async () => {
    const answer = engine(4, true).embed(["1", "2"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(await answer).toEqual(vectorsOf(["1", "2"]));
    expect(FakeWorker.all.flatMap((w) => w.seen).some((m) => m.graphics)).toBe(false);
  });

  test("a question does not wait for a large piece of work", async () => {
    const e = engine(2, true);
    const answers = all(e);
    await vi.advanceTimersByTimeAsync(15);
    const question = e.question("now");
    await vi.advanceTimersByTimeAsync(200);
    await question;
    await answers;
    expect(FakeWorker.all[1]!.seen.map((m) => m.type)).toEqual(["load", "question"]);
  });

  test("a machine without one uses the processor", async () => {
    FakeWorker.graphics = false;
    const answers = all(engine(3, true));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await answers).toEqual(right);
    expect(embeds().some((m) => m.graphics)).toBe(false);
    expect(FakeWorker.all).toHaveLength(3);
  });

  test("when it fails, the processor does the same work, and it is not tried again", async () => {
    FakeWorker.graphicsFail = true;
    const e = engine(3, true);
    const answers = all(e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await answers).toEqual(right);
    expect(embeds().filter((m) => m.graphics)).toHaveLength(1);
    const again = all(e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await again).toEqual(right);
    expect(embeds().filter((m) => m.graphics)).toHaveLength(1);
  });

  test("it can be used after all workers were busy with small work", async () => {
    const e = engine(2, true);
    const small = [e.embed(["1"]), e.question("a"), e.question("b")];
    await vi.advanceTimersByTimeAsync(5);
    const answers = all(e);
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all(small);
    expect(await answers).toEqual(right);
    expect(embeds().some((m) => m.graphics)).toBe(true);
  });
});
