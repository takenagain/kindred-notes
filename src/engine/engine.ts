// Hands work to web workers that hold the model. A worker starts when there is work and ends when it has been idle.
import type { MapInput, MapResult } from "../map/build";
import type { Neighbours } from "../map/neighbours";

export interface WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

// graphics: on the graphics chip. For "load", the answer says whether that is possible.
export type Request =
  | { type: "load"; file: ArrayBuffer; graphics: boolean }
  | { type: "embed"; texts: string[]; asQuestions: boolean; graphics: boolean }
  | { type: "question"; text: string }
  | { type: "map"; input: MapInput }
  | { type: "near"; vectors: Float32Array; count: number }; // the nearest notes of each, no model needed

interface Job {
  request: Request;
  resolve: (result: never) => void;
  reject: (error: Error) => void;
}

interface Member {
  worker: WorkerLike;
  jobs: Job[]; // what it is working on
  loaded: boolean; // has the model
  graphics: boolean; // is the one that uses the graphics chip
  ready: boolean; // has the model on the graphics chip
}

export interface EngineOptions {
  createWorker: () => WorkerLike;
  loadModel: () => Promise<ArrayBuffer>;
  maxWorkers: number;
  idleMs: number;
  graphics: boolean; // try the graphics chip for large amounts of text
}

const WORTH_IT = 64; // texts: for less, starting the graphics chip takes longer than the work
const PIECE = 512; // texts in one message to it

export class Engine {
  private readonly queue: Job[] = [];
  private readonly members: Member[] = [];
  private idle: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private waiting = false;
  private resting = false; // told to rest while there was work
  private lastId = 0;
  private graphics: boolean; // false once it turned out not to work

  constructor(private readonly options: EngineOptions) {
    this.graphics = options.graphics;
  }

  // One vector of 256 numbers from -127 to 127 per text, one after the other. asQuestions: words to search with, not notes.
  embed(texts: string[], asQuestions = false): Promise<Int8Array> {
    return this.add({ type: "embed", texts, asQuestions, graphics: false }, false);
  }

  question(text: string): Promise<Float32Array> {
    return this.add({ type: "question", text }, true);
  }

  map(input: MapInput): Promise<MapResult> {
    return this.add({ type: "map", input }, false);
  }

  near(vectors: Float32Array, count: number): Promise<Neighbours> {
    return this.add({ type: "near", vectors, count }, false);
  }

  // Ends the workers now, or as soon as the work is done, instead of after the usual time.
  rest(): void {
    this.resting = this.waiting || this.queue.length > 0 || this.members.some((m) => m.jobs.length > 0);
    if (this.resting) return;
    clearTimeout(this.idle);
    for (const member of [...this.members]) this.drop(member);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.idle);
    for (const member of [...this.members]) this.drop(member, new Error("The engine was closed."));
    for (const job of this.queue.splice(0)) job.reject(new Error("The engine was closed."));
  }

  private add<T>(request: Request, urgent: boolean): Promise<T> {
    if (this.closed) return Promise.reject(new Error("The engine was closed."));
    this.resting = false;
    return new Promise<T>((resolve, reject) => {
      const job: Job = { request, resolve: resolve as (result: never) => void, reject };
      if (urgent) this.queue.unshift(job);
      else this.queue.push(job);
      // Not at once: many small jobs that come together may be one large piece of work.
      if (this.waiting) return;
      this.waiting = true;
      queueMicrotask(() => {
        this.waiting = false;
        if (!this.closed) this.next();
      });
    });
  }

  private next(): void {
    clearTimeout(this.idle);
    while (this.queue.length > 0) {
      const large = this.isLarge();
      const holder = this.members.find((m) => m.graphics);
      const free = large && holder ? (holder.jobs.length === 0 ? holder : undefined) : (this.members.find((m) => m.jobs.length === 0) ?? this.start());
      if (!free) return;
      if (large) free.graphics = true;
      free.jobs = large ? this.takePiece() : [this.queue.shift()!];
      void this.run(free);
    }
    if (this.members.every((m) => m.jobs.length === 0)) {
      if (this.resting) this.rest();
      else this.idle = setTimeout(() => this.rest(), this.options.idleMs);
    }
  }

  // Is the next job for the graphics chip?
  private isLarge(): boolean {
    if (!this.graphics || this.queue[0]!.request.type !== "embed") return false;
    if (this.members.some((m) => m.graphics)) return true;
    let texts = 0;
    for (const { request } of this.queue) if (request.type === "embed") texts += request.texts.length;
    return texts >= WORTH_IT;
  }

  private takePiece(): Job[] {
    const jobs = [this.queue.shift()!];
    let texts = textsOf(jobs[0]!).length;
    while (this.queue[0]?.request.type === "embed" && areQuestions(this.queue[0]) === areQuestions(jobs[0]!) && texts + textsOf(this.queue[0]).length <= PIECE) {
      jobs.push(this.queue.shift()!);
      texts += textsOf(jobs[jobs.length - 1]!).length;
    }
    return jobs;
  }

  private start(): Member | undefined {
    if (this.members.length >= this.options.maxWorkers) return undefined;
    let worker: WorkerLike;
    try {
      worker = this.options.createWorker();
    } catch (e) {
      // With another worker at work, that one does everything. Without one, nothing will ever be done.
      if (this.members.length === 0) for (const job of this.queue.splice(0)) job.reject(e instanceof Error ? e : new Error(String(e)));
      return undefined;
    }
    const member: Member = { worker, jobs: [], loaded: false, graphics: false, ready: false };
    this.members.push(member);
    return member;
  }

  private async run(member: Member): Promise<void> {
    const { jobs } = member;
    try {
      if (member.graphics && jobs[0]!.request.type === "embed") await this.runOnGraphics(member, jobs);
      else {
        const { type } = jobs[0]!.request;
        if (!member.loaded && type !== "map" && type !== "near") await this.load(member, false);
        jobs[0]!.resolve((await this.send(member, jobs[0]!.request)) as never);
      }
    } catch (e) {
      for (const job of jobs) job.reject(e instanceof Error ? e : new Error(String(e)));
      if (!member.loaded) this.drop(member);
    }
    if (member.jobs === jobs) member.jobs = [];
    if (!this.closed) this.next();
  }

  // Many jobs in one message. If the graphics chip does not work, they go back into the queue for the processor.
  private async runOnGraphics(member: Member, jobs: Job[]): Promise<void> {
    try {
      member.ready ||= (await this.load(member, true)) === true;
      if (!member.ready) throw new Error("There is no usable graphics chip.");
      const vectors = (await this.send(member, { type: "embed", texts: jobs.flatMap(textsOf), asQuestions: areQuestions(jobs[0]!), graphics: true })) as Int8Array;
      const texts = jobs.reduce((n, job) => n + textsOf(job).length, 0);
      let start = 0;
      for (const job of jobs) {
        const end = start + (textsOf(job).length * vectors.length) / texts;
        job.resolve(vectors.slice(start, end) as never);
        start = end;
      }
    } catch (e) {
      if (this.closed) throw e;
      this.graphics = member.graphics = member.ready = false;
      this.queue.unshift(...jobs);
    }
  }

  private async load(member: Member, graphics: boolean): Promise<unknown> {
    const file = await this.options.loadModel();
    const answer = await this.send(member, { type: "load", file, graphics }, [file]);
    member.loaded = true;
    return answer;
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
    if (reason) for (const job of member.jobs) job.reject(reason);
  }
}

const textsOf = ({ request }: Job): string[] => (request.type === "embed" ? request.texts : []);
const areQuestions = ({ request }: Job): boolean => request.type === "embed" && request.asQuestions;
