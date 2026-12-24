import { describe, expect, test } from "vitest";
import { foldersFrom, GRAPH_DEFAULTS, isInside, mergeSettings } from "../src/settings-data";
import { describeOwn } from "../src/view/words";

describe("settings", () => {
  test("missing or broken values fall back to the standard ones", () => {
    const standard = mergeSettings(null);
    expect(standard).toMatchObject({ count: 20, atBottom: false, agents: true, leaveOut: [], leaveOffMap: [] });
    expect(mergeSettings({ count: "many", atBottom: true, leaveOut: ["a", 5], other: 1 })).toEqual({ ...standard, atBottom: true, leaveOut: ["a"] });
    expect(mergeSettings({ count: 1000 }).count).toBe(50);
    expect(mergeSettings({ count: 0 }).count).toBe(5);
  });

  test("folders are written one per line, with or without slashes", () => {
    expect(foldersFrom(" templates/ \n\n/food/recipes\nfood//recipes/\nthemes")).toEqual(["templates", "food/recipes", "themes"]);
    expect(foldersFrom("/")).toEqual([]);
  });

  test("a folder holds what lies in it, and not what only starts with its name", () => {
    expect(isInside("food/recipes/Pie.md", ["food/recipes"])).toBe(true);
    expect(isInside("food/recipes old/Pie.md", ["food/recipes"])).toBe(false);
    expect(isInside("Food.md", ["food"])).toBe(false);
    expect(isInside("a/b.md", [])).toBe(false);
  });
});

describe("what a device that only reads says about its own work", () => {
  test("nothing when there is nothing to say", () => {
    expect(describeOwn(0, 0, "")).toBe("");
    expect(describeOwn(0, 0, "time")).toBe("");
    expect(describeOwn(3, 2, "off")).toBe("");
  });

  test("how many notes are newer, how many wait, and why", () => {
    expect(describeOwn(1, 0, "")).toBe("1 note is newer here than in the index of your computer.");
    expect(describeOwn(2, 1, "")).toBe("2 notes are newer here than in the index of your computer. 1 note is still to be looked at.");
    expect(describeOwn(0, 12, "memory")).toMatch(/^12 notes are still to be looked at\. Obsidian ended while it worked/);
  });
});

describe("graph options", () => {
  test("missing graph options take the standard ones", () => {
    expect(mergeSettings(null).graph).toEqual(GRAPH_DEFAULTS);
    expect(mergeSettings({ graph: "many" }).graph).toEqual(GRAPH_DEFAULTS);
    expect(GRAPH_DEFAULTS).toMatchObject({ filter: "", alone: true, hubs: false, colours: "topic", least: 75, steps: 1 });
  });

  test("values from outside are kept only when they are in range", () => {
    const graph = mergeSettings({
      graph: { filter: "tag:x", hubs: true, least: 10, colours: "folder", titles: 9.4, dots: 0, lines: 2.5, steps: 7, incoming: "no", outgoing: false },
    }).graph;
    expect(graph).toEqual({ ...GRAPH_DEFAULTS, filter: "tag:x", hubs: true, least: 50, colours: "folder", titles: 3, dots: 0.3, lines: 2.5, steps: 3, outgoing: false });
    expect(mergeSettings({ graph: { least: 99, titles: -5, steps: 0, colours: "rainbow", filter: 4, dots: Number.NaN } }).graph).toEqual({
      ...GRAPH_DEFAULTS,
      least: 95,
      titles: -3,
      steps: 1,
    });
  });
});
