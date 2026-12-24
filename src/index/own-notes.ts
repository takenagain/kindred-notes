// On a device that only reads the index: the notes that are newer here than in the files of the computer. Their entries
// lie over those of the files, in memory. Nothing is written into the vault, so sync has nothing to carry and nothing
// to mix up. What is kept between two starts of the app is in the app's own storage on this device.
import { folderText } from "../text/prepare";
import { decodeNotes, encodeNotes, type NoteEntry } from "./format";
import type { Guard, Reason } from "./guard";
import type { NoteSource } from "./indexer";
import type { NoteIndex } from "./note-index";
import { firstOf, prepareNote, sameEntry, sectionKey, vectorsOf, vectorsOfAll, withVectors, type KnownVector, type PreparedNote } from "./prepare-note";
import type { IndexStore } from "./store";

export interface Kept {
  seen: number; // up to this time every change was noticed, -Infinity when nobody has looked yet
  waiting: string[]; // notes that were not looked at yet
  notes: ArrayBuffer; // own entries, in the format of the index files
  folders: [name: string, vector: Int8Array][];
}

// The storage of this device, outside the vault.
export interface DeviceRecord {
  read(): Promise<Kept | undefined>;
  write(kept: Kept): Promise<void>;
  remove(): Promise<void>;
}

export interface OwnParts {
  index: NoteIndex;
  store: IndexStore;
  model: { embed(texts: string[]): Promise<Int8Array> };
  vault: NoteSource & { changedAt(path: string): number };
  record: DeviceRecord;
  guard: Guard;
}

const MOST_NOTES = 500; // about 4 MB
const MOST_AT_ONCE = 200; // more notes than this need the model: a part of the index is not here yet, or a large import
const MOST_COUNTED_MS = 5_000; // for one text. It takes less than a second, unless the system had stopped the app.
const SHORTEST_REST_MS = 30;
// Reading and comparing a note leaves about 300 kB behind for WebKit to clear away. It needs time for that.
const SLICE_MS = 10;
const SLICE_REST_MS = 50;

export class OwnNotes {
  private readonly own = new Map<string, NoteEntry>();
  // What the files have for a note with an own entry, or for one that has another name now.
  private readonly files = new Map<string, NoteEntry>();
  private readonly folders = new Map<string, Int8Array>(); // names of folders that the files do not know
  private readonly stuck = new Set<string>(); // notes that need the model: not read again before it may work
  private readonly started = new Map<number, Int8Array>(); // sections of a note whose work was interrupted
  private isNew = true; // what changed before this device began to watch is not known yet
  private restUntil = 0;
  private sliceStart = 0;

  constructor(private readonly parts: OwnParts) {}

  get count(): number {
    return this.own.size;
  }

  // Is the entry in the index the one of this device?
  has(path: string): boolean {
    return this.own.has(path);
  }

  // Why notes wait although the app is in front.
  get reason(): Reason | "many" {
    return this.parts.guard.reason || (this.stuck.size > MOST_AT_ONCE || (this.stuck.size > 0 && this.own.size >= MOST_NOTES) ? "many" : "");
  }

  // Reads what was kept. Returns the notes that may have changed since. When nothing was kept, "refreshed" finds them.
  async open(): Promise<string[]> {
    const { vault, record } = this.parts;
    const kept = await record.read().catch(() => undefined);
    const notes = kept && decodeNotes(kept.notes); // null when another version of the plugin wrote them
    if (!kept || !notes) return [];
    this.isNew = kept.seen === -Infinity;
    for (const entry of notes) if (!this.own.has(entry.path)) this.own.set(entry.path, entry);
    for (const [name, vector] of kept.folders) this.folders.set(name, vector);
    return [...new Set([...kept.waiting, ...(this.isNew ? [] : vault.paths().filter((path) => vault.changedAt(path) >= kept.seen))])];
  }

  // For a note that changed again.
  touched(path: string): void {
    this.stuck.delete(path);
  }

  // Would looking at this note now lead to anything?
  canTake(path: string): boolean {
    return !this.stuck.has(path) || (this.parts.guard.may() && this.stuck.size <= MOST_AT_ONCE && !this.isFull(path));
  }

  // A folder whose name has no vector yet, and the model may work.
  hasNames(): boolean {
    return this.parts.guard.may() && this.newNames().length > 0;
  }

  // After the files were read: the own entries go over them again, unless the files say the same now. Returns the notes to
  // look at: the own ones, because the text decides which version is right, the ones that the files do not have, and the
  // first time the ones that changed after the computer wrote their file.
  refreshed(): string[] {
    const { index, vault, store } = this.parts;
    if (index.size === 0) return []; // no index yet: a computer makes it
    for (const [path, entry] of this.own) {
      if (index.get(path) !== entry) this.lay(entry);
    }
    for (const path of this.files.keys()) if (!this.own.has(path) && index.get(path)) this.files.delete(path);
    for (const [name, vector] of this.folders) {
      const there = index.folders.get(name);
      if (!there) {
        index.folders.set(name, vector);
        index.changed();
      } else if (there !== vector) this.folders.delete(name);
    }
    this.stuck.clear();
    const { isNew } = this;
    this.isNew = false;
    return [...this.own.keys(), ...vault.paths().filter((path) => !index.get(path) || (isNew && vault.changedAt(path) > store.writtenAt(path)))];
  }

  // The new name counts at once. Its text is compared later, because the title is part of it.
  rename(from: string, to: string): void {
    const { index } = this.parts;
    const entry = this.own.get(from) ?? index.get(from);
    const loaded = index.get(from) !== undefined;
    this.remember(from);
    this.remember(to);
    this.own.delete(from);
    this.stuck.delete(from);
    index.delete(from);
    if (!entry) return;
    const moved = { ...entry, path: to };
    this.own.set(to, moved);
    if (loaded) index.set(moved);
  }

  // The entry of the note on the screen, which was computed for the lists beside it.
  keep(entry: NoteEntry): void {
    const { path } = entry;
    if (this.parts.index.size > 0 && this.parts.vault.has(path) && !this.isFull(path)) this.lay(entry);
  }

  // Brings notes up to date. First all are read and compared, which needs no model. What is left is computed, the newest
  // first, for as long as the guard allows it. "done" gets every note that is finished.
  async take(paths: string[], done: (path: string) => void, onProgress: (done: number, total: number) => void): Promise<void> {
    const { index, vault, guard } = this.parts;
    // Made when a note needs it, once for all of them.
    let all: KnownVector | undefined;
    const everywhere: KnownVector = (key) => (all ??= vectorsOfAll(index.all()))(key);
    const jobs: string[] = [];
    for (const path of paths) {
      if (!guard.awake()) return;
      if (!this.stuck.has(path) && (await this.compare(path, everywhere))) done(path);
      if (this.stuck.has(path)) jobs.push(path);
      await this.breathe();
    }
    try {
      jobs.sort((a, b) => vault.changedAt(b) - vault.changedAt(a));
      for (const [i, path] of jobs.entries()) {
        if (!guard.may() || this.stuck.size > MOST_AT_ONCE) return;
        if (this.isFull(path)) continue;
        onProgress(i, jobs.length);
        const note = await this.read(path);
        if (note && !(await this.compute(note, everywhere))) return;
        // The text decides, and it may be another one by now.
        if (!(await this.compare(path, everywhere))) continue;
        this.started.clear();
        done(path);
      }
      for (const name of this.newNames()) {
        const vector = await this.vectorOf(name);
        if (!vector) return;
        this.folders.set(name, vector);
        index.folders.set(name, vector);
        index.changed();
      }
    } finally {
      guard.stop();
    }
  }

  // waiting: the notes that were not looked at yet.
  async save(waiting: Iterable<string>): Promise<void> {
    const notes = [...this.own.values()];
    const used = new Set(notes.map((entry) => folderText(entry.path)));
    const kept: Kept = { seen: this.isNew ? -Infinity : Date.now(), waiting: [...waiting], notes: encodeNotes(notes), folders: [...this.folders].filter(([name]) => used.has(name)) };
    // Without a storage the device looks at more notes at the next start, and that is all.
    await this.parts.record.write(kept).catch(() => undefined);
  }

  // The files count alone again, and nothing is kept.
  clear(): void {
    const { index, guard, record } = this.parts;
    for (const path of this.own.keys()) index.delete(path);
    for (const entry of this.files.values()) index.set(entry);
    for (const name of this.folders.keys()) index.folders.delete(name);
    index.changed();
    for (const list of [this.own, this.files, this.folders, this.stuck, this.started]) list.clear();
    this.isNew = true;
    guard.forget();
    void record.remove().catch(() => undefined);
  }

  private isFull(path: string): boolean {
    return this.own.size >= MOST_NOTES && !this.own.has(path);
  }

  // Undefined when there is no such note any more, null when it cannot be read now.
  private async read(path: string): Promise<PreparedNote | undefined | null> {
    const { vault, store } = this.parts;
    const text = vault.has(path) ? await vault.read(path).catch(() => null) : null;
    if (vault.has(path)) return text === null ? null : prepareNote(path, text, store.repeated);
    // The own entry goes with the note. An entry of the files stays: nobody is shown a note that does not exist, and a note
    // that sync moves comes as a new one with the same sections.
    if (this.own.has(path)) this.drop(path);
    return undefined;
  }

  // Brings the entry up to date with the text if that needs no model. Returns false when the note has to wait: for the
  // model, or until it can be read.
  private async compare(path: string, known: KnownVector): Promise<boolean> {
    const note = await this.read(path);
    if (note === null) return false;
    if (!note || this.settle(note, known)) {
      this.stuck.delete(path);
      return true;
    }
    this.stuck.add(path);
    return false;
  }

  // What the files have for this note. They were read again if the index holds something else than the own entry.
  private inFiles(path: string): NoteEntry | undefined {
    const now = this.parts.index.get(path);
    return now === this.own.get(path) ? this.files.get(path) : now;
  }

  private remember(path: string): void {
    const entry = this.inFiles(path);
    if (entry) this.files.set(path, entry);
    else this.files.delete(path);
  }

  private lay(entry: NoteEntry): void {
    if (!this.parts.guard.isOn) return; // switched off during the work
    const { path } = entry;
    const files = this.inFiles(path);
    this.own.set(path, entry);
    if (files && sameEntry(files, entry)) {
      this.parts.index.set(files);
      this.files.delete(path);
      this.own.delete(path);
      return;
    }
    if (files) this.files.set(path, files);
    else this.files.delete(path);
    this.parts.index.set(entry);
  }

  private drop(path: string): void {
    const files = this.inFiles(path);
    this.own.delete(path);
    this.files.delete(path);
    if (files) this.parts.index.set(files);
    else this.parts.index.delete(path);
  }

  // The text is one that is known, or all its sections are.
  private settle(note: PreparedNote, more: KnownVector): boolean {
    const { path } = note;
    const files = this.inFiles(path);
    const own = this.own.get(path);
    if (files && sameEntry(files, note)) {
      if (this.parts.index.get(path) !== files) this.drop(path);
      return true;
    }
    if (own && sameEntry(own, note)) return true;
    const { entry, missing } = withVectors(note, this.known(path, more));
    if (missing.length > 0 || this.isFull(path)) return false;
    this.lay(entry);
    return true;
  }

  private known(path: string, more: KnownVector): KnownVector {
    return firstOf(vectorsOf(this.own.get(path)), vectorsOf(this.inFiles(path)), (key) => this.started.get(key), more);
  }

  // Computes the sections that are not known yet. Returns false when it had to stop: what was done is used the next time.
  private async compute(note: PreparedNote, more: KnownVector): Promise<boolean> {
    for (const s of withVectors(note, this.known(note.path, more)).missing) {
      const vector = await this.vectorOf(note.inputs[s]!);
      if (!vector) return false;
      this.started.set(sectionKey(note.hashes, s), vector);
    }
    return true;
  }

  // One text at a time, so that a question of the user waits for one at most, and with a rest before the next, so that
  // the device stays cool. Undefined when the work has to stop.
  private async vectorOf(text: string): Promise<Int8Array | undefined> {
    const { model, guard } = this.parts;
    const rest = this.restUntil - performance.now();
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
    if (!guard.may()) return undefined;
    guard.start();
    const start = performance.now();
    const vector = await model.embed([text]);
    const took = Math.min(MOST_COUNTED_MS, performance.now() - start);
    guard.spent(took);
    this.restUntil = performance.now() + Math.max(SHORTEST_REST_MS, took);
    return vector;
  }

  // The names of folders are part of what a note is about. A new folder has one more text to compute.
  private newNames(): string[] {
    const names = new Set([...this.own.values()].filter((entry) => entry.lines.length > 0).map((entry) => folderText(entry.path)));
    return [...names].filter((name) => name !== "" && !this.parts.index.folders.has(name));
  }

  private async breathe(): Promise<void> {
    if (performance.now() - this.sliceStart < SLICE_MS) return;
    await new Promise((resolve) => setTimeout(resolve, SLICE_REST_MS));
    this.sliceStart = performance.now();
  }
}
