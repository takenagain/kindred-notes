// The nearest notes of every note, by comparing all pairs. 3,500 notes take about two seconds in a worker.
import { DIMENSIONS } from "../index/format";

export interface Neighbours {
  k: number;
  index: Int32Array; // k per note, nearest first
  similarity: Float32Array;
}

export function neighbours(vectors: Float32Array, count: number, wanted: number): Neighbours {
  const k = Math.max(0, Math.min(wanted, count - 1));
  const index = new Int32Array(count * k).fill(-1);
  const similarity = new Float32Array(count * k).fill(-Infinity);
  const offer = (note: number, other: number, s: number): void => {
    const start = note * k;
    let at = start + k - 1;
    if (s <= similarity[at]!) return;
    for (; at > start && similarity[at - 1]! < s; at--) {
      similarity[at] = similarity[at - 1]!;
      index[at] = index[at - 1]!;
    }
    similarity[at] = s;
    index[at] = other;
  };
  if (k === 0) return { k, index, similarity };
  for (let i = 0; i < count; i++) {
    const a = i * DIMENSIONS;
    for (let j = i + 1; j < count; j++) {
      const b = j * DIMENSIONS;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      for (let d = 0; d < DIMENSIONS; d += 4) {
        s0 += vectors[a + d]! * vectors[b + d]!;
        s1 += vectors[a + d + 1]! * vectors[b + d + 1]!;
        s2 += vectors[a + d + 2]! * vectors[b + d + 2]!;
        s3 += vectors[a + d + 3]! * vectors[b + d + 3]!;
      }
      const s = s0 + s1 + s2 + s3;
      offer(i, j, s);
      offer(j, i, s);
    }
  }
  return { k, index, similarity };
}
