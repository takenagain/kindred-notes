// All notes in memory: which notes are related, and search.
import { folderText } from "../text/prepare";
import { wordHash, words } from "../text/words";
import { DIMENSIONS, type NoteEntry } from "./format";

export interface Hit {
  path: string;
  score: number; // 1 is the same, 0 is unrelated
  section: number;
  line: number; // where that section starts
}

const FOLDER_WEIGHT = 0.4;
const WORD_WEIGHT = 0.15;

interface Ranking {
  notes: NoteEntry[]; // the ones that can be found
  places: Map<string, number>; // path to place in "notes"
  vectors: Float32Array; // one row per note, length 1
  mean: Float32Array;
  folderMean: Float32Array;
  averageWords: number;
  lengths: Float32Array; // words per note
}

function normalise(v: Float32Array): void {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!;
  if (sum === 0) return;
  const f = 1 / Math.sqrt(sum);
  for (let i = 0; i < v.length; i++) v[i]! *= f;
}

function dotBytes(a: Float32Array, b: Int8Array, offset: number): number {
  let sum = 0;
  for (let i = 0; i < DIMENSIONS; i += 4) {
    sum += a[i]! * b[offset + i]! + a[i + 1]! * b[offset + i + 1]! + a[i + 2]! * b[offset + i + 2]! + a[i + 3]! * b[offset + i + 3]!;
  }
  return sum / 127;
}

// Mean of the sections. Short ones count less.
function sumOfSections(note: NoteEntry, out: Float32Array): void {
  out.fill(0);
  for (let s = 0; s < note.lines.length; s++) {
    const weight = Math.max(note.weights[s]!, 1);
    const offset = s * DIMENSIONS;
    for (let i = 0; i < DIMENSIONS; i++) out[i]! += weight * note.vectors[offset + i]!;
  }
  normalise(out);
}

// The best n of all scores, best first.
export function best(scores: Float32Array, n: number): number[] {
  const top: number[] = [];
  for (let i = 0; i < scores.length; i++) {
    const s = scores[i]!;
    if (s === -Infinity || (top.length === n && s <= scores[top[n - 1]!]!)) continue;
    let at = top.length;
    while (at > 0 && scores[top[at - 1]!]! < s) at--;
    top.splice(at, 0, i);
    if (top.length > n) top.pop();
  }
  return top;
}

export class NoteIndex {
  folders = new Map<string, Int8Array>();
  private readonly entries = new Map<string, NoteEntry>();
  private ranking: Ranking | undefined;
  revision = 0; // another number after every change

  get size(): number {
    return this.entries.size;
  }

  get(path: string): NoteEntry | undefined {
    return this.entries.get(path);
  }

  all(): Iterable<NoteEntry> {
    return this.entries.values();
  }

  set(entry: NoteEntry): void {
    this.entries.set(entry.path, entry);
    this.changed();
  }

  delete(path: string): void {
    if (this.entries.delete(path)) this.changed();
  }

  rename(from: string, to: string): void {
    const entry = this.entries.get(from);
    if (!entry) return;
    this.entries.delete(from);
    this.set({ ...entry, path: to });
  }

  clear(): void {
    this.entries.clear();
    this.changed();
  }

  changed(): void {
    this.revision++;
    this.ranking = undefined;
  }

  // The notes that can be found, in the order of their paths.
  listed(): NoteEntry[] {
    return this.rank().notes;
  }

  // One vector of length 1 per accepted note, for the map.
  vectors(accept: (path: string) => boolean, folderWeight: number): { paths: string[]; vectors: Float32Array } {
    const r = this.rank();
    const notes = r.notes.filter((n) => accept(n.path));
    const vectors = new Float32Array(notes.length * DIMENSIONS);
    notes.forEach((note, n) => vectors.set(this.withFolder(this.content(note, r), note.path, r, folderWeight), n * DIMENSIONS));
    return { paths: notes.map((n) => n.path), vectors };
  }

  // The vectors that relatedTo compares, for the table of similar notes: the same numbers, so the same scores.
  comparable(accept: (path: string) => boolean): { paths: string[]; vectors: Float32Array } {
    return this.vectors(accept, FOLDER_WEIGHT);
  }

  // Nearest first. Notes that have nothing in common with this one are left out, so there may be fewer than the limit.
  related(path: string, limit: number): Hit[] {
    const entry = this.entries.get(path);
    return entry ? this.relatedTo(entry, limit) : [];
  }

  relatedTo(entry: NoteEntry, limit: number, accept: (path: string) => boolean = () => true): Hit[] {
    if (entry.lines.length === 0) return [];
    const r = this.rank();
    const content = this.content(entry, r);
    return this.nearest(this.withFolder(content, entry.path, r), content, limit, (path) => path !== entry.path && accept(path));
  }

  // For a note that is only a list of other notes: what those are related to, without them.
  relatedToAll(paths: string[], list: string, limit: number, accept: (path: string) => boolean = () => true): Hit[] {
    const r = this.rank();
    const own = new Set([list, ...paths]);
    const mean = new Float32Array(DIMENSIONS);
    for (const path of new Set(paths)) {
      const n = r.places.get(path);
      if (n !== undefined) for (let i = 0; i < DIMENSIONS; i++) mean[i]! += r.vectors[n * DIMENSIONS + i]!;
    }
    normalise(mean);
    return this.nearest(mean, mean, limit, (path) => !own.has(path) && accept(path));
  }

  // content: decides which section of a note is the matching one.
  private nearest(vector: Float32Array, content: Float32Array, limit: number, accept: (path: string) => boolean): Hit[] {
    const r = this.rank();
    const scores = new Float32Array(r.notes.length);
    for (let n = 0; n < scores.length; n++) {
      if (!accept(r.notes[n]!.path)) {
        scores[n] = -Infinity;
        continue;
      }
      let sum = 0;
      for (let i = 0, o = n * DIMENSIONS; i < DIMENSIONS; i++) sum += vector[i]! * r.vectors[o + i]!;
      scores[n] = sum > 0 ? sum : -Infinity; // 0 and less: nothing in common
    }
    return best(scores, limit).map((n) => this.hit(r.notes[n]!, scores[n]!, content));
  }

  // How alike two notes are, 1 at most. 0 if one of them cannot be found.
  likeness(a: string, b: string): number {
    const { places, vectors } = this.rank();
    const [i, j] = [places.get(a), places.get(b)];
    if (i === undefined || j === undefined) return 0;
    let sum = 0;
    for (let d = 0; d < DIMENSIONS; d++) sum += vectors[i * DIMENSIONS + d]! * vectors[j * DIMENSIONS + d]!;
    return sum;
  }

  // Finds notes by the meaning of the question, and lifts notes that hold its exact words.
  search(question: Float32Array, text: string, limit: number, accept: (path: string) => boolean = () => true): Hit[] {
    const r = this.rank();
    const accepted = r.notes.map((n) => accept(n.path));
    const byWords = this.wordScores(text, r);
    let top = 0;
    byWords.forEach((s, n) => (top = accepted[n] ? Math.max(top, s) : top));
    const scores = new Float32Array(r.notes.length).fill(-Infinity);
    r.notes.forEach((note, n) => {
      if (!accepted[n]) return;
      let similarity = -1;
      for (let s = 0; s < note.lines.length; s++) similarity = Math.max(similarity, dotBytes(question, note.vectors, s * DIMENSIONS));
      scores[n] = similarity + (top > 0 ? (WORD_WEIGHT * byWords[n]!) / top : 0);
    });
    return best(scores, limit).map((n) => this.hit(r.notes[n]!, scores[n]!, question));
  }

  private hit(note: NoteEntry, score: number, vector: Float32Array): Hit {
    let section = 0;
    let highest = -Infinity;
    for (let s = 0; s < note.lines.length; s++) {
      const d = dotBytes(vector, note.vectors, s * DIMENSIONS);
      if (d > highest) [highest, section] = [d, s];
    }
    return { path: note.path, score: Math.min(1, Math.max(0, score)), section, line: note.lines[section]! };
  }

  // BM25 with one document per note.
  private wordScores(text: string, r: Ranking): Float32Array {
    const scores = new Float32Array(r.notes.length);
    for (const hash of new Set(words(text).map(wordHash))) {
      const counts = r.notes.map((n) => countOf(n.words, hash));
      const having = counts.filter((c) => c > 0).length;
      if (having === 0) continue;
      const rarity = Math.log(1 + (r.notes.length - having + 0.5) / (having + 0.5));
      counts.forEach((c, n) => {
        if (c > 0) scores[n]! += (rarity * c * 2.2) / (c + 1.2 * (0.25 + (0.75 * r.lengths[n]!) / r.averageWords));
      });
    }
    return scores;
  }

  private content(entry: NoteEntry, r: Ranking): Float32Array {
    const v = new Float32Array(DIMENSIONS);
    sumOfSections(entry, v);
    for (let i = 0; i < DIMENSIONS; i++) v[i]! -= r.mean[i]!;
    normalise(v);
    return v;
  }

  private withFolder(content: Float32Array, path: string, r: Ranking, weight = FOLDER_WEIGHT): Float32Array {
    const folder = this.folders.get(folderText(path));
    if (!folder) return content;
    const f = Float32Array.from(folder, (x, i) => x / 127 - r.folderMean[i]!);
    normalise(f);
    const v = content.map((x, i) => x + weight * f[i]!);
    normalise(v);
    return v;
  }

  private rank(): Ranking {
    if (this.ranking) return this.ranking;
    // In the order of their paths, so that every device adds up the same numbers in the same order.
    const notes = [...this.entries.values()].filter((e) => !e.generated && e.lines.length > 0).sort((a, b) => (a.path < b.path ? -1 : 1));
    const vectors = new Float32Array(notes.length * DIMENSIONS);
    const mean = new Float32Array(DIMENSIONS);
    const folderMean = new Float32Array(DIMENSIONS);
    const row = (n: number): Float32Array => vectors.subarray(n * DIMENSIONS, (n + 1) * DIMENSIONS);
    const r: Ranking = {
      notes,
      places: new Map(notes.map((note, n) => [note.path, n])),
      vectors,
      mean,
      folderMean,
      lengths: Float32Array.from(notes, (n) => n.words.reduce((sum, w) => sum + (w & 255), 0)),
      averageWords: 1,
    };
    notes.forEach((note, n) => {
      sumOfSections(note, row(n));
      const folder = this.folders.get(folderText(note.path));
      for (let i = 0; i < DIMENSIONS; i++) {
        mean[i]! += vectors[n * DIMENSIONS + i]! / notes.length;
        if (folder) folderMean[i]! += folder[i]! / 127 / notes.length;
      }
    });
    // With few notes the mean says more about those notes than about what all texts have in common, so it counts less.
    const trust = notes.length / (notes.length + 20);
    for (let i = 0; i < DIMENSIONS; i++) {
      mean[i]! *= trust;
      folderMean[i]! *= trust;
    }
    notes.forEach((note, n) => row(n).set(this.withFolder(this.content(note, r), note.path, r)));
    r.averageWords = Math.max(1, r.lengths.reduce((a, b) => a + b, 0) / Math.max(1, notes.length));
    this.ranking = r;
    return r;
  }
}

// How often a word occurs in a note. The numbers are sorted, the hash is in the upper 24 bits.
function countOf(packed: Uint32Array, hash: number): number {
  let low = 0;
  let high = packed.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (packed[middle]! >>> 8 < hash) low = middle + 1;
    else high = middle;
  }
  return low < packed.length && packed[low]! >>> 8 === hash ? packed[low]! & 255 : 0;
}
