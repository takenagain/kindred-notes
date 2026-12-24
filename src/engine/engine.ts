// Hands work to web workers that hold the model. A worker starts when there is work and ends when it has been idle.
import type { MapInput, MapResult } from "../map/build";

export interface WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export type Request =
  | { type: "load"; file: ArrayBuffer }
  | { type: "embed"; texts: string[] }
  | { type: "question"; text: string }
  | { type: "map"; input: MapInput };

interface Job {
  request: Request;
  resolve: (result: never) => void;
  reject: (error: Error) => void;
}

interface Member {
  worker: WorkerLike;
  job: Job | undefined;
  loaded: boolean;
}

export interface EngineOptions {
  createWorker: () => WorkerLike;
  loadModel: () => Promise<ArrayBuffer>;
  maxWorkers: number;
  idleMs: number;
}

export class Engine {
  private readonly queue: Job[] = [];
  private readonly members: Member[] = [];
  private idle: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private lastId = 0;

  constructor(private readonly options: EngineOptions) {}

  // One vector of 256 numbers from -127 to 127 per text, one after the other.
  embed(texts: string[]): Promise<Int8Array> {
    return this.add({ type: "embed", texts }, false);
  }

  question(text: string): Promise<Float32Array> {
    return this.add({ type: "question", text }, true);
  }

  map(input: MapInput): Promise<MapResult> {
    return this.add({ type: "map", input }, false);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.idle);
    for (const member of [...this.members]) this.drop(member, new Error("The engine was closed."));
    for (const job of this.queue.splice(0)) job.reject(new Error("The engine was closed."));
  }

  private add<T>(request: Request, urgent: boolean): Promise<T> {
    if (this.closed) return Promise.reject(new Error("The engine was closed."));
    return new Promise<T>((resolve, reject) => {
      const job: Job = { request, resolve: resolve as (result: never) => void, reject };
      if (urgent) this.queue.unshift(job);
      else this.queue.push(job);
      this.next();
    });
  }

  private next(): void {
    clearTimeout(this.idle);
    while (this.queue.length > 0) {
      const free = this.members.find((m) => !m.job) ?? (this.members.length < this.options.maxWorkers ? this.start() : undefined);
      if (!free) return;
      const job = this.queue.shift()!;
      free.job = job;
      void this.run(free, job);
    }
    if (this.members.every((m) => !m.job)) {
      this.idle = setTimeout(() => {
        for (const member of [...this.members]) this.drop(member, new Error("The worker was idle."));
      }, this.options.idleMs);
    }
  }

  private start(): Member {
    const member: Member = { worker: this.options.createWorker(), job: undefined, loaded: false };
    this.members.push(member);
    return member;
  }

  private async run(member: Member, job: Job): Promise<void> {
    try {
      if (!member.loaded && job.request.type !== "map") {
        const file = await this.options.loadModel();
        await this.send(member, { type: "load", file }, [file]);
        member.loaded = true;
      }
      job.resolve((await this.send(member, job.request)) as never);
    } catch (e) {
      job.reject(e instanceof Error ? e : new Error(String(e)));
      if (!member.loaded) this.drop(member);
    }
    if (member.job === job) member.job = undefined;
    if (!this.closed) this.next();
  }

  private send(member: Member, request: Request, transfer: Transferable[] = []): Promise<unknown> {
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      member.worker.onmessage = ({ data }) => {
        const answer = data as { id: number; result?: unknown; error?: string };
        if (answer.id !== id) return;
        if (answer.error !== undefined) reject(new Error(answer.error));
        else resolve(answer.result);
      };
      member.worker.onerror = (event) => {
        this.drop(member);
        reject(new Error(event.message || "The worker stopped."));
      };
      member.worker.postMessage({ id, ...request }, transfer);
    });
  }

  private drop(member: Member, reason?: Error): void {
    const at = this.members.indexOf(member);
    if (at >= 0) this.members.splice(at, 1);
    member.worker.terminate();
    if (reason) member.job?.reject(reason);
  }
}
