import { describe, expect, test } from "vitest";
import { decodeEdges, encodeEdges, renameSimilar, SIMILAR_PER_NOTE, similarOf, type GraphEdges } from "../src/index/edges";
import { DIMENSIONS, hash32 } from "../src/index/format";
import { folderText } from "../src/text/prepare";
import { NoteIndex } from "../src/index/note-index";
import { neighbours } from "../src/map/neighbours";
import { entry, toBytes } from "./fixtures";

// Deterministic random numbers, so that a failing case can be run again.
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const pool = (n: number): string[] => Array.from({ length: n }, (_, i) => `folder/note ${i}.md`);

// What a table should say after a round trip: pairs once, a before b, scores to a byte.
function expected(edges: GraphEdges): GraphEdges {
  const links = new Map<string, { from: string; to: string; count: number }>();
  for (const l of edges.links) if (l.from !== l.to) links.set(`${l.from}\n${l.to}`, { from: l.from, to: l.to, count: Math.min(255, l.count) });
  const similar = new Map<string, { a: string; b: string; score: number }>();
  for (const s of edges.similar) {
    const [a, b] = s.a < s.b ? [s.a, s.b] : [s.b, s.a];
    const score = Math.round(s.score * 255) / 255;
    const key = `${a}\n${b}`;
    similar.set(key, { a, b, score: Math.max(score, similar.get(key)?.score ?? 0) });
  }
  return { links: [...links.values()], similar: [...similar.values()] };
}

const sortKey = (x: object): string => JSON.stringify(x);
const sorted = (edges: GraphEdges): GraphEdges => ({
  links: [...edges.links].sort((x, y) => (sortKey(x) < sortKey(y) ? -1 : 1)),
  similar: [...edges.similar].sort((x, y) => (sortKey(x) < sortKey(y) ? -1 : 1)),
});

function randomEdges(next: () => number, notes: string[]): GraphEdges {
  const pick = (): string => notes[Math.floor(next() * notes.length)]!;
  const links: GraphEdges["links"] = [];
  const pairs = new Set<string>();
  for (let i = Math.floor(next() * 8); i > 0; i--) {
    const [from, to] = [pick(), pick()];
    if (from === to || pairs.has(`${from}\n${to}`)) continue;
    pairs.add(`${from}\n${to}`);
    links.push({ from, to, count: 1 + Math.floor(next() * 300) });
  }
  const similar: GraphEdges["similar"] = [];
  const seen = new Set<string>();
  for (let i = Math.floor(next() * 8); i > 0; i--) {
    const [a, b] = [pick(), pick()];
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    similar.push({ a, b, score: next() });
  }
  return { links, similar };
}

// Two different paths with the same hash, found by counting.
function collision(): [string, string] {
  const seen = new Map<number, string>();
  for (let i = 0; ; i++) {
    const path = `Notes/${i}.md`;
    const h = hash32(path);
    const other = seen.get(h);
    if (other !== undefined) return [other, path];
    seen.set(h, path);
  }
}

describe("the table of links and similar notes", () => {
  test("10,000 random tables come back as they went in", () => {
    const next = random(7);
    const notes = pool(12);
    for (let t = 0; t < 10_000; t++) {
      const edges = randomEdges(next, notes);
      const back = decodeEdges(encodeEdges(edges), notes);
      expect(back).not.toBeNull();
      expect(sorted(back!)).toEqual(sorted(expected(edges)));
    }
  });

  test("the same edges in another order give the same bytes", () => {
    const next = random(3);
    const notes = pool(40);
    for (let t = 0; t < 200; t++) {
      const edges = randomEdges(next, notes);
      const shuffled: GraphEdges = {
        links: [...edges.links].reverse(),
        similar: [...edges.similar].reverse().map((s) => (next() < 0.5 ? { a: s.b, b: s.a, score: s.score } : s)),
      };
      expect(new Uint8Array(encodeEdges(shuffled))).toEqual(new Uint8Array(encodeEdges(edges)));
    }
  });

  test("a note that is not in the vault any more is left out of what is read", () => {
    const edges: GraphEdges = {
      links: [{ from: "a.md", to: "b.md", count: 2 }, { from: "b.md", to: "gone.md", count: 1 }],
      similar: [{ a: "a.md", b: "gone.md", score: 0.9 }],
    };
    expect(decodeEdges(encodeEdges(edges), ["a.md", "b.md"])).toEqual({ links: [{ from: "a.md", to: "b.md", count: 2 }], similar: [] });
  });

  test("a count above 255 is kept at 255, and a link from a note to itself is not written", () => {
    const back = decodeEdges(encodeEdges({ links: [{ from: "a.md", to: "b.md", count: 900 }, { from: "a.md", to: "a.md", count: 3 }], similar: [] }), ["a.md", "b.md"]);
    expect(back!.links).toEqual([{ from: "a.md", to: "b.md", count: 255 }]);
  });

  test("two paths with the same hash are both left out, the others stay", () => {
    const [x, y] = collision();
    const edges: GraphEdges = {
      links: [{ from: x, to: "keep.md", count: 1 }, { from: "keep.md", to: y, count: 1 }, { from: "keep.md", to: "other.md", count: 4 }],
      similar: [{ a: x, b: y, score: 0.8 }, { a: "keep.md", b: "other.md", score: 0.5 }],
    };
    const back = decodeEdges(encodeEdges(edges), [x, y, "keep.md", "other.md"]);
    expect(back!.links).toEqual([{ from: "keep.md", to: "other.md", count: 4 }]);
    expect(back!.similar).toEqual([{ a: "keep.md", b: "other.md", score: Math.round(0.5 * 255) / 255 }]);
  });

  test("damaged files are refused", () => {
    const notes = pool(5);
    const file = encodeEdges({ links: [{ from: notes[0]!, to: notes[1]!, count: 2 }], similar: [{ a: notes[2]!, b: notes[3]!, score: 0.6 }] });
    const bytes = new Uint8Array(file);
    const copy = (change: (b: Uint8Array) => void): ArrayBuffer => {
      const b = bytes.slice();
      change(b);
      return b.buffer;
    };
    expect(decodeEdges(file, notes)).not.toBeNull();
    expect(decodeEdges(file.slice(0, file.byteLength - 1), notes)).toBeNull();
    expect(decodeEdges(new Uint8Array([...bytes, 0]).buffer, notes)).toBeNull();
    expect(decodeEdges(copy((b) => (b[0] = 0x58)), notes)).toBeNull();
    expect(decodeEdges(copy((b) => (b[4] = 1)), notes)).toBeNull();
    expect(decodeEdges(copy((b) => (b[8] = 9)), notes)).toBeNull();
    expect(decodeEdges(new ArrayBuffer(3), notes)).toBeNull();
    expect(decodeEdges(new Uint8Array(500).fill(7).buffer, notes)).toBeNull();
  });

  test("a flipped byte inside the body is refused, wherever it is", () => {
    const notes = pool(5);
    const file = encodeEdges({ links: [{ from: notes[0]!, to: notes[1]!, count: 2 }], similar: [{ a: notes[2]!, b: notes[3]!, score: 0.6 }] });
    for (let at = 12; at < file.byteLength; at++) {
      const bytes = new Uint8Array(file).slice();
      bytes[at] ^= 0x01;
      expect(decodeEdges(bytes.buffer, notes), `byte ${at}`).toBeNull();
    }
  });

  test("the file says its format and a checksum of its body after them", () => {
    const view = new DataView(encodeEdges({ links: [], similar: [] }));
    expect(view.getUint32(4, true)).toBe(2);
    expect(view.getUint32(8, true)).not.toBe(0);
  });
});

describe("similar notes after a rename", () => {
  test("the pair takes the new name, keeps its score, and stays in order", () => {
    expect(
      renameSimilar(
        [
          { a: "b.md", b: "c.md", score: 0.5 },
          { a: "a.md", b: "b.md", score: 0.7 },
        ],
        "b.md",
        "z.md",
      ),
    ).toEqual([
      { a: "c.md", b: "z.md", score: 0.5 },
      { a: "a.md", b: "z.md", score: 0.7 },
    ]);
  });
});

describe("similar notes from the nearest neighbours", () => {
  test("each pair once, with the higher score, and nothing with a score of zero", () => {
    const k = 2;
    // Note c lists b with a score of zero, which is not similar at all, so the pair b and c comes from b's list.
    const near = {
      k,
      index: Int32Array.from([1, 2, 0, 2, 0, 1]),
      similarity: Float32Array.from([0.9, 0.4, 0.9, 0.2, 0.4, 0]),
    };
    expect(similarOf(["a.md", "b.md", "c.md"], near)).toEqual([
      { a: "a.md", b: "b.md", score: expect.closeTo(0.9, 6) },
      { a: "a.md", b: "c.md", score: expect.closeTo(0.4, 6) },
      { a: "b.md", b: "c.md", score: expect.closeTo(0.2, 6) },
    ]);
  });
});

describe("the scores in the table are the scores of the panel", () => {
  test("nearest notes and their scores are those that relatedTo gives, for every note on the map", () => {
    const next = random(21);
    const vector = (): Float32Array => {
      const v = Float32Array.from({ length: DIMENSIONS }, () => next() - 0.5);
      const length = Math.hypot(...v);
      return v.map((x) => x / length);
    };
    const folders = ["Food", "Travel", "Work"];
    const index = new NoteIndex();
    const paths: string[] = [];
    for (let n = 0; n < 60; n++) {
      const path = `${folders[n % 3]}/Note ${n}.md`;
      paths.push(path);
      // Some notes share a topic, so that they are close to each other.
      const base = n % 5 === 0 ? vector() : null;
      const sections = Array.from({ length: 1 + (n % 3) }, () => (base ? mix(base, vector()) : vector()));
      index.set(entry(path, sections));
    }
    for (const folder of folders) index.folders.set(folderText(`${folder}/x.md`), toBytes(vector()));
    index.changed();
    const accept = (path: string): boolean => !path.endsWith("Note 7.md");

    const { paths: listed, vectors } = index.comparable(accept);
    const near = neighbours(vectors, listed.length, SIMILAR_PER_NOTE);
    listed.forEach((path, i) => {
      const hits = index.relatedTo(index.get(path)!, SIMILAR_PER_NOTE, accept);
      const row: [string, number][] = [];
      for (let n = 0; n < near.k; n++) {
        const j = near.index[i * near.k + n]!;
        if (j >= 0 && near.similarity[i * near.k + n]! > 0) row.push([listed[j]!, near.similarity[i * near.k + n]!]);
      }
      expect(row.map(([p]) => p)).toEqual(hits.map((h) => h.path));
      row.forEach(([, s], k) => expect(s).toBeCloseTo(hits[k]!.score, 5));
    });
    expect(similarOf(listed, near).length).toBeGreaterThan(0);
  });
});

// A mix of two vectors, of length 1.
function mix(a: Float32Array, b: Float32Array): Float32Array {
  const v = a.map((x, i) => x + b[i]!);
  const length = Math.hypot(...v);
  return v.map((x) => x / length);
}
