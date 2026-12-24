import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Core } from "../src/core";
import { decodeEdges, SIMILAR_PER_NOTE, type GraphEdges } from "../src/index/edges";
import { buildMap } from "../src/map/build";
import { neighbours } from "../src/map/neighbours";
import type { MapInput } from "../src/map/build";
import { finderFor } from "../src/mcp/finder";
import { FakeDevice, FakeDisk, FakeModel, FakeVault } from "./fake-vault";

let vault: FakeVault;
let disk: FakeDisk;
let model: FakeModel;
let maps: number; // how many were made
let nears: number; // how many all-pairs passes for similar notes were run
let links: { from: string; to: string; count: number }[]; // what Obsidian resolved
let ready: Promise<void>; // when Obsidian has all links
let version: number | undefined; // of the links, undefined until Obsidian has them
const cores: Core[] = [];

function core(options: { keepsIndex?: boolean; leaveOut?: string } = {}): Core {
  const engine = {
    embed: (texts: string[]) => model.embed(texts),
    question: (text: string) => model.question(text),
    map: async (input: MapInput) => {
      maps++;
      for (let i = 0; i < 1000; i++) await Promise.resolve(); // it takes a while
      return buildMap(input);
    },
    near: async (vectors: Float32Array, count: number) => {
      nears++;
      return neighbours(vectors, count, SIMILAR_PER_NOTE);
    },
  };
  // Left out of the index: not in the vault as far as the index is concerned, but still a Markdown file.
  const left = (path: string): boolean => options.leaveOut !== undefined && path.startsWith(options.leaveOut);
  const made = new Core({
    files: disk,
    folder: "x",
    vault: {
      paths: () => vault.paths().filter((path) => !left(path)),
      has: (path) => !left(path) && vault.has(path),
      read: (path) => vault.read(path),
      changedAt: (path) => vault.changedAt(path),
    },
    record: new FakeDevice(),
    guard: { on: () => true, visible: () => true, recall: () => null, remember: () => undefined },
    engine,
    keepsIndex: () => options.keepsIndex ?? true,
    onMap: (path) => !path.startsWith("recipes/"),
    linksFrom: (path) => (path === "food/food.md" ? ["food/Bread.md"] : []),
    allLinks: () => links,
    linksVersion: () => version,
    markdownPaths: () => vault.paths(),
    linksReady: () => ready,
    pause: () => Promise.resolve(),
  });
  cores.push(made);
  return made;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vault = new FakeVault();
  disk = new FakeDisk();
  model = new FakeModel();
  maps = 0;
  nears = 0;
  links = [];
  ready = Promise.resolve();
  version = undefined;
  vault.notes.set("food/Bread.md", "# Dough\nflour and water\n\n# Oven\n" + "hot stone and steam ".repeat(20));
  vault.notes.set("food/Rye.md", "rye flour and water");
  vault.notes.set("sport/Run.md", "a long run with new shoes");
  vault.notes.set("recipes/Pie.md", "flour and butter");
});
afterEach(() => {
  cores.splice(0).forEach((c) => c.close());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("on the computer that keeps the index", () => {
  test("update computes all notes, makes the map and says what it is doing", async () => {
    const c = core();
    const seen = new Set<string>();
    c.progress.on(() => seen.add(c.status.work));
    const changed = vi.fn();
    c.changed.on(changed);
    await c.update();
    expect(c.index.size).toBe(4);
    expect([...seen]).toEqual(expect.arrayContaining(["reading", "computing", "map", "none"]));
    expect(c.status).toMatchObject({ work: "none", problem: "" });
    expect(changed).toHaveBeenCalled();
    expect(c.map()!.notes.map((n) => n.path).sort()).toEqual(["food/Bread.md", "food/Rye.md", "sport/Run.md"]);
    expect(c.colourOf("food/Bread.md")).toBeTypeOf("number");
    expect(c.colourOf("recipes/Pie.md")).toBeUndefined();
  });

  test("work that comes together is done one after the other, so the map is made once", async () => {
    const c = core();
    const busy: string[] = [];
    c.progress.on(() => busy.push(c.status.work));
    await Promise.all([c.update(), c.update(), c.update()]);
    expect(maps).toBe(1);
    expect(busy.indexOf("none")).toBeGreaterThan(busy.indexOf("map"));
  });

  test("an edited note is taken up once it has been left alone for half a minute", async () => {
    const c = core();
    await c.update();
    model.texts = [];
    vault.notes.set("sport/Run.md", "rye flour");
    c.noteEdited("sport/Run.md");
    await vi.advanceTimersByTimeAsync(20_000);
    c.noteEdited("sport/Run.md");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(model.texts).toEqual([]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(model.texts).toEqual(["Run. rye flour"]);
    expect(c.index.related("sport/Run.md", 1)[0]!.path).toBe("food/Rye.md");
  });

  test("a renamed note keeps its vectors, a deleted one goes", async () => {
    const c = core();
    await c.update();
    model.texts = [];
    vault.notes.set("sport/Race.md", vault.notes.get("sport/Run.md")!);
    vault.notes.delete("sport/Run.md");
    vault.notes.delete("recipes/Pie.md");
    c.noteEdited("sport/Run.md");
    c.noteRenamed("sport/Run.md", "sport/Race.md");
    c.noteEdited("recipes/Pie.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(c.index.get("sport/Race.md")).toBeDefined();
    expect(c.index.get("sport/Run.md")).toBeUndefined();
    expect(c.index.get("recipes/Pie.md")).toBeUndefined();
    expect(model.texts).toEqual(["Race. a long run with new shoes"]);
  });

  test("a new name counts at once, and the files follow", async () => {
    const c = core();
    await c.update();
    const place = c.map()!.notes.find((n) => n.path === "sport/Run.md")!;
    vault.notes.set("sport/Race.md", vault.notes.get("sport/Run.md")!);
    vault.notes.delete("sport/Run.md");
    const changed = vi.fn();
    c.changed.on(changed);
    c.noteRenamed("sport/Run.md", "sport/Race.md");
    expect((await c.search("long run shoes", 1))[0]!.path).toBe("sport/Race.md");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changed).toHaveBeenCalledTimes(1); // the views are told without the wait for the text
    expect(c.map()!.notes).toContainEqual({ ...place, path: "sport/Race.md" }); // its dot does not move
    await vi.advanceTimersByTimeAsync(40_000);
    expect(maps).toBe(1);
    const reader = core({ keepsIndex: false });
    await reader.load();
    expect(reader.index.get("sport/Race.md")).toBeDefined();
    expect(reader.index.get("sport/Run.md")).toBeUndefined();
    expect(reader.map()!.notes).toContainEqual({ ...place, path: "sport/Race.md" });
    // Written once: the next task has nothing to say about the map.
    disk.writes = [];
    c.noteEdited("sport/Race.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(disk.writes).toEqual([]);
  });

  test("a deleted note leaves the views at once, and many deletes tell them once", async () => {
    const c = core();
    await c.update();
    const changed = vi.fn();
    c.changed.on(changed);
    for (const path of ["sport/Run.md", "food/Rye.md"]) {
      vault.notes.delete(path);
      c.noteEdited(path);
    }
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(c.map()!.notes.map((n) => n.path)).toEqual(["food/Bread.md"]);
  });

  test("a failure is reported, and the next attempt works", async () => {
    const c = core();
    model.error = "the model file is missing";
    await c.update();
    expect(c.status).toMatchObject({ work: "none", problem: "the model file is missing" });
    model.error = undefined;
    await c.update();
    expect(c.status.problem).toBe("");
    expect(c.index.size).toBe(4);
  });

  test("after a failure everything is checked again some minutes later", async () => {
    const c = core();
    await c.update();
    vault.notes.set("sport/Run.md", "rye flour");
    vault.notes.delete("recipes/Pie.md");
    c.noteEdited("sport/Run.md");
    c.noteEdited("recipes/Pie.md");
    model.error = "the worker stopped";
    await vi.advanceTimersByTimeAsync(40_000);
    expect(c.status.problem).toBe("the worker stopped");
    model.error = undefined;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(c.status.problem).toBe("");
    expect(c.index.get("recipes/Pie.md")).toBeUndefined();
    expect(c.index.related("sport/Run.md", 1)[0]!.path).toBe("food/Rye.md");
  });

  test("a disk that fails once does not end everything", async () => {
    await core().update();
    const c = core();
    const stat = disk.stat.bind(disk);
    disk.stat = () => Promise.reject(new Error("busy"));
    await expect(c.search("rye", 5)).rejects.toThrow("busy");
    await c.update();
    expect(c.status.problem).toBe("busy");
    disk.stat = stat;
    expect(await c.search("rye", 5)).not.toEqual([]);
  });

  test("after closing nobody is told anything", async () => {
    const c = core();
    let closed = false;
    const late: string[] = [];
    c.changed.on(() => closed && late.push("changed"));
    c.progress.on(() => {
      if (closed) late.push(c.status.work);
      else if (c.status.work === "computing") {
        closed = true;
        c.close();
      }
    });
    await c.update();
    expect(closed).toBe(true);
    expect(late).toEqual([]);
  });

  test("nothing happens after closing", async () => {
    const c = core();
    await c.update();
    model.texts = [];
    vault.notes.set("food/Rye.md", "something else");
    c.noteEdited("food/Rye.md");
    c.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(model.texts).toEqual([]);
  });
});

describe("the table of links and similar notes", () => {
  const writes = () => disk.writes.filter((w) => w.endsWith("edges.bin")).length;

  test("the computer writes it, and a device that only reads gets the links and the similar notes", async () => {
    links = [
      { from: "food/Bread.md", to: "food/Rye.md", count: 2 },
      { from: "food/Bread.md", to: "recipes/Pie.md", count: 1 },
      { from: "food/Bread.md", to: "food/Bread.md", count: 5 },
    ];
    const keeper = core();
    await keeper.update();
    expect(writes()).toBe(1);
    const reader = core({ keepsIndex: false });
    await reader.load();
    const edges = reader.edges();
    expect(edges.links).toEqual([{ from: "food/Bread.md", to: "food/Rye.md", count: 2 }]);
    const pair = edges.similar.find((s) => [s.a, s.b].sort().join() === "food/Bread.md,food/Rye.md")!;
    expect(pair.score).toBeCloseTo(keeper.index.likeness("food/Bread.md", "food/Rye.md"), 2);
    expect(pair.score).toBeGreaterThan(0);
  });

  test("a device that only reads never writes it", async () => {
    await core().update();
    const before = writes();
    await core({ keepsIndex: false }).update();
    expect(writes()).toBe(before);
  });

  test("the second update without changes writes nothing, and an edit that changes no link writes nothing", async () => {
    const c = core();
    await c.update();
    const first = writes();
    await c.update();
    expect(writes()).toBe(first);
    vault.notes.set("sport/Run.md", "rye flour and a long run");
    c.noteEdited("sport/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(writes()).toBe(first);
  });

  test("a renamed note keeps its links", async () => {
    links = [{ from: "food/Bread.md", to: "food/Rye.md", count: 2 }];
    const c = core();
    await c.update();
    vault.notes.set("food/Rye bread.md", vault.notes.get("food/Rye.md")!);
    vault.notes.delete("food/Rye.md");
    links = [{ from: "food/Bread.md", to: "food/Rye bread.md", count: 2 }];
    c.noteRenamed("food/Rye.md", "food/Rye bread.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(c.edges().links).toEqual([{ from: "food/Bread.md", to: "food/Rye bread.md", count: 2 }]);
  });

  test("nothing is written before Obsidian has all links", async () => {
    links = [{ from: "food/Bread.md", to: "food/Rye.md", count: 2 }];
    let done!: () => void;
    ready = new Promise<void>((resolve) => (done = resolve));
    const c = core();
    const update = c.update();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(writes()).toBe(0);
    expect(disk.files.has("x/edges.bin")).toBe(false);
    done();
    await update;
    expect(writes()).toBe(1);
  });

  // Notes in folders left out or left off the map are no dots on the page. The table keeps their links, so that the
  // settings can change later without a write.
  test("a link to a note in a folder left out or left off the map is in the table, not on the page", async () => {
    links = [
      { from: "food/Bread.md", to: "food/Rye.md", count: 1 },
      { from: "food/Bread.md", to: "recipes/Pie.md", count: 1 },
      { from: "food/Bread.md", to: "sport/Run.md", count: 1 },
    ];
    await core({ leaveOut: "sport/" }).update();
    const reader = core({ keepsIndex: false, leaveOut: "sport/" });
    await reader.load();
    expect(reader.edges().links).toEqual([{ from: "food/Bread.md", to: "food/Rye.md", count: 1 }]);
    const inTable = decodeEdges(disk.files.get("x/edges.bin")!.data, vault.paths())!.links;
    expect(inTable.map((l) => l.to).sort()).toEqual(["food/Rye.md", "recipes/Pie.md", "sport/Run.md"]);
  });

  // The page's objects stay the same while nothing it shows changes, so that a tapped card or a chosen group stays.
  test("the map and the edges are the same objects while nothing changed, and a deleted note goes at once", async () => {
    links = [{ from: "food/Bread.md", to: "food/Rye.md", count: 1 }];
    const c = core();
    await c.update();
    const map = c.map();
    const edges = c.edges();
    c.changed.emit();
    expect(c.map()).toBe(map);
    expect(c.edges()).toBe(edges);
    vault.notes.delete("sport/Run.md");
    c.changed.emit();
    expect(c.map()).not.toBe(map);
    expect(c.map()!.notes.map((n) => n.path)).not.toContain("sport/Run.md");
  });

  test("a new map is another object, and the groups of the old one are not kept", async () => {
    const c = core();
    await c.update();
    const map = c.map();
    vault.notes.set("food/Rye.md", "a long run with new shoes");
    await c.updateMap();
    expect(c.map()).not.toBe(map);
    expect(c.map()!.groups).not.toBe(map!.groups);
  });

  test("a damaged table is refused: no links, no similar notes", async () => {
    await core().update();
    disk.put("x/edges.bin", new Uint8Array(40).fill(9).buffer);
    const reader = core({ keepsIndex: false });
    await reader.load();
    expect(reader.edges()).toEqual({ links: [], similar: [] });
  });

  // The similar notes of a table, read back from the file: the scores are the ones that were written.
  const similarOnDisk = () => decodeEdges(disk.files.get("x/edges.bin")!.data, vault.paths())!.similar;
  const scoreOf = (a: string, b: string) => similarOnDisk().find((s) => [s.a, s.b].sort().join() === [a, b].sort().join())?.score;

  test("a restart writes nothing and makes no similar pass", async () => {
    await core().update();
    const written = writes();
    const passes = nears;
    await core().update();
    expect(writes()).toBe(written);
    expect(nears).toBe(passes);
  });

  test("an edited note that changes no link writes nothing and makes no similar pass", async () => {
    const c = core();
    await c.update();
    const written = writes();
    const passes = nears;
    const before = similarOnDisk();
    vault.notes.set("sport/Run.md", "a long run with rye flour and water");
    c.noteEdited("sport/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(writes()).toBe(written);
    expect(nears).toBe(passes);
    expect(similarOnDisk()).toEqual(before);
  });

  test("a new link writes once, and the similar notes stay the ones of the map", async () => {
    const c = core();
    await c.update();
    const written = writes();
    const before = similarOnDisk();
    links = [{ from: "sport/Run.md", to: "food/Rye.md", count: 1 }];
    vault.notes.set("sport/Run.md", "a long run with new shoes and rye");
    c.noteEdited("sport/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(writes()).toBe(written + 1);
    expect(decodeEdges(disk.files.get("x/edges.bin")!.data, vault.paths())!.links).toEqual([{ from: "sport/Run.md", to: "food/Rye.md", count: 1 }]);
    expect(similarOnDisk()).toEqual(before);
  });

  test("a renamed note keeps its similar notes under its new name, with the same scores", async () => {
    const c = core();
    await c.update();
    const score = scoreOf("food/Bread.md", "food/Rye.md");
    expect(score).toBeGreaterThan(0);
    const passes = nears;
    vault.notes.set("food/Rye bread.md", vault.notes.get("food/Rye.md")!);
    vault.notes.delete("food/Rye.md");
    c.noteRenamed("food/Rye.md", "food/Rye bread.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(scoreOf("food/Bread.md", "food/Rye bread.md")).toBe(score);
    expect(similarOnDisk().some((s) => s.a === "food/Rye.md" || s.b === "food/Rye.md")).toBe(false);
    expect(nears).toBe(passes);
  });

  test("a deleted note leaves its similar pairs out", async () => {
    const c = core();
    await c.update();
    expect(scoreOf("food/Bread.md", "food/Rye.md")).toBeGreaterThan(0);
    vault.notes.delete("food/Rye.md");
    c.noteEdited("food/Rye.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(similarOnDisk().some((s) => s.a === "food/Rye.md" || s.b === "food/Rye.md")).toBe(false);
  });

  test("the pairs of a deleted note leave the table, so that another note of that name does not get them", async () => {
    vault.notes.set("food/Roll.md", "flour and water and salt");
    const c = core();
    await c.update();
    const names = vault.paths();
    vault.notes.delete("food/Rye.md");
    c.noteEdited("food/Rye.md");
    await vi.advanceTimersByTimeAsync(40_000);
    const pairs = decodeEdges(disk.files.get("x/edges.bin")!.data, names)!.similar;
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.some(({ a, b }) => a === "food/Rye.md" || b === "food/Rye.md")).toBe(false);
  });

  test("a new map computes the similar notes again, with the new scores", async () => {
    const c = core();
    await c.update();
    const passes = nears;
    vault.notes.set("food/Rye.md", "a long run with new shoes");
    await c.update();
    expect(nears).toBe(passes);
    await c.updateMap();
    expect(nears).toBe(passes + 1);
    expect(scoreOf("food/Bread.md", "food/Rye.md") ?? 0).toBeCloseTo(c.index.likeness("food/Bread.md", "food/Rye.md"), 2);
  });

  // A folder left out of the map keeps its similar pairs in the table: the page leaves them out when it reads, so
  // taking the folder back in shows them again without a new similar pass.
  test("a folder left out keeps its similar pairs in the table, and they are there again when it is taken back in", async () => {
    vault.notes.set("sport/Run.md", "flour and water for a long run"); // shares words with the food notes
    await core().update();
    const inSport = (s: { a: string; b: string }) => s.a.startsWith("sport/") || s.b.startsWith("sport/");
    const before = similarOnDisk().filter(inSport).length;
    expect(before).toBeGreaterThan(0);
    await core({ leaveOut: "sport/" }).update();
    expect(similarOnDisk().filter(inSport).length).toBe(before);
    await core().update();
    const reader = core({ keepsIndex: false });
    await reader.load();
    expect(reader.edges().similar.filter(inSport).length).toBeGreaterThan(0);
  });

  test("a table that cannot be read is made again from the notes", async () => {
    await core().update();
    disk.put("x/edges.bin", new Uint8Array(40).fill(9).buffer);
    const written = writes();
    const passes = nears;
    await core().update();
    expect(writes()).toBe(written + 1);
    expect(nears).toBe(passes + 1);
    expect(similarOnDisk().length).toBeGreaterThan(0);
  });
});

// The table is as old as the last work of the computer. The page does not wait for that.
describe("links and similar notes that are newer than the table", () => {
  const link = (from: string, to: string, count = 1): { from: string; to: string; count: number } => ({ from, to, count });
  const withRye = (edges: GraphEdges): GraphEdges["similar"] => edges.similar.filter(({ a, b }) => a === "food/Rye.md" || b === "food/Rye.md");

  test.each([true, false])("links are the ones of Obsidian once it has them all (keeps the index: %s)", async (keepsIndex) => {
    links = [link("food/Bread.md", "food/Rye.md")];
    await core().update();
    const c = core({ keepsIndex });
    await c.load();
    links = [link("food/Rye.md", "sport/Run.md", 2)];
    expect(c.edges().links).toEqual([link("food/Bread.md", "food/Rye.md")]); // still the table
    version = 1;
    expect(c.edges().links).toEqual([link("food/Rye.md", "sport/Run.md", 2)]);
  });

  test("only links between two notes of the page, and none of a note to itself", async () => {
    const c = core({ leaveOut: "sport/" });
    await c.update();
    links = [link("food/Bread.md", "food/Rye.md", 300), link("food/Bread.md", "food/Bread.md"), link("food/Bread.md", "photo.png"), link("food/Rye.md", "recipes/Pie.md"), link("sport/Run.md", "food/Rye.md")];
    version = 1;
    expect(c.edges().links).toEqual([link("food/Bread.md", "food/Rye.md", 255)]); // as many as the table can hold
  });

  test("the same object while the links stay the same, whatever Obsidian resolved again", async () => {
    links = [link("food/Bread.md", "food/Rye.md")];
    version = 1;
    const c = core();
    await c.update();
    const edges = c.edges();
    version = 2;
    links = [link("food/Bread.md", "food/Rye.md")];
    expect(c.edges()).toBe(edges);
    links = [link("food/Bread.md", "food/Rye.md", 2)];
    expect(c.edges()).toBe(edges); // Obsidian has not said that anything changed
    version = 3;
    expect(c.edges().links).toEqual(links);
    expect(c.edges().similar).toEqual(edges.similar);
  });

  test("a new note has similar notes before the map is made again", async () => {
    const c = core();
    await c.update();
    vault.notes.set("food/Roll.md", "rye flour and water and salt");
    c.noteEdited("food/Roll.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(maps).toBe(1);
    const pair = c.edges().similar.find(({ a, b }) => a === "food/Roll.md" && b === "food/Rye.md");
    expect(pair!.score).toBeGreaterThan(0.5);
    const edges = c.edges();
    c.changed.emit();
    expect(c.edges()).toBe(edges);
  });

  test("on a device that only reads: a note edited or renamed on it", async () => {
    await core().update();
    const reader = core({ keepsIndex: false });
    await reader.load();
    const before = withRye(reader.edges());
    expect(before.length).toBeGreaterThan(0);
    vault.notes.set("food/Rye.md", "a long run with new shoes and a watch");
    reader.noteEdited("food/Rye.md");
    vault.notes.set("sport/Race.md", vault.notes.get("sport/Run.md")!);
    vault.notes.delete("sport/Run.md");
    reader.noteRenamed("sport/Run.md", "sport/Race.md");
    await vi.advanceTimersByTimeAsync(40_000);
    const after = withRye(reader.edges());
    expect(after.find(({ b }) => b === "sport/Race.md")!.score).toBeGreaterThan(0.5);
    expect(new Set(after.map(({ a, b }) => `${a} ${b}`)).size).toBe(after.length); // each pair once
    expect(JSON.stringify(reader.edges())).not.toContain("sport/Run.md");
  });

  test("without a table there are no similar notes, and none are made up for all notes", async () => {
    await core().update();
    disk.files.delete("x/edges.bin");
    const reader = core({ keepsIndex: false });
    await reader.load();
    expect(reader.edges().similar).toEqual([]);
  });
});

describe("on a device that only reads", () => {
  test("it never writes, and sees what the computer wrote", async () => {
    const reader = core({ keepsIndex: false });
    await reader.update();
    expect(reader.index.size).toBe(0);
    await core().update();
    disk.writes = [];
    const changed = vi.fn();
    reader.changed.on(changed);
    await reader.refresh();
    expect(reader.index.size).toBe(4);
    expect(changed).toHaveBeenCalledTimes(1);
    await reader.refresh();
    expect(changed).toHaveBeenCalledTimes(1);
    reader.noteEdited("food/Rye.md");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(disk.writes).toEqual([]);
  });

  test("a note that was deleted or left out there is gone at once", async () => {
    await core().update();
    const reader = core({ keepsIndex: false });
    vault.notes.delete("food/Rye.md");
    const seen: string[] = [];
    await reader.related("food/Bread.md", 5, (hits) => seen.push(...hits.map((h) => h.path)));
    seen.push(...(await reader.search("rye flour", 5)).map((h) => h.path));
    seen.push(...reader.map()!.notes.map((n) => n.path));
    expect(seen).toContain("sport/Run.md");
    expect(seen).not.toContain("food/Rye.md");
  });

  test("a note that was edited there: first the stored answer, then the right one", async () => {
    await core().update();
    const reader = core({ keepsIndex: false });
    vault.notes.set("sport/Run.md", "rye flour and water");
    const answers: string[][] = [];
    await reader.related("sport/Run.md", 3, (hits) => answers.push(hits.map((h) => h.path)));
    expect(answers).toHaveLength(2);
    expect(answers[1]![0]).toBe("food/Rye.md");
    answers.length = 0;
    await reader.related("food/Rye.md", 3, (hits) => answers.push(hits.map((h) => h.path)));
    expect(answers).toHaveLength(1);
  });
});

describe("questions", () => {
  test("search by meaning, nothing for an empty field", async () => {
    const c = core();
    await c.update();
    expect((await c.search("rye flour", 2)).map((h) => h.path)[0]).toBe("food/Rye.md");
    expect(await c.search("  ", 2)).toEqual([]);
    expect((await c.search("flour", 5, (p) => p.startsWith("recipes/"))).map((h) => h.path)).toEqual(["recipes/Pie.md"]);
  });

  test("a note that is only a list gives what the notes in its list are related to", async () => {
    vault.notes.set("food/food.md", "%% folder:start %%\n- [[Bread]]\n%% folder:end %%");
    const c = core();
    await c.update();
    const answers: string[][] = [];
    await c.related("food/food.md", 3, (hits) => answers.push(hits.map((h) => h.path)));
    expect(answers).toHaveLength(1);
    expect(answers[0]![0]).toBe("food/Rye.md");
    expect((await finderFor(c).related("food/food.md", 3, () => true)).map((f) => f.path)).toEqual(answers[0]);
  });

  test("the passage of a long line is the part of it that matched", async () => {
    vault.notes.set("sport/Run.md", "a long run with new shoes ".repeat(60) + "warm dough on the bench ".repeat(60));
    const c = core();
    await c.update();
    const hit = (await c.search("dough bench", 5)).find((h) => h.path === "sport/Run.md")!;
    expect(hit.section).toBeGreaterThan(0);
    expect((await c.passage(hit))!.text).toContain("dough on the bench");
  });

  test("the passage that matched, with its heading and line", async () => {
    const c = core();
    await c.update();
    const [hit] = await c.search("steam oven stone", 1);
    expect(hit!.path).toBe("food/Bread.md");
    const passage = await c.passage(hit!);
    expect(passage!.text).toContain("hot stone and steam");
    vault.notes.delete("food/Bread.md");
    expect(await c.passage(hit!)).toBeUndefined();
  });

  test("agents get title, heading, line and text", async () => {
    const shoes = "marathon shoes, light and fast, worn in over many weeks before race day so that nothing hurts";
    vault.notes.set("sport/Plan.md", `intro ${"word ".repeat(80)}\n\n## Shoes\n${shoes}`);
    const c = core();
    await c.update();
    const finder = finderFor(c);
    const [found] = await finder.search("marathon shoes", 1, () => true);
    expect(found).toMatchObject({ path: "sport/Plan.md", title: "Plan", heading: "Shoes", line: 3, excerpt: shoes });
    const related = await finder.related("food/Rye.md", 5, (p) => p !== "food/Bread.md");
    expect(related.map((r) => r.path)).not.toContain("food/Bread.md");
    expect(related[0]!.score).toBeGreaterThan(0);
  });
});
