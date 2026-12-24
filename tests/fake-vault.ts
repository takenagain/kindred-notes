// A vault, a disk and a model that live in memory.
import type { Files } from "../src/index/store";
import { words, wordHash } from "../src/text/words";
import { DIMENSIONS } from "../src/index/format";
import type { NoteSource } from "../src/index/indexer";
import type { DeviceRecord, Kept } from "../src/index/own-notes";

export class FakeVault implements NoteSource {
  readonly notes = new Map<string, string>();
  readonly times = new Map<string, number>(); // when a note was changed, 0 if it is not here
  reads = 0;
  onRead: ((path: string) => void) | undefined;

  paths(): string[] {
    return [...this.notes.keys()];
  }

  has(path: string): boolean {
    return this.notes.has(path);
  }

  changedAt(path: string): number {
    return this.times.get(path) ?? 0;
  }

  async read(path: string): Promise<string> {
    this.reads++;
    this.onRead?.(path);
    const text = this.notes.get(path);
    if (text === undefined) throw new Error("gone");
    return text;
  }
}

export class FakeDisk implements Files {
  readonly files = new Map<string, { data: ArrayBuffer; mtime: number }>();
  readonly folders = new Set<string>();
  writes: string[] = [];
  reads: string[] = [];
  private clock = 0;

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.folders.has(path);
  }
  async mkdir(path: string): Promise<void> {
    this.folders.add(path);
  }
  async readBinary(path: string): Promise<ArrayBuffer> {
    this.reads.push(path);
    const file = this.files.get(path);
    if (!file) throw new Error("no such file");
    return file.data.slice(0);
  }
  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    this.writes.push(path);
    this.put(path, data);
  }
  async stat(path: string): Promise<{ mtime: number; size: number } | null> {
    const file = this.files.get(path);
    return file ? { mtime: file.mtime, size: file.data.byteLength } : null;
  }
  put(path: string, data: ArrayBuffer): void {
    this.clock = Math.max(this.clock + 1, Date.now()); // every write has its own time
    this.files.set(path, { data: data.slice(0), mtime: this.clock });
  }
}

// What a device keeps for itself between two starts of the app.
export class FakeDevice implements DeviceRecord {
  kept: Kept | undefined;
  mark: unknown = null;
  writes = 0;
  error: string | undefined;

  async read(): Promise<Kept | undefined> {
    if (this.error) throw new Error(this.error);
    return structuredClone(this.kept);
  }
  async write(kept: Kept): Promise<void> {
    if (this.error) throw new Error(this.error);
    this.writes++;
    this.kept = structuredClone(kept);
  }
  async remove(): Promise<void> {
    this.kept = undefined;
  }
}

// Texts with the same words get similar vectors.
export class FakeModel {
  texts: string[] = [];
  calls: number[] = []; // how many texts came with each call
  error: string | undefined;
  ms = 0; // how long one text takes

  async embed(texts: string[]): Promise<Int8Array> {
    await Promise.resolve();
    if (this.ms > 0) await new Promise((resolve) => setTimeout(resolve, this.ms * texts.length));
    if (this.error) throw new Error(this.error);
    this.texts.push(...texts);
    this.calls.push(texts.length);
    const out = new Int8Array(texts.length * DIMENSIONS);
    texts.forEach((text, i) => {
      const v = new Float32Array(DIMENSIONS);
      for (const w of words(text)) v[wordHash(w) % DIMENSIONS]! += 1;
      const length = Math.hypot(...v) || 1;
      v.forEach((x, k) => (out[i * DIMENSIONS + k] = Math.round((x / length) * 127)));
    });
    return out;
  }

  async question(text: string): Promise<Float32Array> {
    return Float32Array.from(await this.embed([text]), (x) => x / 127);
  }
}
