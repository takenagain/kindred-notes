// The index files. Numbers are little-endian, every array starts on a 4-byte boundary, so the arrays of a decoded file
// are views into it. The same notes always give the same bytes: an unchanged file is not uploaded again by a sync.

export const FORMAT = 1; // raise it when the files, the model or the text preparation change
export const DIMENSIONS = 256;
export const SHARDS = 64;

const NOTES = 0x4e584e4b; // "KNXN"
const SHARED = 0x53584e4b; // "KNXS"
const HEADER = 16;

export interface NoteEntry {
  path: string;
  generated: boolean; // nothing but link lists written by a script: found by nobody, listed nowhere
  lines: Uint32Array; // per section: where it starts in the file
  weights: Uint16Array; // per section: how much it counts for the note, 0 to 300
  hashes: Uint32Array; // per section: two numbers that stand for its text
  words: Uint32Array; // see text/words.ts
  vectors: Int8Array; // per section: DIMENSIONS numbers, 127 stands for 1
}

export interface SharedData {
  folders: Map<string, Int8Array>; // folder text (see folderText) to vector
  repeated: Set<number>; // hashes of the lines that occur in many notes
}

const align = (n: number): number => (n + 3) & ~3;

// FNV-1a over the UTF-16 units.
export function hash32(text: string, seed = 0x811c9dc5): number {
  let h = seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

export function shardOf(path: string): number {
  return hash32(path) % SHARDS;
}

export function encodeNotes(notes: NoteEntry[]): ArrayBuffer {
  const sorted = [...notes].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const paths = sorted.map((n) => new TextEncoder().encode(n.path));
  let size = HEADER;
  sorted.forEach((n, i) => {
    const s = n.lines.length;
    size += 12 + align(paths[i]!.length) + s * 12 + align(s * 2) + n.words.length * 4 + s * DIMENSIONS;
  });
  const file = new ArrayBuffer(size);
  const view = new DataView(file);
  const bytes = new Uint8Array(file);
  [NOTES, FORMAT, sorted.length, size].forEach((x, i) => view.setUint32(i * 4, x, true));
  let at = HEADER;
  const put = (data: Uint8Array | Uint16Array | Uint32Array | Int8Array): void => {
    bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at);
    at += align(data.byteLength);
  };
  sorted.forEach((n, i) => {
    view.setUint32(at, n.lines.length, true);
    view.setUint32(at + 4, n.words.length, true);
    view.setUint16(at + 8, paths[i]!.length, true);
    view.setUint8(at + 10, n.generated ? 1 : 0);
    at += 12;
    put(paths[i]!);
    put(n.lines);
    put(n.hashes);
    put(n.weights);
    put(n.words);
    put(n.vectors);
  });
  return file;
}

function isWhole(file: ArrayBuffer, kind: number): boolean {
  if (file.byteLength < HEADER) return false;
  const head = new Uint32Array(file, 0, 4);
  return head[0] === kind && head[1] === FORMAT && head[3] === file.byteLength;
}

// null for a file that is damaged, half written or of another version.
export function decodeNotes(file: ArrayBuffer): NoteEntry[] | null {
  if (!isWhole(file, NOTES)) return null;
  const view = new DataView(file);
  const notes: NoteEntry[] = [];
  let at = HEADER;
  const take = (bytes: number): number => {
    const start = at;
    at += align(bytes);
    if (at > file.byteLength) throw new RangeError("The index file is too short.");
    return start;
  };
  try {
    for (let i = view.getUint32(8, true); i > 0; i--) {
      const head = take(12);
      const s = view.getUint32(head, true);
      const w = view.getUint32(head + 4, true);
      const p = view.getUint16(head + 8, true);
      notes.push({
        path: new TextDecoder().decode(new Uint8Array(file, take(p), p)),
        generated: view.getUint8(head + 10) === 1,
        lines: new Uint32Array(file, take(s * 4), s),
        hashes: new Uint32Array(file, take(s * 8), s * 2),
        weights: new Uint16Array(file, take(s * 2), s),
        words: new Uint32Array(file, take(w * 4), w),
        vectors: new Int8Array(file, take(s * DIMENSIONS), s * DIMENSIONS),
      });
    }
  } catch {
    return null;
  }
  return notes;
}

export function encodeShared(shared: SharedData): ArrayBuffer {
  const names = [...shared.folders.keys()].sort();
  const repeated = Uint32Array.from(shared.repeated).sort();
  const text = new TextEncoder().encode(JSON.stringify({ folders: names, repeated: repeated.length }));
  const vectors = HEADER + align(text.length);
  const lines = vectors + names.length * DIMENSIONS;
  const file = new ArrayBuffer(lines + repeated.length * 4);
  new Uint32Array(file, 0, 4).set([SHARED, FORMAT, text.length, file.byteLength]);
  new Uint8Array(file).set(text, HEADER);
  names.forEach((name, i) => new Int8Array(file).set(shared.folders.get(name)!, vectors + i * DIMENSIONS));
  new Uint32Array(file, lines, repeated.length).set(repeated);
  return file;
}

export function decodeShared(file: ArrayBuffer): SharedData | null {
  if (!isWhole(file, SHARED)) return null;
  try {
    const length = new Uint32Array(file, 8, 1)[0]!;
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, HEADER, length))) as { folders: string[]; repeated: number };
    const vectors = HEADER + align(length);
    return {
      folders: new Map(head.folders.map((name, i) => [name, new Int8Array(file, vectors + i * DIMENSIONS, DIMENSIONS)])),
      repeated: new Set(new Uint32Array(file, vectors + head.folders.length * DIMENSIONS, head.repeated)),
    };
  } catch {
    return null;
  }
}
