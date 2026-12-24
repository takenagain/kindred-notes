// Keeps the index in step with the notes. Runs on computers only. Notes are read, never written.
import { folderText, readLines, type NoteText } from "../text/prepare";
import { DIMENSIONS, shardOf, type NoteEntry } from "./format";
import type { NoteIndex } from "./note-index";
import { complete, hashOfLine, prepareNote, sameEntry, sameText, sectionKey, vectorsOf, type KnownVector, type PreparedNote } from "./prepare-note";
import type { IndexStore } from "./store";

export interface NoteSource {
  paths(): string[]; // the notes that belong in the index
  has(path: string): boolean;
  read(path: string): Promise<string>;
}

export interface Progress {
  state: "idle" | "reading" | "computing";
  done: number;
  total: number;
}

export interface IndexerParts {
  index: NoteIndex;
  store: IndexStore;
  model: { embed(texts: string[]): Promise<Int8Array> };
  vault: NoteSource;
  pause: () => Promise<void>; // lets the app draw and react
}

// A line that occurs in this many notes is part of a template or a footer, not of what a note is about.
const REPEATED_FROM = 12;
const REPEATED_UNTIL = 6; // once known, it stays known down to this number, so that notes near the limit do not flicker

const READS_AT_ONCE = 16;
const NOTES_AT_ONCE = 64; // the graphics chip needs a lot of text at once to be fast
const SLICE_MS = 10;
const SAVE_EVERY_MS = 180_000; // not more often: every time, sync uploads what was saved

export class Indexer {
  onProgress: (progress: Progress) => void = () => undefined;
  private readonly dirty = new Set<number>();
  private sharedDirty = false;
  private last: Promise<void> = Promise.resolve();
  private sliceStart = 0;

  constructor(private readonly parts: IndexerParts) {}

  // Compares all notes with the index and computes what is missing.
  scan(): Promise<void> {
    return this.enqueue(async () => {
      try {
        await this.scanAll();
      } finally {
        await this.save();
        this.onProgress({ state: "idle", done: 0, total: 0 });
      }
    });
  }

  // The new name counts at once. The files follow with the next task; "apply" compares the text, because the title is part of it.
  rename(from: string, to: string): void {
    if (!this.parts.index.get(from)) return;
    this.dirty.add(shardOf(from)).add(shardOf(to));
    this.parts.index.rename(from, to);
  }

  // After changes: paths of new, edited, renamed and deleted notes.
  apply(changed: Iterable<string>): Promise<void> {
    return this.enqueue(async () => {
      const { index, vault } = this.parts;
      try {
        for (const path of new Set(changed)) {
          const text = vault.has(path) ? await this.read(path) : undefined;
          if (text !== undefined) await this.put(prepareNote(path, text, this.parts.store.repeated), vectorsOf(index.get(path)));
          else if (!vault.has(path)) this.remove(path);
        }
        await this.updateFolders();
      } finally {
        await this.save();
      }
    });
  }

  // One after the other. A task that fails does not stop the ones behind it.
  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.last.then(task);
    this.last = run.catch(() => undefined);
    return run;
  }

  private async scanAll(): Promise<void> {
    const { index, store, vault } = this.parts;
    const notes = await this.readAll(vault.paths());

    const counts = new Map<number, number>();
    for (const note of notes.values()) {
      for (const hash of new Set(note.lines.filter((l) => l.text).map((l) => hashOfLine(l.text)))) counts.set(hash, (counts.get(hash) ?? 0) + 1);
      await this.breathe();
    }
    const repeated = new Set([...counts].filter(([hash, n]) => n >= REPEATED_FROM || (n >= REPEATED_UNTIL && store.repeated.has(hash))).map(([hash]) => hash));
    if (repeated.size !== store.repeated.size || [...repeated].some((h) => !store.repeated.has(h))) this.sharedDirty = true;
    store.repeated = repeated;

    const jobs: PreparedNote[] = [];
    for (const [path, note] of notes) {
      const prepared = prepareNote(path, note, repeated);
      const old = index.get(path);
      if (old && sameText(old, prepared)) await this.put(prepared, vectorsOf(old));
      else jobs.push(prepared);
      await this.breathe();
    }

    const known = this.allVectors();
    let done = 0;
    let saved = Date.now();
    const total = jobs.length;
    await together(NOTES_AT_ONCE, jobs, async (job) => {
      this.onProgress({ state: "computing", done, total });
      await this.put(job, known);
      done++;
      if (Date.now() - saved > SAVE_EVERY_MS) {
        saved = Date.now();
        await this.save();
      }
    });
    // Asked again: notes may have come or gone in the meantime. An empty list means the vault is not ready.
    const present = new Set(vault.paths());
    if (present.size > 0) for (const entry of [...index.all()]) if (!present.has(entry.path)) this.remove(entry.path);
    await this.updateFolders();
  }

  private async readAll(paths: string[]): Promise<Map<string, NoteText>> {
    const notes = new Map<string, NoteText>();
    let done = 0;
    await together(READS_AT_ONCE, paths, async (path) => {
      if (done % 50 === 0) this.onProgress({ state: "reading", done, total: paths.length });
      const text = await this.read(path);
      if (text !== undefined) notes.set(path, readLines(text));
      done++;
      await this.breathe();
    });
    return notes;
  }

  private async read(path: string): Promise<string | undefined> {
    try {
      return await this.parts.vault.read(path);
    } catch {
      return undefined; // deleted a moment ago, or not readable: nothing to say about it
    }
  }

  private async put(note: PreparedNote, known: KnownVector): Promise<void> {
    const { index, model } = this.parts;
    const old = index.get(note.path);
    if (old && sameEntry(old, note)) return;
    index.set(await complete(note, known, (texts) => model.embed(texts)));
    this.dirty.add(shardOf(note.path));
  }

  private remove(path: string): void {
    if (!this.parts.index.get(path)) return;
    this.parts.index.delete(path);
    this.dirty.add(shardOf(path));
  }

  // The vector of every section there is, by the hash of its text: notes that moved or were split need no new ones.
  private allVectors(): KnownVector {
    const places = new Map<number, [NoteEntry, number]>();
    for (const entry of this.parts.index.all()) entry.lines.forEach((_l, s) => places.set(sectionKey(entry.hashes, s), [entry, s]));
    return (key) => {
      const place = places.get(key);
      return place?.[0].vectors.subarray(place[1] * DIMENSIONS, (place[1] + 1) * DIMENSIONS);
    };
  }

  private async updateFolders(): Promise<void> {
    const { index, model } = this.parts;
    const used = new Set<string>();
    for (const entry of index.all()) if (entry.lines.length > 0) used.add(folderText(entry.path));
    used.delete("");
    const missing = [...used].filter((name) => !index.folders.has(name));
    const unused = [...index.folders.keys()].filter((name) => !used.has(name));
    if (missing.length === 0 && unused.length === 0) return;
    const vectors = missing.length > 0 ? await model.embed(missing) : new Int8Array();
    unused.forEach((name) => index.folders.delete(name));
    missing.forEach((name, i) => index.folders.set(name, vectors.slice(i * DIMENSIONS, (i + 1) * DIMENSIONS)));
    index.changed();
    this.sharedDirty = true;
  }

  private async save(): Promise<void> {
    const { store } = this.parts;
    const shards = [...this.dirty];
    this.dirty.clear();
    const shared = this.sharedDirty;
    this.sharedDirty = false;
    try {
      await store.saveNotes(shards);
      if (shared) await store.saveShared(store.repeated);
    } catch (e) {
      shards.forEach((s) => this.dirty.add(s));
      this.sharedDirty ||= shared;
      throw e;
    }
  }

  private async breathe(): Promise<void> {
    if (performance.now() - this.sliceStart < SLICE_MS) return;
    await this.parts.pause();
    this.sliceStart = performance.now();
  }
}

// Runs the task for every item, a few at a time. Stops at the first error.
async function together<T>(atOnce: number, items: T[], task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length && !failed) {
        try {
          await task(items[next++]!);
        } catch (e) {
          failed = true;
          throw e;
        }
      }
    }),
  );
}
