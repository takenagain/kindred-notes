// Made-up notes with vectors along a few axes, so that tests can say what is near what.
import { DIMENSIONS, type NoteEntry } from "../src/index/format";
import { countWords } from "../src/text/words";
import { noteTitle } from "../src/text/prepare";

// { 0: 1, 3: 0.5 } points mostly along axis 0 and a bit along axis 3.
export function axis(parts: Record<number, number>): Float32Array {
  const v = new Float32Array(DIMENSIONS);
  for (const [i, x] of Object.entries(parts)) v[Number(i)] = x;
  const length = Math.hypot(...v);
  return v.map((x) => x / length);
}

export function toBytes(v: Float32Array): Int8Array {
  return Int8Array.from(v, (x) => Math.round(x * 127));
}

let next = 1;

export function entry(path: string, sections: Float32Array[], options: { text?: string; weights?: number[]; generated?: boolean } = {}): NoteEntry {
  const vectors = new Int8Array(sections.length * DIMENSIONS);
  sections.forEach((s, i) => vectors.set(toBytes(s), i * DIMENSIONS));
  return {
    path,
    generated: options.generated ?? false,
    lines: Uint32Array.from(sections, (_s, i) => i * 10),
    weights: Uint16Array.from(options.weights ?? sections.map(() => 300)),
    hashes: Uint32Array.from(sections.flatMap(() => [next++, 7])),
    words: countWords([noteTitle(path), options.text ?? ""]),
    vectors,
  };
}
