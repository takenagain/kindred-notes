// A note before the model: its sections as the model will read them, and everything else the index keeps.
import { lineKey, noteTitle, readLines, sectionInput, splitSections, titleWords, type NoteText } from "../text/prepare";
import { countWords } from "../text/words";
import { DIMENSIONS, hash32, type NoteEntry } from "./format";

export interface PreparedNote extends Omit<NoteEntry, "vectors"> {
  inputs: string[]; // one text per section
}

const FULL_WEIGHT = 300;

export function hashOfLine(text: string): number {
  return hash32(lineKey(text));
}

export function prepareNote(path: string, note: string | NoteText, repeated: ReadonlySet<number>): PreparedNote {
  const { lines, generated } = typeof note === "string" ? readLines(note) : note;
  const title = noteTitle(path);
  const sections = splitSections(lines, (key) => repeated.has(hash32(key)));
  const inputs = sections.map((s) => sectionInput(title, s));
  // A note without text is still found by its title, unless that is only a date.
  const titleOnly = sections.length === 0 && !generated && titleWords(title) !== "";
  if (titleOnly) {
    sections.push({ line: 0, heading: "", text: "x".repeat(FULL_WEIGHT) });
    inputs.push(titleWords(title));
  }
  return {
    path,
    generated,
    lines: Uint32Array.from(sections, (s) => s.line),
    weights: Uint16Array.from(sections, (s) => Math.min(s.text.length, FULL_WEIGHT)),
    hashes: Uint32Array.from(inputs.flatMap((text) => [hash32(text), hash32(text, 0x9747b28c)])),
    // The title counts twice: a word in it says more than one in the text.
    words: countWords([title, title, ...(titleOnly ? [] : sections.map((s) => `${s.heading} ${s.text}`))]),
    inputs,
  };
}

// One number for the text of a section, the same in every note.
export function sectionKey(hashes: Uint32Array, section: number): number {
  return hashes[section * 2]! * 0x200000 + (hashes[section * 2 + 1]! & 0x1fffff);
}

const equal = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.prototype.every.call(a, (x, i) => x === b[i]);

export function sameText(a: Pick<NoteEntry, "hashes">, b: Pick<NoteEntry, "hashes">): boolean {
  return equal(a.hashes, b.hashes);
}

export function sameEntry(a: Omit<NoteEntry, "vectors">, b: Omit<NoteEntry, "vectors">): boolean {
  return sameText(a, b) && a.generated === b.generated && equal(a.lines, b.lines) && equal(a.weights, b.weights) && equal(a.words, b.words);
}

export type KnownVector = (key: number) => Int8Array | undefined;

export function vectorsOf(entry: NoteEntry | undefined): KnownVector {
  if (!entry) return () => undefined;
  const places = new Map(Array.from(entry.lines, (_l, s) => [sectionKey(entry.hashes, s), s]));
  return (key) => {
    const s = places.get(key);
    return s === undefined ? undefined : entry.vectors.subarray(s * DIMENSIONS, (s + 1) * DIMENSIONS);
  };
}

// The vector of every section there is, by the hash of its text: notes that moved or were split need no new ones.
export function vectorsOfAll(entries: Iterable<NoteEntry>): KnownVector {
  const places = new Map<number, [NoteEntry, number]>();
  for (const entry of entries) entry.lines.forEach((_l, s) => places.set(sectionKey(entry.hashes, s), [entry, s]));
  return (key) => {
    const place = places.get(key);
    return place?.[0].vectors.subarray(place[1] * DIMENSIONS, (place[1] + 1) * DIMENSIONS);
  };
}

export function firstOf(...sources: KnownVector[]): KnownVector {
  return (key) => {
    for (const known of sources) {
      const vector = known(key);
      if (vector) return vector;
    }
    return undefined;
  };
}

// The entry with the vectors that are known already, and the places of the sections that have none yet.
export function withVectors(note: PreparedNote, known: KnownVector): { entry: NoteEntry; missing: number[] } {
  const { inputs, ...rest } = note;
  const vectors = new Int8Array(inputs.length * DIMENSIONS);
  const missing: number[] = [];
  inputs.forEach((_text, s) => {
    const vector = known(sectionKey(note.hashes, s));
    if (vector) vectors.set(vector, s * DIMENSIONS);
    else missing.push(s);
  });
  return { entry: { ...rest, vectors }, missing };
}

const BATCH = 8;

// Adds the vectors: known ones are taken over, the rest is computed.
export async function complete(note: PreparedNote, known: KnownVector, embed: (texts: string[]) => Promise<Int8Array>): Promise<NoteEntry> {
  const { inputs } = note;
  const { entry, missing } = withVectors(note, known);
  const batches: number[][] = [];
  for (let i = 0; i < missing.length; i += BATCH) batches.push(missing.slice(i, i + BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const result = await embed(batch.map((s) => inputs[s]!));
      batch.forEach((s, i) => entry.vectors.set(result.subarray(i * DIMENSIONS, (i + 1) * DIMENSIONS), s * DIMENSIONS));
    }),
  );
  return entry;
}
