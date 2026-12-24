// Groups of notes: the Louvain method on the network of nearest neighbours.
import type { Neighbours } from "./neighbours";
import { random } from "./layout";

export interface Links {
  a: Int32Array;
  b: Int32Array;
  weight: Float32Array;
}

// Link strength as in UMAP: the nearest neighbour of a note counts 1, the others less with their distance, measured by
// how densely the notes lie around it. Links in both directions are joined. Each pair of notes that link to each other
// (linked, by place in the list) adds 1 on top.
export function linksFrom(near: Neighbours, count: number, linked: [number, number][] = []): Links {
  const { k, index, similarity } = near;
  const joined = new Map<number, number>();
  const wanted = Math.log2(Math.max(2, k));
  for (let i = 0; i < count && k > 0; i++) {
    const distance = Array.from({ length: k }, (_, n) => 1 - similarity[i * k + n]!);
    const first = distance[0]!;
    let low = 0;
    let high = 10;
    let width = 1;
    for (let round = 0; round < 40; round++) {
      width = (low + high) / 2;
      const sum = distance.reduce((s, d) => s + Math.exp(-(d - first) / width), 0);
      if (sum > wanted) high = width;
      else low = width;
    }
    width = Math.max(width, 1e-4);
    distance.forEach((d, n) => {
      const j = index[i * k + n]!;
      const weight = Math.exp(-(d - first) / width);
      const key = Math.min(i, j) * count + Math.max(i, j);
      const other = joined.get(key);
      joined.set(key, other === undefined ? weight : other + weight - other * weight);
    });
  }
  for (const [a, b] of linked) {
    const key = Math.min(a, b) * count + Math.max(a, b);
    joined.set(key, (joined.get(key) ?? 0) + 1);
  }
  const strong = [...joined].filter(([, w]) => w > 0.01).sort((x, y) => x[0] - y[0]);
  return {
    a: Int32Array.from(strong, ([key]) => Math.floor(key / count)),
    b: Int32Array.from(strong, ([key]) => key % count),
    weight: Float32Array.from(strong, ([, w]) => w),
  };
}

interface Graph {
  count: number;
  start: Int32Array; // of the neighbours of a node in "to" and "weight"
  to: Int32Array;
  weight: Float64Array;
  degree: Float64Array; // with loops counted twice
  total: number; // sum of all degrees
}

function graphOf(count: number, pairs: Map<number, number>, loops: Float64Array): Graph {
  const start = new Int32Array(count + 1);
  for (const key of pairs.keys()) {
    start[Math.floor(key / count) + 1]!++;
    start[(key % count) + 1]!++;
  }
  for (let i = 0; i < count; i++) start[i + 1]! += start[i]!;
  const next = start.slice();
  const to = new Int32Array(pairs.size * 2);
  const weight = new Float64Array(pairs.size * 2);
  const degree = loops.map((l) => l * 2);
  for (const [key, w] of pairs) {
    const a = Math.floor(key / count);
    const b = key % count;
    for (const [x, y] of [[a, b], [b, a]] as const) {
      to[next[x]!] = y;
      weight[next[x]!++] = w;
      degree[x]! += w;
    }
  }
  return { count, start, to, weight, degree, total: degree.reduce((s, d) => s + d, 0) };
}

// Moves single nodes to the group of a neighbour as long as that helps. Returns the group of every node.
function moveNodes(graph: Graph, resolution: number, rnd: () => number): Int32Array {
  const { count, start, to, weight, degree, total } = graph;
  const group = Int32Array.from({ length: count }, (_, i) => i);
  const sum = degree.slice(); // of the degrees in each group
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const shared = new Map<number, number>();
  for (let round = 0, moved = true; moved && round < 30; round++) {
    moved = false;
    for (const i of order) {
      shared.clear();
      const own = group[i]!;
      shared.set(own, 0);
      for (let e = start[i]!; e < start[i + 1]!; e++) shared.set(group[to[e]!]!, (shared.get(group[to[e]!]!) ?? 0) + weight[e]!);
      sum[own]! -= degree[i]!;
      let target = own;
      let highest = shared.get(own)! - (resolution * degree[i]! * sum[own]!) / total;
      for (const [g, w] of shared) {
        const gain = w - (resolution * degree[i]! * sum[g]!) / total;
        if (gain > highest + 1e-10) [target, highest] = [g, gain];
      }
      sum[target]! += degree[i]!;
      if (target !== own) {
        group[i] = target;
        moved = true;
      }
    }
  }
  return group;
}

// Group numbers from 0, the largest group first.
function renumber(labels: ArrayLike<number>): Int32Array {
  const sizes = new Map<number, number>();
  Array.prototype.forEach.call(labels, (l: number) => sizes.set(l, (sizes.get(l) ?? 0) + 1));
  const place = new Map([...sizes].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([label], i) => [label, i]));
  return Int32Array.from(labels, (l) => place.get(l)!);
}

// A higher resolution gives more and smaller groups.
export function findGroups(count: number, links: Links, resolution: number): Int32Array {
  const pairs = new Map<number, number>();
  links.a.forEach((a, l) => pairs.set(a * count + links.b[l]!, links.weight[l]!));
  let graph = graphOf(count, pairs, new Float64Array(count));
  let labels = Int32Array.from({ length: count }, (_, i) => i);
  const rnd = random(11);
  while (graph.total > 0) {
    const group = renumber(moveNodes(graph, resolution, rnd));
    const next = group.reduce((m, g) => Math.max(m, g), -1) + 1;
    if (next === graph.count) break;
    labels = labels.map((l) => group[l]!);
    // Every group becomes one node.
    const loops = new Float64Array(next);
    const merged = new Map<number, number>();
    for (let i = 0; i < graph.count; i++) {
      const inside = graph.degree[i]! - sumOf(graph.weight, graph.start[i]!, graph.start[i + 1]!);
      loops[group[i]!]! += inside / 2;
      for (let e = graph.start[i]!; e < graph.start[i + 1]!; e++) {
        const j = graph.to[e]!;
        if (j < i) continue;
        const [a, b] = [group[i]!, group[j]!];
        if (a === b) loops[a]! += graph.weight[e]!;
        else merged.set(Math.min(a, b) * next + Math.max(a, b), (merged.get(Math.min(a, b) * next + Math.max(a, b)) ?? 0) + graph.weight[e]!);
      }
    }
    graph = graphOf(next, merged, loops);
  }
  return renumber(labels);
}

function sumOf(values: Float64Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i]!;
  return sum;
}

// Groups below the smallest size join the group they have the strongest links to.
export function mergeSmall(labels: Int32Array, links: Links, smallest: number): Int32Array {
  const out = Int32Array.from(labels);
  const alone = new Set<number>();
  for (;;) {
    const sizes = new Map<number, number>();
    out.forEach((g) => sizes.set(g, (sizes.get(g) ?? 0) + 1));
    const small = [...sizes].filter(([g, n]) => n < smallest && !alone.has(g)).sort((a, b) => a[1] - b[1])[0]?.[0];
    if (small === undefined) return renumber(out);
    const strength = new Map<number, number>();
    links.a.forEach((a, l) => {
      const [ga, gb] = [out[a]!, out[links.b[l]!]!];
      if (ga !== gb && (ga === small || gb === small)) strength.set(ga === small ? gb : ga, (strength.get(ga === small ? gb : ga) ?? 0) + links.weight[l]!);
    });
    const target = [...strength].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (target === undefined) alone.add(small);
    else out.forEach((g, i) => g === small && (out[i] = target));
  }
}
