import { describe, expect, test, vi } from "vitest";
import type { App } from "obsidian";
import type { GraphEdges } from "../src/index/edges";
import type { CurrentMap } from "../src/map/map-maker";
import { GRAPH_DEFAULTS } from "../src/settings-data";
import { TopicsData } from "../src/view/map-data";

vi.mock("obsidian", () => ({ getAllTags: () => [] }));

const app = { vault: { getFileByPath: () => null }, metadataCache: { getFileCache: () => null } } as unknown as App;
const map = (): CurrentMap => ({
  notes: [
    { path: "a.md", x: 0, y: 0, group: 0, subgroup: 0 },
    { path: "b.md", x: 1, y: 1, group: 0, subgroup: 0 },
  ],
  groups: [{ name: "One", parent: -1, colour: 0, x: 0, y: 0, size: 2 }],
});
const edges = (): GraphEdges => ({ links: [{ from: "a.md", to: "b.md", count: 1 }], similar: [] });

describe("the page's data", () => {
  test("the same map and table make no new graph, and do not say the map was remade", () => {
    const data = new TopicsData(app);
    const m = map();
    const e = edges();
    expect(data.sync(m, e, GRAPH_DEFAULTS)).toBe(true);
    const graph = data.graph;
    expect(data.sync(m, e, GRAPH_DEFAULTS)).toBe(false);
    expect(data.graph).toBe(graph);
  });

  test("another map is a remade graph", () => {
    const data = new TopicsData(app);
    data.sync(map(), edges(), GRAPH_DEFAULTS);
    expect(data.sync(map(), edges(), GRAPH_DEFAULTS)).toBe(true);
  });

  test("a new table makes the graph again, but the map is not remade: its numbers and its groups stay", () => {
    const data = new TopicsData(app);
    const m = map();
    data.sync(m, edges(), GRAPH_DEFAULTS);
    const graph = data.graph;
    expect(data.sync(m, { links: [], similar: [] }, GRAPH_DEFAULTS)).toBe(false);
    expect(data.graph).not.toBe(graph);
    expect(data.graph!.mapCount).toBe(2);
  });
});
