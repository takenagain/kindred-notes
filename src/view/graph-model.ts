// The dots and lines of the Topics page, worked out from the map and the table of links. Pure: no Obsidian, no canvas.
// buildGraph runs when the notes, the links or the map change. viewOf runs when an option changes. Neighbours and
// surroundings are answered from index arrays, so that they can run on every mouse move.
import { COLOURS } from "../map/colours";
import type { CurrentMap } from "../map/map-maker";
import type { GraphEdges } from "../index/edges";
import type { GraphOptions } from "../settings-data";
import { readFilter, type FilterNote } from "./graph-filter";

export interface NoteFact {
  title: string;
  tags: string[];
}

export interface GraphData {
  map: CurrentMap | undefined;
  edges: GraphEdges; // core.edges()
  fact: (path: string) => NoteFact; // title and tags of a note, on the map or not
  empty?: (path: string) => boolean; // a note without text of its own: no note of the map, see buildGraph
}

export type Colouring = GraphOptions["colours"];
export type Kind = "out" | "in" | "similar";

// Line flags. A link line runs from the first note of the pair (the smaller id) to the second.
export const FORWARD = 1; // the first note links to the second
export const BACK = 2; // the second note links to the first
export const SIMILAR = 4; // a line of similar notes, no arrows

export interface Entry {
  name: string;
  colour: number | undefined; // undefined: grey
}

export interface LegendItem extends Entry {
  entry: number; // place in graph.entries, for choosing it
  count: number; // dots on screen
}

// The neighbours of every node as index arrays. The entries of node i are to[start[i]] up to start[i + 1];
// via[] is the linked pair, or for similar notes the similar pair.
export interface Table {
  start: Int32Array;
  to: Int32Array;
  via: Int32Array;
}

// Node numbers: the notes on the map come first, in the order of the map; then the notes that are not on the map but
// have links (folder and theme notes). Any of them can be a dot, see viewOf.
export interface Graph {
  readonly mapCount: number; // the notes of the map come first, the empty ones among them
  readonly onMap: Uint8Array; // 1 for a note that is a note of the map; 0 for an empty one and for the nodes after mapCount
  readonly count: number;
  readonly path: string[];
  readonly notes: FilterNote[];
  readonly byPath: Map<string, number>;
  readonly x: Float64Array; // position on the map; a note that is not on the map is placed by viewOf
  readonly y: Float64Array;
  readonly size: Float64Array; // 1 to 2
  readonly hubs: Int32Array; // the nodes that are not on the map: folder, theme and empty notes
  readonly pairA: Int32Array; // one per pair of linked notes
  readonly pairB: Int32Array;
  readonly pairFlags: Uint8Array;
  readonly simA: Int32Array; // one per pair of similar notes
  readonly simB: Int32Array;
  readonly simScore: Float64Array;
  readonly simLink: Int32Array; // the linked pair of the same notes, or -1
  readonly out: Table; // links from the node
  readonly incoming: Table; // links to the node
  readonly similar: Table;
  readonly near: Table; // a note that is not on the map: the notes on the map it links with
  readonly entries: Record<Colouring, Entry[]>; // the last entry is the one for everything else
  readonly entryOf: Record<Colouring, Int32Array>; // per node, the index in entries
}

export interface View {
  readonly x: Float64Array; // place of every node here: the map's, or where a folder note is put
  readonly y: Float64Array;
  readonly candidate: Uint8Array; // passes the filter (and, for a note not on the map, is placed)
  readonly shown: Uint8Array; // a dot
  readonly dots: Int32Array;
  readonly lineA: Int32Array;
  readonly lineB: Int32Array;
  readonly lineFlags: Uint8Array;
  readonly lineScore: Float64Array; // of similar lines
  readonly linksOn: boolean;
  readonly similarOn: boolean;
  readonly threshold: number; // least similarity, from 0.5 to 0.95
}

const NONE = new Int32Array(0);
const OTHER: Entry = { name: "Not on the map", colour: undefined };

export function buildGraph(data: GraphData): Graph {
  const notes = data.map?.notes ?? [];
  const groups = data.map?.groups ?? [];
  const byPath = new Map<string, number>();
  const paths: string[] = [];
  const add = (path: string): number => {
    let id = byPath.get(path);
    if (id === undefined) {
      id = paths.length;
      byPath.set(path, id);
      paths.push(path);
    }
    return id;
  };
  for (const note of notes) add(note.path);
  const mapCount = paths.length;
  for (const link of data.edges.links) {
    add(link.from);
    add(link.to);
  }
  for (const pair of data.edges.similar) {
    add(pair.a);
    add(pair.b);
  }
  const count = paths.length;
  const key = (a: number, b: number): number => Math.min(a, b) * count + Math.max(a, b);
  // An empty note is found on the map by its title, but it is not a note of the map: it is a hub, as a folder note is.
  const empty = data.empty ?? (() => false);
  const onMap = Uint8Array.from({ length: count }, (_, i) => (i < mapCount && !empty(paths[i]!) ? 1 : 0));
  const hubList: number[] = [];
  for (let i = 0; i < count; i++) if (!onMap[i]) hubList.push(i);

  const pairOf = new Map<number, number>();
  const pairA: number[] = [];
  const pairB: number[] = [];
  const pairFlags: number[] = [];
  for (const link of data.edges.links) {
    const from = byPath.get(link.from)!;
    const to = byPath.get(link.to)!;
    if (from === to) continue;
    const k = key(from, to);
    let pair = pairOf.get(k);
    if (pair === undefined) {
      pair = pairA.length;
      pairOf.set(k, pair);
      pairA.push(Math.min(from, to));
      pairB.push(Math.max(from, to));
      pairFlags.push(0);
    }
    pairFlags[pair]! |= from < to ? FORWARD : BACK;
  }

  const simA: number[] = [];
  const simB: number[] = [];
  const simScore: number[] = [];
  const simLink: number[] = [];
  const seen = new Set<number>();
  for (const pair of data.edges.similar) {
    const a = byPath.get(pair.a)!;
    const b = byPath.get(pair.b)!;
    const k = key(a, b);
    if (a === b || seen.has(k)) continue;
    seen.add(k);
    simA.push(Math.min(a, b));
    simB.push(Math.max(a, b));
    simScore.push(pair.score);
    simLink.push(pairOf.get(k) ?? -1);
  }

  const deg = new Int32Array(count);
  pairA.forEach((a, p) => {
    deg[a]!++;
    deg[pairB[p]!]!++;
  });
  // From 1 up to, never quite, 2: a note with 20 links is one and a half times as large as a note without links. A fixed
  // curve keeps a dot the same size when other notes come or go.
  const size = Float64Array.from(deg, (d) => 1 + d / (d + 20));

  const x = new Float64Array(count);
  const y = new Float64Array(count);
  notes.forEach((note, i) => {
    x[i] = note.x;
    y[i] = note.y;
  });
  const hubs = Int32Array.from(hubList);
  const facts: FilterNote[] = paths.map((path) => ({ path, ...data.fact(path) }));

  const outFrom: number[] = [];
  const outTo: number[] = [];
  const outVia: number[] = [];
  const inFrom: number[] = [];
  const inTo: number[] = [];
  const inVia: number[] = [];
  const nearFrom: number[] = [];
  const nearTo: number[] = [];
  const nearVia: number[] = [];
  pairA.forEach((a, p) => {
    const b = pairB[p]!;
    const flags = pairFlags[p]!;
    if (flags & FORWARD) {
      outFrom.push(a);
      outTo.push(b);
      outVia.push(p);
      inFrom.push(b);
      inTo.push(a);
      inVia.push(p);
    }
    if (flags & BACK) {
      outFrom.push(b);
      outTo.push(a);
      outVia.push(p);
      inFrom.push(a);
      inTo.push(b);
      inVia.push(p);
    }
    // Only a note on the map can place a note that is not on the map.
    if (!onMap[a] && onMap[b]) {
      nearFrom.push(a);
      nearTo.push(b);
      nearVia.push(p);
    }
    if (!onMap[b] && onMap[a]) {
      nearFrom.push(b);
      nearTo.push(a);
      nearVia.push(p);
    }
  });
  const simFrom: number[] = [];
  const simTo: number[] = [];
  const simVia: number[] = [];
  simA.forEach((a, s) => {
    const b = simB[s]!;
    simFrom.push(a, b);
    simTo.push(b, a);
    simVia.push(s, s);
  });

  // Notes that lie next to each other on the map, for the colours of the parts of a topic.
  const adjacent = new Map<number, Map<number, number>>();
  const touch = (group: number, other: number, weight: number): void => {
    const row = adjacent.get(group) ?? new Map<number, number>();
    row.set(other, (row.get(other) ?? 0) + weight);
    adjacent.set(group, row);
  };
  nextTo(x, y, mapCount, (i, j) => {
    if (!onMap[i] || !onMap[j]) return;
    const [a, b] = [notes[i]!, notes[j]!];
    if (a.group !== b.group || a.subgroup === b.subgroup) return;
    touch(a.subgroup, b.subgroup, 1);
    touch(b.subgroup, a.subgroup, 1);
  });

  const topics = groups.flatMap((g, i) => (g.parent === -1 ? [i] : []));
  const parts = groups.flatMap((g, i) => (g.parent >= 0 ? [i] : []));
  const partColour = new Map<number, number>();
  for (const topic of topics) {
    for (const part of parts.filter((p) => groups[p]!.parent === topic)) {
      // The first part gets the first colour; a part takes the colour that its neighbours use least.
      const used = new Float64Array(COLOURS);
      for (const [other, weight] of adjacent.get(part) ?? []) {
        const colour = partColour.get(other);
        if (colour !== undefined) used[colour]! += weight;
      }
      let best = 0;
      for (let c = 1; c < COLOURS; c++) if (used[c]! < used[best]!) best = c;
      partColour.set(part, best);
    }
  }

  // Per colouring, the entry of every node. A note that is not on the map has the last entry.
  const topicEntry = new Map(topics.map((g, e) => [g, e]));
  const partEntry = new Map(parts.map((g, e) => [g, e]));
  const topicOf = new Int32Array(count).fill(topics.length);
  const partOf = new Int32Array(count).fill(parts.length);
  notes.forEach((note, i) => {
    if (!onMap[i]) return;
    topicOf[i] = topicEntry.get(note.group) ?? topics.length;
    partOf[i] = partEntry.get(note.subgroup) ?? parts.length;
  });

  // The eight folders with the most notes on the map, in the order of their size and then their name.
  const folderNotes = new Map<string, number>();
  notes.forEach((note, i) => {
    const folder = folderOf(note.path);
    if (onMap[i] && folder !== "") folderNotes.set(folder, (folderNotes.get(folder) ?? 0) + 1);
  });
  const largest = [...folderNotes]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, COLOURS)
    .map(([name]) => name);
  const folderEntry = Int32Array.from(paths, (p) => {
    const rank = largest.indexOf(folderOf(p));
    return rank < 0 ? largest.length : rank;
  });
  const entries: Record<Colouring, Entry[]> = {
    topic: [...topics.map((g) => ({ name: groups[g]!.name, colour: groups[g]!.colour })), OTHER],
    part: [...parts.map((g) => ({ name: groups[g]!.name, colour: partColour.get(g) })), OTHER],
    folder: [...largest.map((name, colour) => ({ name, colour })), { name: "Other", colour: undefined }],
  };

  return {
    mapCount,
    onMap,
    count,
    path: paths,
    notes: facts,
    byPath,
    x,
    y,
    size,
    hubs,
    pairA: Int32Array.from(pairA),
    pairB: Int32Array.from(pairB),
    pairFlags: Uint8Array.from(pairFlags),
    simA: Int32Array.from(simA),
    simB: Int32Array.from(simB),
    simScore: Float64Array.from(simScore),
    simLink: Int32Array.from(simLink),
    out: table(count, outFrom, outTo, outVia),
    incoming: table(count, inFrom, inTo, inVia),
    similar: table(count, simFrom, simTo, simVia),
    near: table(count, nearFrom, nearTo, nearVia),
    entries,
    entryOf: { topic: topicOf, part: partOf, folder: folderEntry },
  };
}

// What is on screen with these options. Dots: the notes that pass the filter and, with "alone" off, have a line.
// A note that is not on the map is a dot when it has links to at least two notes that pass the filter; it stands in the
// middle of them (the median).
export function viewOf(graph: Graph, options: GraphOptions): View {
  const { count, mapCount, near } = graph;
  const test = readFilter(options.filter);
  const pass = new Uint8Array(count);
  for (let i = 0; i < count; i++) pass[i] = test(graph.notes[i]!) ? 1 : 0;

  const x = Float64Array.from(graph.x);
  const y = Float64Array.from(graph.y);
  const candidate = new Uint8Array(count);
  for (let i = 0; i < mapCount; i++) if (graph.onMap[i]) candidate[i] = pass[i]!;
  if (options.hubs) {
    for (const hub of graph.hubs) {
      if (!pass[hub]) continue;
      const xs: number[] = [];
      const ys: number[] = [];
      for (let e = near.start[hub]!; e < near.start[hub + 1]!; e++) {
        const note = near.to[e]!;
        if (!pass[note]) continue;
        xs.push(x[note]!);
        ys.push(y[note]!);
      }
      if (xs.length < 2) continue;
      x[hub] = median(xs);
      y[hub] = median(ys);
      candidate[hub] = 1;
    }
  }

  const hasLine = new Uint8Array(count);
  const lineA: number[] = [];
  const lineB: number[] = [];
  const lineFlags: number[] = [];
  const lineScore: number[] = [];
  const line = (a: number, b: number, flags: number, score: number): void => {
    lineA.push(a);
    lineB.push(b);
    lineFlags.push(flags);
    lineScore.push(score);
    hasLine[a] = 1;
    hasLine[b] = 1;
  };
  const threshold = options.least / 100;
  if (options.links) {
    graph.pairA.forEach((a, p) => {
      const b = graph.pairB[p]!;
      if (candidate[a] && candidate[b]) line(a, b, graph.pairFlags[p]!, 0);
    });
  }
  if (options.similar) {
    graph.simA.forEach((a, s) => {
      const b = graph.simB[s]!;
      const score = graph.simScore[s]!;
      if (score < threshold || !candidate[a] || !candidate[b]) return;
      // Notes that are linked already have their line.
      if (options.links && graph.simLink[s]! >= 0) return;
      line(a, b, SIMILAR, score);
    });
  }

  const shown = new Uint8Array(count);
  const dots: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!candidate[i] || (!options.alone && !hasLine[i])) continue;
    shown[i] = 1;
    dots.push(i);
  }
  return {
    x,
    y,
    candidate,
    shown,
    dots: Int32Array.from(dots),
    lineA: Int32Array.from(lineA),
    lineB: Int32Array.from(lineB),
    lineFlags: Uint8Array.from(lineFlags),
    lineScore: Float64Array.from(lineScore),
    linksOn: options.links,
    similarOn: options.similar,
    threshold,
  };
}

// The dots that a dot is joined to by one kind of line. Empty for a note that is not a dot.
export function neighbours(graph: Graph, view: View, node: number, kind: Kind): Int32Array {
  if (!view.shown[node]) return NONE;
  const found: number[] = [];
  if (kind === "similar") {
    if (!view.similarOn) return NONE;
    const { start, to, via } = graph.similar;
    for (let e = start[node]!; e < start[node + 1]!; e++) {
      const other = to[e]!;
      const s = via[e]!;
      if (!view.candidate[other] || graph.simScore[s]! < view.threshold) continue;
      if (view.linksOn && graph.simLink[s]! >= 0) continue;
      found.push(other);
    }
  } else {
    if (!view.linksOn) return NONE;
    const { start, to } = kind === "out" ? graph.out : graph.incoming;
    for (let e = start[node]!; e < start[node + 1]!; e++) {
      if (view.candidate[to[e]!]) found.push(to[e]!);
    }
  }
  return Int32Array.from(found);
}

// The dots within steps of a dot, over the lines on screen, the node itself first.
export function surroundings(graph: Graph, view: View, node: number, options: Pick<GraphOptions, "steps" | "incoming" | "outgoing">): Int32Array {
  if (!view.shown[node]) return NONE;
  const seen = new Uint8Array(graph.count);
  seen[node] = 1;
  const all = [node];
  let frontier = [node];
  // Similar notes are not directed, so they always count.
  const kinds: Kind[] = ["similar"];
  if (options.outgoing) kinds.push("out");
  if (options.incoming) kinds.push("in");
  for (let step = 0; step < options.steps && frontier.length > 0; step++) {
    const next: number[] = [];
    for (const dot of frontier) {
      for (const kind of kinds) {
        for (const other of neighbours(graph, view, dot, kind)) {
          if (seen[other]) continue;
          seen[other] = 1;
          next.push(other);
          all.push(other);
        }
      }
    }
    frontier = next;
  }
  return Int32Array.from(all);
}

export function colourOf(graph: Graph, node: number, mode: Colouring): number | undefined {
  return graph.entries[mode][graph.entryOf[mode][node]!]!.colour;
}

// The groups, folders or parts on screen, with the number of dots in each. Entries without dots are left out.
export function legendOf(graph: Graph, view: View, mode: Colouring): LegendItem[] {
  const counts = new Array<number>(graph.entries[mode].length).fill(0);
  for (const node of view.dots) counts[graph.entryOf[mode][node]!]!++;
  return graph.entries[mode].flatMap((entry, e) => (counts[e]! > 0 ? [{ ...entry, entry: e, count: counts[e]! }] : []));
}

export function nodeOf(graph: Graph, path: string): number | undefined {
  return graph.byPath.get(path);
}

function folderOf(path: string): string {
  const slash = path.indexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function table(count: number, from: number[], to: number[], via: number[]): Table {
  const start = new Int32Array(count + 1);
  for (const f of from) start[f + 1]!++;
  for (let i = 0; i < count; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(0, count);
  const targets = new Int32Array(from.length);
  const pairs = new Int32Array(from.length);
  from.forEach((f, e) => {
    const at = fill[f]!++;
    targets[at] = to[e]!;
    pairs[at] = via[e]!;
  });
  return { start, to: targets, via: pairs };
}

// Calls visit once for every two notes that lie closer to each other than about one and a half times the average
// distance. A grid keeps this quick.
function nextTo(x: Float64Array, y: Float64Array, count: number, visit: (i: number, j: number) => void): void {
  if (count < 2) return;
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, x[i]!);
    maxX = Math.max(maxX, x[i]!);
    minY = Math.min(minY, y[i]!);
    maxY = Math.max(maxY, y[i]!);
  }
  const [w, h] = [maxX - minX, maxY - minY];
  const side = Math.max(Math.sqrt((w * h) / count), w / count, h / count, 1e-9) * 1.5;
  const cell = (i: number): number => Math.floor((x[i]! - minX) / side) * 1e7 + Math.floor((y[i]! - minY) / side);
  const buckets = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const k = cell(i);
    const bucket = buckets.get(k);
    if (bucket) bucket.push(i);
    else buckets.set(k, [i]);
  }
  for (let i = 0; i < count; i++) {
    const cx = Math.floor((x[i]! - minX) / side);
    const cy = Math.floor((y[i]! - minY) / side);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of buckets.get((cx + dx) * 1e7 + (cy + dy)) ?? []) {
          if (j <= i) continue;
          const [ddx, ddy] = [x[i]! - x[j]!, y[i]! - y[j]!];
          if (ddx * ddx + ddy * ddy < side * side) visit(i, j);
        }
      }
    }
  }
}

function median(values: number[]): number {
  const sorted = values.sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
