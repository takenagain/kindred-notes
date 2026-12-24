// The table of links and similar notes, for the devices that only read. Paths are not stored, only their hashes: the
// reader finds them among the notes of its vault. Two paths with the same hash are both left out.
import type { Neighbours } from "../map/neighbours";
import { hash32 } from "./format";

export interface GraphEdges {
  links: { from: string; to: string; count: number }[]; // only notes that exist now
  similar: { a: string; b: string; score: number }[]; // each pair once, with its higher score
}

export const SIMILAR_PER_NOTE = 12; // nearest notes of every note on the map

const MAGIC = "KNED";
const FORMAT = 2; // raise it when the bytes change
const BODY = 12; // after magic, format and checksum; the checksum is of the body only
const MOST_LINKS = 0xffff; // per note, the count is stored in 16 bits
const MOST_SIMILAR = 255; // per note, the count is stored in 8 bits

type Items = Map<string, Map<string, number>>; // note to other note to value

// The nearest notes of each note, from the neighbours found by the engine. A pair is listed once, with its higher score,
// and only if the score is above zero.
export function similarOf(paths: string[], near: Neighbours): GraphEdges["similar"] {
  const pairs = new Map<string, { a: string; b: string; score: number }>();
  paths.forEach((path, i) => {
    for (let n = 0; n < near.k; n++) {
      const j = near.index[i * near.k + n]!;
      const score = near.similarity[i * near.k + n]!;
      if (j < 0 || j >= paths.length || j === i || !(score > 0)) continue;
      const other = paths[j]!;
      const [a, b] = path < other ? [path, other] : [other, path];
      const key = `${a}\n${b}`;
      const found = pairs.get(key);
      if (!found || score > found.score) pairs.set(key, { a, b, score });
    }
  });
  return [...pairs.values()];
}

// The pairs with a note under its new name. Used between two maps, when the scores are kept and only the names move.
export function renameSimilar(similar: GraphEdges["similar"], from: string, to: string): GraphEdges["similar"] {
  return similar.map((pair) => {
    const { a, b, score } = pair;
    if (a !== from && b !== from) return pair;
    const [x, y] = [a === from ? to : a, b === from ? to : b];
    return x < y ? { a: x, b: y, score } : { a: y, b: x, score };
  });
}

// The same bytes for the same edges, whatever their order. Numbers are little-endian.
export function encodeEdges(edges: GraphEdges): ArrayBuffer {
  const links: Items = new Map();
  for (const { from, to, count } of edges.links) {
    if (from === to) continue;
    const row = links.get(from) ?? new Map<string, number>();
    row.set(to, Math.min(255, (row.get(to) ?? 0) + count));
    links.set(from, row);
  }
  const similar: Items = new Map();
  for (const { a, b, score } of edges.similar) {
    if (a === b) continue;
    for (const [x, y] of [[a, b], [b, a]]) {
      const row = similar.get(x) ?? new Map<string, number>();
      row.set(y, Math.max(row.get(y) ?? 0, score));
      similar.set(x, row);
    }
  }
  const linkRows = rowsOf(links, (count) => count, MOST_LINKS);
  const similarRows = rowsOf(similar, (score) => Math.round(Math.max(0, Math.min(1, score)) * 255), MOST_SIMILAR);

  const size = BODY + 4 + linkRows.reduce((sum, r) => sum + 6 + r.items.length * 5, 0) + 4 + similarRows.reduce((sum, r) => sum + 5 + r.items.length * 5, 0);
  const file = new ArrayBuffer(size);
  const view = new DataView(file);
  const bytes = new Uint8Array(file);
  for (let i = 0; i < MAGIC.length; i++) bytes[i] = MAGIC.charCodeAt(i);
  view.setUint32(4, FORMAT, true);
  let at = BODY;
  view.setUint32(at, linkRows.length, true);
  at += 4;
  for (const row of linkRows) {
    view.setUint32(at, row.hash, true);
    view.setUint16(at + 4, row.items.length, true);
    at += 6;
    for (const item of row.items) {
      view.setUint32(at, item.hash, true);
      view.setUint8(at + 4, item.value);
      at += 5;
    }
  }
  view.setUint32(at, similarRows.length, true);
  at += 4;
  for (const row of similarRows) {
    view.setUint32(at, row.hash, true);
    view.setUint8(at + 4, row.items.length);
    at += 5;
    for (const item of row.items) {
      view.setUint32(at, item.hash, true);
      view.setUint8(at + 4, item.value);
      at += 5;
    }
  }
  view.setUint32(8, checksum(bytes.subarray(BODY)), true);
  return file;
}

// A flipped byte in the body must not be read as other links. The same hash as for the paths, over the bytes as characters.
function checksum(bytes: Uint8Array): number {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return hash32(text);
}

// null for a file that is damaged or of another version. The paths are the notes of the vault now.
export function decodeEdges(file: ArrayBuffer, paths: Iterable<string>): GraphEdges | null {
  const names = namesByHash(paths);
  const view = new DataView(file);
  const bytes = new Uint8Array(file);
  if (file.byteLength < BODY || String.fromCharCode(...bytes.subarray(0, 4)) !== MAGIC || view.getUint32(4, true) !== FORMAT) return null;
  if (view.getUint32(8, true) !== checksum(bytes.subarray(BODY))) return null;
  let at = BODY;
  const take = (n: number): number => {
    if (at + n > file.byteLength) throw new RangeError("The edges file is too short.");
    at += n;
    return at - n;
  };
  const edges: GraphEdges = { links: [], similar: [] };
  const seen = new Set<string>();
  try {
    for (let rows = view.getUint32(take(4), true); rows > 0; rows--) {
      const from = names.get(view.getUint32(take(4), true));
      for (let n = view.getUint16(take(2), true); n > 0; n--) {
        const to = names.get(view.getUint32(take(4), true));
        const count = view.getUint8(take(1));
        if (from && to && from !== to) edges.links.push({ from, to, count });
      }
    }
    for (let rows = view.getUint32(take(4), true); rows > 0; rows--) {
      const first = names.get(view.getUint32(take(4), true));
      for (let n = view.getUint8(take(1)); n > 0; n--) {
        const other = names.get(view.getUint32(take(4), true));
        const score = view.getUint8(take(1)) / 255;
        if (!first || !other || first === other) continue;
        const [a, b] = first < other ? [first, other] : [other, first];
        const key = `${a}\n${b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.similar.push({ a, b, score });
      }
    }
  } catch {
    return null;
  }
  return at === file.byteLength ? edges : null;
}

// Hashes that two or more paths share are marked null: nothing can be said about those.
function namesByHash(paths: Iterable<string>): Map<number, string | null> {
  const names = new Map<number, string | null>();
  for (const path of paths) {
    const h = hash32(path);
    names.set(h, names.has(h) ? null : path);
  }
  return names;
}

interface Row {
  hash: number;
  items: { hash: number; value: number }[];
}

// One row per note with items, rows in the order of the hashes of the notes, items in the order of their hashes.
// Too many items for the count: the strongest are kept.
function rowsOf(lists: Items, valueOf: (x: number) => number, most: number): Row[] {
  const rows: (Row & { path: string })[] = [];
  for (const [path, row] of lists) {
    if (row.size === 0) continue;
    const strongest = [...row]
      .map(([other, value]) => ({ path: other, hash: hash32(other), value: valueOf(value) }))
      .sort((x, y) => y.value - x.value || (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))
      .slice(0, most);
    const items = strongest.sort((x, y) => x.hash - y.hash || (x.path < y.path ? -1 : 1));
    rows.push({ path, hash: hash32(path), items });
  }
  rows.sort((x, y) => x.hash - y.hash || (x.path < y.path ? -1 : 1));
  return rows.map(({ hash, items }) => ({ hash, items }));
}
