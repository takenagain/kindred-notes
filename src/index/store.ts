// The index on disk. One computer writes it, the vault's own sync carries it to the other devices.
import { MAP_FORMAT, type StoredMap } from "../map/types";
import { decodeNotes, decodeShared, encodeNotes, encodeShared, shardOf, SHARDS, type NoteEntry } from "./format";
import type { NoteIndex } from "./note-index";

// The part of Obsidian's DataAdapter that is needed here.
export interface Files {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  stat(path: string): Promise<{ mtime: number; size: number } | null>;
  readBinary(path: string): Promise<ArrayBuffer>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
}

const SHARED = "shared.bin";
const MAP = "map.json";
const EDGES = "edges.bin";
const AT_ONCE = 8;

const notesFile = (shard: number): string => `notes-${shard.toString().padStart(2, "0")}.bin`;

export class IndexStore {
  repeated: ReadonlySet<number> = new Set();
  map: StoredMap | undefined;
  edgeFile: ArrayBuffer | undefined; // the table of links and similar notes, as it is on disk (see edges.ts)
  private readonly seen = new Map<string, string>(); // file name to size and time of what is in memory

  constructor(
    private readonly files: Files,
    private readonly folder: string,
    private readonly index: NoteIndex,
  ) {}

  // Reads the files that changed since the last call. A file that cannot be used is left alone until it changes again.
  async refresh(): Promise<boolean> {
    let changed = false;
    const jobs: (() => Promise<void>)[] = [];
    const file = (name: string, use: (data: ArrayBuffer) => boolean): void => {
      jobs.push(async () => {
        const stamp = await this.stamp(name);
        if (stamp === undefined || stamp === this.seen.get(name)) return;
        try {
          if (use(await this.files.readBinary(`${this.folder}/${name}`))) changed = true;
        } catch {
          return; // being written right now: the next call tries again
        }
        this.seen.set(name, stamp);
      });
    };
    file(SHARED, (data) => this.useShared(data));
    file(MAP, (data) => this.useMap(data));
    file(EDGES, (data) => {
      this.edgeFile = data;
      return true;
    });
    for (let shard = 0; shard < SHARDS; shard++) file(notesFile(shard), (data) => this.useNotes(shard, data));
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) await job();
      }),
    );
    return changed;
  }

  // When the file for the entry of this note was written. 0 when there is none here.
  writtenAt(path: string): number {
    return Number(this.seen.get(notesFile(shardOf(path)))?.split(" ")[0] ?? 0);
  }

  async saveNotes(shards: Iterable<number>): Promise<void> {
    const wanted = new Set(shards);
    if (wanted.size === 0) return;
    const parts = new Map<number, NoteEntry[]>([...wanted].map((s) => [s, []]));
    for (const entry of this.index.all()) parts.get(shardOf(entry.path))?.push(entry);
    for (const [shard, notes] of parts) await this.write(notesFile(shard), encodeNotes(notes));
  }

  async saveShared(repeated: ReadonlySet<number>): Promise<void> {
    this.repeated = repeated;
    await this.write(SHARED, encodeShared({ folders: this.index.folders, repeated: new Set(repeated) }));
  }

  async saveMap(map: StoredMap): Promise<void> {
    this.map = map;
    await this.write(MAP, new TextEncoder().encode(JSON.stringify(map)).buffer as ArrayBuffer);
  }

  // The note keeps its place on the map. In memory only: saveMap writes it. Returns whether the note is on the map.
  renameOnMap(from: string, to: string): boolean {
    const { map } = this;
    if (!map?.notes.some(([path]) => path === from)) return false;
    this.map = { ...map, notes: map.notes.filter(([path]) => path !== to).map((note) => (note[0] === from ? [to, note[1], note[2], note[3], note[4]] : note)) };
    return true;
  }

  // Writes the table only when its bytes differ from what is on disk, so that sync uploads nothing new.
  async saveEdges(data: ArrayBuffer): Promise<void> {
    if (this.edgeFile && same(this.edgeFile, data)) return;
    await this.write(EDGES, data);
    this.edgeFile = data;
  }

  private useShared(data: ArrayBuffer): boolean {
    const shared = decodeShared(data);
    if (!shared) return false;
    this.repeated = shared.repeated;
    this.index.folders = shared.folders;
    this.index.changed();
    return true;
  }

  private useMap(data: ArrayBuffer): boolean {
    try {
      const map = JSON.parse(new TextDecoder().decode(data)) as StoredMap;
      if (map.format !== MAP_FORMAT || !Array.isArray(map.notes) || !Array.isArray(map.groups)) return false;
      this.map = map;
      return true;
    } catch {
      return false;
    }
  }

  private useNotes(shard: number, data: ArrayBuffer): boolean {
    const notes = decodeNotes(data);
    if (!notes) return false;
    for (const entry of [...this.index.all()]) if (shardOf(entry.path) === shard) this.index.delete(entry.path);
    for (const entry of notes) this.index.set(entry);
    return true;
  }

  private async write(name: string, data: ArrayBuffer): Promise<void> {
    if (!(await this.files.exists(this.folder))) await this.files.mkdir(this.folder);
    await this.files.writeBinary(`${this.folder}/${name}`, data);
    const stamp = await this.stamp(name);
    if (stamp !== undefined) this.seen.set(name, stamp);
  }

  private async stamp(name: string): Promise<string | undefined> {
    const stat = await this.files.stat(`${this.folder}/${name}`);
    return stat ? `${stat.mtime} ${stat.size}` : undefined;
  }
}

function same(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)];
  return x.every((byte, i) => byte === y[i]);
}
