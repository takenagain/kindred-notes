// From the vectors of all notes to a map: positions, groups and smaller groups. Runs in a worker.
import { DIMENSIONS } from "../index/format";
import { findGroups, linksFrom, mergeSmall, type Links } from "./groups";
import { layout, random } from "./layout";
import { neighbours, type Neighbours } from "./neighbours";

export interface MapInput {
  count: number;
  vectors: Float32Array; // one row of length 1 per note
  positions: Float32Array | null; // x and y in the old map, NaN for a new note
  unit: number; // of the old map
  links: [number, number][]; // pairs of notes that link to each other, by place in the list
}

export interface MapResult {
  positions: Float32Array; // x and y from 0 to 10,000
  unit: number; // size of one step of the layout in these positions: needed to go on from here
  groups: Int32Array; // per note, 0 is the largest group
  subgroups: Int32Array; // per note, numbered through all groups
  touching: number[][]; // per pair of groups: how much they lie side by side
}

const SIZE = 10_000;
const NEIGHBOURS = 15;
const between = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));

export function buildMap(input: MapInput): MapResult {
  const { count, vectors } = input;
  if (count < 3) {
    const middle = Float32Array.from({ length: count * 2 }, (_, i) => SIZE / 2 + (i % 2 === 0 ? (i - count + 1) * 500 : 0));
    return { positions: middle, unit: SIZE / 20, groups: new Int32Array(count), subgroups: new Int32Array(count), touching: [[0]] };
  }
  const near = neighbours(vectors, count, NEIGHBOURS);
  const links = linksFrom(near, count, input.links);
  const groups = groupsNear(count, links, between(Math.round(Math.sqrt(count) / 3.2), 2, 16), Math.max(3, Math.round(count / 150)));
  const subgroups = split(count, links, groups);
  const { positions, unit } = place(input, near, links);
  return { positions, unit, groups, subgroups, touching: sideBySide(positions, groups) };
}

// Looks for the resolution that gives about the wanted number of groups.
function groupsNear(count: number, links: Links, wanted: number, smallest: number): Int32Array {
  let low = 0.05;
  let high = 6;
  let best: Int32Array | undefined;
  let bestMiss = Infinity;
  for (let round = 0; round < 8 && bestMiss > 0; round++) {
    const resolution = round === 0 ? 1 : Math.sqrt(low * high);
    const groups = mergeSmall(findGroups(count, links, resolution), links, smallest);
    const found = groups.reduce((m, g) => Math.max(m, g), 0) + 1;
    if (Math.abs(found - wanted) < bestMiss) [best, bestMiss] = [groups, Math.abs(found - wanted)];
    if (found > wanted) high = resolution;
    else low = resolution;
  }
  return best!;
}

function split(count: number, links: Links, groups: Int32Array): Int32Array {
  const out = new Int32Array(count);
  const total = groups.reduce((m, g) => Math.max(m, g), 0) + 1;
  let next = 0;
  for (let g = 0; g < total; g++) {
    const members: number[] = [];
    const place = new Map<number, number>();
    groups.forEach((x, i) => x === g && place.set(i, members.push(i) - 1));
    const inside = [...links.a.keys()].filter((l) => groups[links.a[l]!] === g && groups[links.b[l]!] === g);
    const own: Links = {
      a: Int32Array.from(inside, (l) => place.get(links.a[l]!)!),
      b: Int32Array.from(inside, (l) => place.get(links.b[l]!)!),
      weight: Float32Array.from(inside, (l) => links.weight[l]!),
    };
    const parts = members.length < 30 ? new Int32Array(members.length) : groupsNear(members.length, own, between(Math.round(members.length / 25), 2, 8), 5);
    members.forEach((i, m) => (out[i] = next + parts[m]!));
    next += parts.reduce((m, p) => Math.max(m, p), 0) + 1;
  }
  return out;
}

function place(input: MapInput, near: Neighbours, links: Links): { positions: Float32Array; unit: number } {
  const { count, vectors, positions: old, unit } = input;
  const known = old ? Array.from({ length: count }, (_, i) => Number.isFinite(old[i * 2]!)) : [];
  const enough = old !== null && unit > 0 && known.filter(Boolean).length > count / 2;
  let xy: Float32Array;
  if (enough) {
    // Go on from the old map with small steps. A new note starts among its nearest neighbours.
    xy = Float32Array.from(old, (p) => (p - SIZE / 2) / unit);
    known.forEach((k, i) => {
      if (k) return;
      const around = [...near.index.subarray(i * near.k, (i + 1) * near.k)].filter((j) => known[j]).slice(0, 4);
      for (const axis of [0, 1]) xy[i * 2 + axis] = around.length ? around.reduce((s, j) => s + xy[j * 2 + axis]!, 0) / around.length + 0.05 * (i % 3) : 0;
    });
    xy = layout(count, links, xy, { epochs: 60, seed: 5, rate: 0.15 });
  } else {
    xy = layout(count, links, mainDirections(vectors, count), { epochs: 400, seed: 5, rate: 1 });
  }
  return fit(xy, enough ? unit : 0);
}

// The first two principal components, from -10 to 10: a start that already has the coarse order.
function mainDirections(vectors: Float32Array, count: number): Float32Array {
  const D = DIMENSIONS;
  const mean = new Float32Array(D);
  for (let i = 0; i < count * D; i++) mean[i % D]! += vectors[i]! / count;
  const rnd = random(2);
  const found: Float32Array[] = [];
  const out = new Float32Array(count * 2);
  for (const axis of [0, 1]) {
    let direction = Float32Array.from({ length: D }, () => rnd() - 0.5);
    const along = new Float32Array(count);
    for (let round = 0; round < 30; round++) {
      const next = new Float32Array(D);
      for (let i = 0; i < count; i++) {
        let s = 0;
        for (let d = 0; d < D; d++) s += (vectors[i * D + d]! - mean[d]!) * direction[d]!;
        along[i] = s;
        for (let d = 0; d < D; d++) next[d]! += s * (vectors[i * D + d]! - mean[d]!);
      }
      for (const f of found) {
        const s = next.reduce((sum, x, d) => sum + x * f[d]!, 0);
        f.forEach((x, d) => (next[d]! -= s * x));
      }
      const length = Math.hypot(...next) || 1;
      direction = next.map((x) => x / length);
    }
    found.push(direction);
    const top = along.reduce((m, x) => Math.max(m, Math.abs(x)), 1e-9);
    along.forEach((x, i) => (out[i * 2 + axis] = (x / top) * 10 + (rnd() - 0.5) * 0.01));
  }
  return out;
}

// Moves and scales the picture into the square. The old scale stays as long as everything fits.
function fit(xy: Float32Array, unit: number): { positions: Float32Array; unit: number } {
  const range = (axis: number): [low: number, high: number] => {
    let low = Infinity;
    let high = -Infinity;
    for (let i = axis; i < xy.length; i += 2) [low, high] = [Math.min(low, xy[i]!), Math.max(high, xy[i]!)];
    return [low, high];
  };
  const [x, y] = [range(0), range(1)];
  const largest = Math.max(x[1] - x[0], y[1] - y[0], 1e-6);
  const stays = unit > 0 && [...x, ...y].every((p) => Math.abs(p * unit) <= SIZE / 2) && largest * unit > SIZE * 0.8;
  const scale = stays ? unit : SIZE / largest;
  const middle = stays ? [0, 0] : [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2];
  return { positions: xy.map((p, i) => between(Math.round((p - middle[i % 2]!) * scale + SIZE / 2), 0, SIZE)), unit: scale };
}

function sideBySide(positions: Float32Array, groups: Int32Array): number[][] {
  const count = groups.length;
  const total = groups.reduce((m, g) => Math.max(m, g), 0) + 1;
  const touching = Array.from({ length: total }, () => new Array<number>(total).fill(0));
  const nearest = 6;
  for (let i = 0; i < count; i++) {
    const close: [distance: number, note: number][] = [];
    for (let j = 0; j < count; j++) {
      if (j === i) continue;
      const d = (positions[i * 2]! - positions[j * 2]!) ** 2 + (positions[i * 2 + 1]! - positions[j * 2 + 1]!) ** 2;
      if (close.length < nearest || d < close[close.length - 1]![0]) {
        close.push([d, j]);
        close.sort((a, b) => a[0] - b[0]);
        if (close.length > nearest) close.pop();
      }
    }
    for (const [, j] of close) {
      const [a, b] = [groups[i]!, groups[j]!];
      if (a === b) continue;
      touching[a]![b]!++;
      touching[b]![a]!++;
    }
  }
  return touching;
}
