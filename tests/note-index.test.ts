import { beforeEach, describe, expect, test } from "vitest";
import { NoteIndex } from "../src/index/note-index";
import { axis, entry, toBytes } from "./fixtures";

let index: NoteIndex;
beforeEach(() => {
  index = new NoteIndex();
  index.set(entry("bread/Sourdough.md", [axis({ 0: 1, 9: 0.2 })], { text: "starter flour oven" }));
  index.set(entry("bread/Rye.md", [axis({ 0: 1, 8: 0.3 })], { text: "rye flour" }));
  index.set(entry("bread/Oven.md", [axis({ 0: 0.7, 7: 1 }), axis({ 5: 1 })], { text: "oven temperature" }));
  index.set(entry("run/Marathon.md", [axis({ 1: 1, 9: 0.2 })], { text: "long run zxcvb" }));
  index.set(entry("run/Shoes.md", [axis({ 1: 1, 8: 0.3 })], { text: "shoes" }));
  index.set(entry("run/run.md", [axis({ 1: 1 })], { generated: true }));
  index.set(entry("Empty.md", []));
});

const paths = (hits: { path: string }[]) => hits.map((h) => h.path);

describe("related notes", () => {
  test("nearest first, without the note itself and without notes that have nothing in common with it", () => {
    const hits = index.related("bread/Sourdough.md", 10);
    expect(paths(hits)).toEqual(["bread/Rye.md", "bread/Oven.md"]);
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    expect(hits[0]!.score).toBeLessThanOrEqual(1);
  });

  test("link lists and notes without content are not listed", () => {
    const hits = index.related("run/Shoes.md", 10);
    expect(paths(hits)).toContain("run/Marathon.md");
    expect(paths(hits)).not.toContain("run/run.md");
    expect(paths(hits)).not.toContain("Empty.md");
  });

  test("the order in which notes came in makes no difference", () => {
    const other = new NoteIndex();
    for (const e of [...index.all()].reverse()) other.set(e);
    expect(other.related("bread/Sourdough.md", 10)).toEqual(index.related("bread/Sourdough.md", 10));
  });

  test("the limit holds, and an unknown note has no related notes", () => {
    expect(index.related("run/Shoes.md", 1)).toHaveLength(1);
    expect(index.related("nowhere.md", 5)).toEqual([]);
  });

  test("a hit names the section that fits best", () => {
    const hit = index.related("bread/Sourdough.md", 10).find((h) => h.path === "bread/Oven.md")!;
    expect(hit.line).toBe(0);
  });

  test("short sections count less", () => {
    index.set(entry("Mixed.md", [axis({ 0: 1 }), axis({ 1: 1 })], { weights: [300, 30] }));
    expect(paths(index.related("Mixed.md", 1))[0]).toMatch(/^bread/);
  });

  test("folder names pull notes together", () => {
    const plain = new NoteIndex();
    const odd = axis({ 20: 1 });
    for (const [path, v] of [["plants/One.md", odd], ["plants/Two.md", axis({ 21: 1 })], ["music/Three.md", axis({ 22: 1 })], ["music/Four.md", axis({ 23: 1 })]] as const) {
      plain.set(entry(path, [v]));
    }
    plain.folders.set("plants", toBytes(axis({ 30: 1 })));
    plain.folders.set("music", toBytes(axis({ 31: 1 })));
    plain.changed();
    expect(paths(plain.related("plants/One.md", 1))).toEqual(["plants/Two.md"]);
  });

  test("a note that is not in the index can ask with its own entry", () => {
    const fresh = entry("run/New.md", [axis({ 1: 1 })]);
    expect(paths(index.relatedTo(fresh, 2)).sort()).toEqual(["run/Marathon.md", "run/Shoes.md"]);
  });
});

describe("changes", () => {
  test("removed and renamed notes", () => {
    index.delete("bread/Rye.md");
    index.rename("bread/Oven.md", "kitchen/Oven.md");
    expect(paths(index.related("bread/Sourdough.md", 1))).toEqual(["kitchen/Oven.md"]);
    expect(index.get("bread/Oven.md")).toBeUndefined();
  });
});

describe("search", () => {
  test("by meaning, best section per note", () => {
    const hits = index.search(axis({ 5: 1 }), "warmth", 3);
    expect(hits[0]).toMatchObject({ path: "bread/Oven.md", line: 10 });
  });

  test("an exact word lifts a note", () => {
    expect(paths(index.search(axis({ 40: 1 }), "zxcvb", 1))).toEqual(["run/Marathon.md"]);
  });

  test("a filter decides which notes may appear", () => {
    const hits = index.search(axis({ 0: 1 }), "flour", 10, (path) => path.startsWith("run/"));
    expect(paths(hits).every((p) => p.startsWith("run/"))).toBe(true);
    expect(hits.length).toBeGreaterThan(0);
  });

  test("an empty index finds nothing", () => {
    expect(new NoteIndex().search(axis({ 0: 1 }), "x", 5)).toEqual([]);
  });
});
