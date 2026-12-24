import { describe, expect, test } from "vitest";
import { buildGraph, colourOf, legendOf, neighbours, nodeOf, surroundings, viewOf, type Graph, type GraphData, type View } from "../src/view/graph-model";
import type { GraphEdges } from "../src/index/edges";
import type { CurrentMap, MapNote } from "../src/map/map-maker";
import type { StoredGroup } from "../src/map/types";
import { GRAPH_DEFAULTS, type GraphOptions } from "../src/settings-data";

// Made-up notes: a small map with two topics, one note without links, two folder notes that are not on the map.
const groups: StoredGroup[] = [
  { name: "Food", parent: -1, colour: 5, x: 1, y: 0, size: 4 }, // 0
  { name: "Sport", parent: -1, colour: 2, x: 100, y: 100, size: 2 }, // 1
  { name: "Bread", parent: 0, colour: 0, x: 1, y: 0, size: 2 }, // 2
  { name: "Cake", parent: 0, colour: 0, x: 2, y: 0, size: 2 }, // 3
  { name: "Running", parent: 1, colour: 0, x: 100, y: 100, size: 2 }, // 4
];
const at = (path: string, x: number, y: number, group: number, subgroup: number): MapNote => ({ path, x, y, group, subgroup });
const map: CurrentMap = {
  groups,
  notes: [
    at("food/A.md", 0, 0, 0, 2),
    at("food/B.md", 1, 0, 0, 2),
    at("food/C.md", 2, 0, 0, 3),
    at("food/Z.md", 3, 0, 0, 3),
    at("sport/D.md", 100, 100, 1, 4),
    at("sport/E.md", 101, 100, 1, 4),
  ],
};
const edges: GraphEdges = {
  links: [
    { from: "food/A.md", to: "food/B.md", count: 1 },
    { from: "food/C.md", to: "food/A.md", count: 2 },
    { from: "food/A.md", to: "sport/D.md", count: 1 },
    { from: "sport/D.md", to: "sport/E.md", count: 1 },
    { from: "food/A.md", to: "folder/Hub.md", count: 1 },
    { from: "food/B.md", to: "folder/Hub.md", count: 1 },
    { from: "food/C.md", to: "folder/Hub.md", count: 1 },
    { from: "sport/E.md", to: "theme/Lonely.md", count: 1 },
  ],
  similar: [
    { a: "food/A.md", b: "food/C.md", score: 0.8 },
    { a: "food/B.md", b: "sport/D.md", score: 0.6 },
    { a: "sport/D.md", b: "sport/E.md", score: 0.9 },
  ],
};
const titleOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1, -3);
const data: GraphData = { map, edges, fact: (path) => ({ title: titleOf(path), tags: path === "food/A.md" ? ["bake"] : [] }) };
const options = (change: Partial<GraphOptions> = {}): GraphOptions => ({ ...GRAPH_DEFAULTS, ...change });

const graph = buildGraph(data);
const id = (path: string): number => nodeOf(graph, path)!;
const names = (ids: ArrayLike<number>): string[] => Array.from(ids, (i) => graph.path[i]!).sort();

// The lines of a view as "a-b" with the path names, sorted.
function linesOf(view: ReturnType<typeof viewOf>): string[] {
  return Array.from(view.lineA, (a, i) => `${graph.path[a]}-${graph.path[view.lineB[i]!]}`).sort();
}

describe("the graph of topics", () => {
  test("the standard view shows every note and each pair of linked notes once", () => {
    const view = viewOf(graph, options());
    expect(view.dots.length).toBe(6);
    expect(linesOf(view)).toEqual(["food/A.md-food/B.md", "food/A.md-food/C.md", "food/A.md-sport/D.md", "sport/D.md-sport/E.md"]);
    // Similar notes that are linked get no line of their own.
    expect(Array.from(view.lineFlags).filter((f) => f & 4)).toEqual([]);
  });

  test("link lines say which way the link goes", () => {
    const view = viewOf(graph, options());
    const flags = new Map(Array.from(view.lineA, (a, i) => [`${graph.path[a]}-${graph.path[view.lineB[i]!]}`, view.lineFlags[i]]));
    expect(flags.get("food/A.md-food/B.md")).toBe(1); // A links to B
    expect(flags.get("food/A.md-food/C.md")).toBe(2); // C links to A: the second note links to the first
  });

  test("similar notes at or above the setting get a line, unless they are linked", () => {
    const low = viewOf(graph, options({ least: 50 }));
    expect(linesOf(low)).toContain("food/B.md-sport/D.md");
    expect(linesOf(low)).toHaveLength(5);
    expect(linesOf(viewOf(graph, options({ similar: false })))).toHaveLength(4);
    // Without links, the similar pair that was hidden behind a link shows.
    const noLinks = viewOf(graph, options({ links: false }));
    expect(linesOf(noLinks)).toEqual(["food/A.md-food/C.md", "sport/D.md-sport/E.md"]);
  });

  test("folder and theme notes are dots in the middle of their linked notes, from two linked notes on", () => {
    const view = viewOf(graph, options({ hubs: true }));
    expect(view.shown[id("folder/Hub.md")]).toBe(1);
    expect(view.x[id("folder/Hub.md")]).toBe(1); // median of 0, 1, 2
    expect(view.y[id("folder/Hub.md")]).toBe(0);
    expect(view.shown[id("theme/Lonely.md")]).toBe(0); // one linked note is not enough
    expect(linesOf(view)).toHaveLength(7);
    expect(viewOf(graph, options()).shown[id("folder/Hub.md")]).toBe(0);
  });

  test("without alone, a dot without a visible line is left out", () => {
    expect(viewOf(graph, options()).dots.length).toBe(6);
    const view = viewOf(graph, options({ alone: false }));
    expect(names(view.dots)).toEqual(["food/A.md", "food/B.md", "food/C.md", "sport/D.md", "sport/E.md"]);
  });

  test("the filter leaves out notes and the lines to them", () => {
    const view = viewOf(graph, options({ filter: "path:food" }));
    expect(linesOf(view)).toEqual(["food/A.md-food/B.md", "food/A.md-food/C.md"]);
    expect(names(view.dots)).toEqual(["food/A.md", "food/B.md", "food/C.md", "food/Z.md"]);
    expect(names(viewOf(graph, options({ filter: "path:food", alone: false })).dots)).toEqual(["food/A.md", "food/B.md", "food/C.md"]);
    expect(viewOf(graph, options({ filter: "tag:bake" })).dots.length).toBe(1);
  });

  test("neighbours by kind: out, in and similar, only what is visible", () => {
    const view = viewOf(graph, options());
    expect(names(neighbours(graph, view, id("food/A.md"), "out"))).toEqual(["food/B.md", "sport/D.md"]);
    expect(names(neighbours(graph, view, id("food/A.md"), "in"))).toEqual(["food/C.md"]);
    // A and C are linked, so their similarity is not a line.
    expect(names(neighbours(graph, view, id("food/A.md"), "similar"))).toEqual([]);
    expect(names(neighbours(graph, viewOf(graph, options({ links: false })), id("food/A.md"), "similar"))).toEqual(["food/C.md"]);
    expect(names(neighbours(graph, viewOf(graph, options({ hubs: true })), id("food/A.md"), "out"))).toEqual(["folder/Hub.md", "food/B.md", "sport/D.md"]);
    expect(neighbours(graph, view, id("food/Z.md"), "out")).toHaveLength(0);
  });

  test("surroundings: the dots within steps over the visible lines, following the switches", () => {
    const view = viewOf(graph, options());
    const both = { steps: 1, incoming: true, outgoing: true };
    expect(names(surroundings(graph, view, id("food/A.md"), both))).toEqual(["food/A.md", "food/B.md", "food/C.md", "sport/D.md"]);
    expect(names(surroundings(graph, view, id("food/A.md"), { steps: 1, incoming: false, outgoing: true }))).toEqual(["food/A.md", "food/B.md", "sport/D.md"]);
    expect(names(surroundings(graph, view, id("food/A.md"), { steps: 1, incoming: true, outgoing: false }))).toEqual(["food/A.md", "food/C.md"]);
    expect(names(surroundings(graph, view, id("food/A.md"), { steps: 2, incoming: true, outgoing: true }))).toContain("sport/E.md");
    expect(names(surroundings(graph, view, id("food/A.md"), { steps: 1, incoming: true, outgoing: true }))).not.toContain("sport/E.md");
    expect(names(surroundings(graph, view, id("sport/E.md"), { steps: 1, incoming: true, outgoing: true }))).toEqual(["sport/D.md", "sport/E.md"]);
    // With the links switched off, only similar notes lead on.
    expect(names(surroundings(graph, viewOf(graph, options({ links: false })), id("food/A.md"), both))).toEqual(["food/A.md", "food/C.md"]);
    // A dot that is not shown has no surroundings; a dot with no line stands alone.
    expect(surroundings(graph, viewOf(graph, options({ alone: false })), id("food/Z.md"), both)).toHaveLength(0);
    expect(names(surroundings(graph, view, id("food/Z.md"), both))).toEqual(["food/Z.md"]);
  });

  test("colours: by topic, by part of a topic, and by the eight largest folders", () => {
    const view = viewOf(graph, options({ hubs: true }));
    expect(colourOf(graph, id("food/A.md"), "topic")).toBe(5);
    expect(colourOf(graph, id("sport/D.md"), "topic")).toBe(2);
    expect(colourOf(graph, id("folder/Hub.md"), "topic")).toBeUndefined();
    // The parts of Food: Bread first, so it has the first colour; Cake lies next to Bread and gets another.
    expect(colourOf(graph, id("food/A.md"), "part")).toBe(0);
    expect(colourOf(graph, id("food/C.md"), "part")).not.toBe(colourOf(graph, id("food/A.md"), "part"));
    expect(colourOf(graph, id("food/Z.md"), "part")).toBe(colourOf(graph, id("food/C.md"), "part"));
    expect(colourOf(graph, id("folder/Hub.md"), "part")).toBeUndefined();
    expect(colourOf(graph, id("food/A.md"), "folder")).toBe(0); // four notes in food
    expect(colourOf(graph, id("sport/D.md"), "folder")).toBe(1);
    expect(colourOf(graph, id("folder/Hub.md"), "folder")).toBeUndefined();
    expect(view.shown[id("food/A.md")]).toBe(1);
  });

  test("the legend lists what is on screen, with the count of dots", () => {
    const view = viewOf(graph, options({ hubs: true }));
    expect(legendOf(graph, view, "topic")).toEqual([
      { name: "Food", colour: 5, entry: 0, count: 4 },
      { name: "Sport", colour: 2, entry: 1, count: 2 },
      { name: "Not on the map", colour: undefined, entry: 2, count: 1 },
    ]);
    expect(legendOf(graph, viewOf(graph, options({ filter: "path:sport" })), "topic")).toEqual([{ name: "Sport", colour: 2, entry: 1, count: 2 }]);
    expect(legendOf(graph, view, "folder")).toEqual([
      { name: "food", colour: 0, entry: 0, count: 4 },
      { name: "sport", colour: 1, entry: 1, count: 2 },
      { name: "Other", colour: undefined, entry: 2, count: 1 },
    ]);
  });

  test("a dot is one to two times as large, growing with its links", () => {
    const size = (path: string): number => graph.size[id(path)]!;
    expect(size("food/Z.md")).toBe(1); // no links
    expect(size("food/A.md")).toBeCloseTo(1 + 4 / 24); // four linked notes
    expect(size("food/B.md")).toBeGreaterThan(1);
    expect(size("food/B.md")).toBeLessThan(size("food/A.md"));
    for (const value of graph.size) expect(value >= 1 && value < 2).toBe(true);
  });
});

describe("the graph of topics, large", () => {
  // 3,400 notes in 40 topics with three parts each, 24,000 links and 20,000 similar pairs, made with a fixed random sequence.
  function bigWorld(): GraphData {
    // mulberry32: a fixed sequence of numbers from 0 to 1.
    let seed = 7;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const notes: MapNote[] = [];
    for (let i = 0; i < 3400; i++) notes.push(at(`topic ${i % 40}/Note ${i}.md`, random() * 10000, random() * 10000, i % 40, 40 + (i % 120)));
    const bigGroups: StoredGroup[] = [
      ...Array.from({ length: 40 }, (_, t) => ({ name: `Topic ${t}`, parent: -1, colour: t % 8, x: 0, y: 0, size: 85 })),
      ...Array.from({ length: 120 }, (_, k) => ({ name: `Part ${k}`, parent: k % 40, colour: 0, x: 0, y: 0, size: 28 })),
    ];
    const pick = (): string => notes[Math.floor(random() * notes.length)]!.path;
    const links = Array.from({ length: 24000 }, () => ({ from: pick(), to: random() < 0.02 ? `folder ${Math.floor(random() * 150)}.md` : pick(), count: 1 }));
    const similar = Array.from({ length: 20000 }, () => ({ a: pick(), b: pick(), score: random() }));
    return { map: { groups: bigGroups, notes }, edges: { links, similar }, fact: (path) => ({ title: titleOf(path), tags: [] }) };
  }

  test("builds in well under a second, and the neighbours are answered far faster than a frame", () => {
    const world = bigWorld();
    let start = performance.now();
    const big = buildGraph(world);
    const built = performance.now() - start;
    start = performance.now();
    const view = viewOf(big, options({ hubs: true }));
    const viewed = performance.now() - start;
    let found = 0;
    start = performance.now();
    for (let i = 0; i < 10000; i++) found += neighbours(big, view, i % 3400, i % 3 === 0 ? "out" : i % 3 === 1 ? "in" : "similar").length;
    const perCall = (performance.now() - start) / 10000;
    start = performance.now();
    for (let i = 0; i < 200; i++) surroundings(big, view, i, { steps: 3, incoming: true, outgoing: true });
    const perSurrounding = (performance.now() - start) / 200;
    console.log(`graph of topics: build ${built.toFixed(1)} ms, view ${viewed.toFixed(1)} ms, neighbours ${(perCall * 1000).toFixed(2)} us, surroundings 3 steps ${perSurrounding.toFixed(2)} ms, ${view.dots.length} dots, ${view.lineA.length} lines, ${found > 0 ? "found neighbours" : "none"}`);
    expect(built).toBeLessThan(500);
    expect(perCall).toBeLessThan(0.1);
    expect(view.lineA.length).toBeGreaterThan(1000);
    expect(big.pairA.length).toBeGreaterThan(20000);
  });
});

describe("empty notes", () => {
  // food/Z.md has no text of its own: it is on the map by its title only, so it is no note of the map. It is a hollow
  // dot when two or more map notes link with it, and only with the option on.
  const withLinks = (targets: [string, string][]): Graph => {
    const links = [...edges.links, ...targets.map(([from, to]) => ({ from, to, count: 1 }))];
    return buildGraph({ ...data, edges: { ...edges, links }, empty: (path) => path === "food/Z.md" });
  };
  const shownNames = (g: Graph, view: View): string[] => Array.from(view.dots, (i) => g.path[i]!).sort();

  test("an empty note is not a note of the map, the others are", () => {
    const g = withLinks([["food/A.md", "food/Z.md"], ["sport/D.md", "food/Z.md"]]);
    expect(g.onMap[nodeOf(g, "food/Z.md")!]).toBe(0);
    expect(g.onMap[nodeOf(g, "food/A.md")!]).toBe(1);
  });

  test("with the option off it is no dot and no line", () => {
    const g = withLinks([["food/A.md", "food/Z.md"], ["sport/D.md", "food/Z.md"]]);
    const view = viewOf(g, options({ hubs: false }));
    expect(shownNames(g, view)).not.toContain("food/Z.md");
    expect(Array.from(view.lineB).map((b) => g.path[b])).not.toContain("food/Z.md");
  });

  test("with the option on, two linked map notes make it a hollow dot", () => {
    const g = withLinks([["food/A.md", "food/Z.md"], ["sport/D.md", "food/Z.md"]]);
    expect(shownNames(g, viewOf(g, options({ hubs: true })))).toContain("food/Z.md");
  });

  test("with the option on, one linked map note is not enough", () => {
    const g = withLinks([["food/A.md", "food/Z.md"]]);
    expect(shownNames(g, viewOf(g, options({ hubs: true })))).not.toContain("food/Z.md");
  });
});
