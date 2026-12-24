import { beforeEach, describe, expect, test } from "vitest";
import { Indexer } from "../src/index/indexer";
import { NoteIndex } from "../src/index/note-index";
import { IndexStore } from "../src/index/store";
import { buildMap, type MapInput } from "../src/map/build";
import { MapMaker } from "../src/map/map-maker";
import { FakeDisk, FakeModel, FakeVault } from "./fake-vault";

let vault: FakeVault;
let disk: FakeDisk;
let model: FakeModel;
let index: NoteIndex;
let store: IndexStore;
let indexer: Indexer;
let maker: MapMaker;
let builds = 0;
let words: string[];
let links: { from: string; to: string }[];
let inputs: MapInput[];

beforeEach(async () => {
  vault = new FakeVault();
  disk = new FakeDisk();
  model = new FakeModel();
  index = new NoteIndex();
  builds = 0;
  words = [];
  links = [];
  inputs = [];
  for (let i = 0; i < 30; i++) {
    vault.notes.set(`food/Bread ${"abcdefghijklmnopqrstuvwxyzABCD"[i]}.md`, `flour water oven dough yeast loaf ${i}`);
    vault.notes.set(`sport/Run ${"abcdefghijklmnopqrstuvwxyzABCD"[i]}.md`, `marathon training shoes distance pace ${i}`);
  }
  vault.notes.set("templates/Day.md", "a template");
  store = new IndexStore(disk, "x", index);
  indexer = new Indexer({ index, store, model, vault, pause: () => Promise.resolve() });
  await indexer.scan();
  maker = new MapMaker({
    index, store, vault,
    engine: {
      map: async (input) => (builds++, inputs.push(input), buildMap(input)),
      embed: (texts, asQuestions) => (asQuestions && words.push(...texts), model.embed(texts)),
    },
    includes: (path) => !path.startsWith("templates/"),
    links: () => links,
    pause: () => Promise.resolve(),
  });
});

describe("the map", () => {
  test("has every note but the ones left out, groups with names, and is saved", async () => {
    await maker.build();
    const map = store.map!;
    expect(map.notes).toHaveLength(60);
    const groupOf = new Map(map.notes.map((n) => [n[0], map.groups[n[3]]!]));
    expect(groupOf.get("food/Bread a.md")).toBe(groupOf.get("food/Bread b.md"));
    expect(groupOf.get("food/Bread a.md")).not.toBe(groupOf.get("sport/Run a.md"));
    expect(groupOf.get("food/Bread a.md")!.name.toLowerCase()).toMatch(/bread|flour|dough|oven|yeast|loaf|water/);
    expect(map.groups.filter((g) => g.parent === -1).reduce((s, g) => s + g.size, 0)).toBe(60);
    for (const [, , , group, subgroup] of map.notes) expect(map.groups[subgroup]!.parent).toBe(group);
    const reader = new IndexStore(disk, "x", new NoteIndex());
    await reader.refresh();
    expect(reader.map).toEqual(map);
  });

  test("names a group with the words whose meaning is closest to its notes", async () => {
    // "Zebra" is in the title of every note about bread, but the model says that it has nothing to do with them.
    for (const [path, text] of [...vault.notes]) {
      if (!path.startsWith("food/")) continue;
      vault.notes.delete(path);
      vault.notes.set(path.replace("Bread", "Zebra, bread"), text);
    }
    await indexer.scan();
    const embed = model.embed.bind(model);
    model.embed = async (texts) => embed(texts.map((t) => (t === "Zebra" ? "elephant" : t)));
    await maker.build();
    const names = store.map!.groups.filter((g) => g.parent === -1).map((g) => g.name.toLowerCase());
    expect(words).toContain("Zebra");
    expect(names.join()).toContain("bread");
    expect(names.join()).not.toContain("zebra");
  });

  test("is made once, and again only when enough notes changed", async () => {
    expect(maker.isOld()).toBe(true);
    await maker.build();
    expect(maker.isOld()).toBe(false);
    vault.notes.set("food/New.md", "flour and water");
    await indexer.apply(["food/New.md"]);
    expect(maker.isOld()).toBe(false);
    for (let i = 0; i < 12; i++) vault.notes.set(`food/More ${i}.md`, `more flour ${i}`);
    await indexer.scan();
    expect(maker.isOld()).toBe(true);
  });

  test("shows a new note among its nearest notes, and no deleted ones", async () => {
    await maker.build();
    vault.notes.set("food/New bread.md", "flour water oven dough");
    vault.notes.delete("sport/Run a.md");
    await indexer.apply(["food/New bread.md", "sport/Run a.md"]);
    const { notes, groups } = maker.current()!;
    const fresh = notes.find((n) => n.path === "food/New bread.md")!;
    const bread = notes.filter((n) => n.path.startsWith("food/Bread"));
    expect(groups[fresh.group]!.name).toBe(groups[bread[0]!.group]!.name);
    expect(notes.some((n) => n.path === "sport/Run a.md")).toBe(false);
    expect(builds).toBe(1);
  });

  test("groups keep their colours when the map is made again", async () => {
    await maker.build();
    const before = store.map!.groups.filter((g) => g.parent === -1).map((g) => [g.name, g.colour]);
    for (let i = 0; i < 12; i++) vault.notes.set(`food/More ${i}.md`, `flour water oven dough yeast loaf more ${i}`);
    await indexer.scan();
    await maker.build();
    const colourOf = (word: RegExp) => store.map!.groups.find((g) => g.parent === -1 && store.map!.notes.some((n) => word.test(n[0]) && store.map!.groups[n[3]] === g))!.colour;
    expect(before.map((b) => b[1])).toContain(colourOf(/Bread a/));
    expect(before.map((b) => b[1])).toContain(colourOf(/Run a/));
  });

  test("links between notes on the map reach the layout once each, and links to notes off the map do not", async () => {
    links = [
      { from: "food/Bread a.md", to: "sport/Run a.md" },
      { from: "sport/Run a.md", to: "food/Bread a.md" },
      { from: "food/Bread a.md", to: "templates/Day.md" },
      { from: "food/Bread a.md", to: "food/Bread a.md" },
    ];
    await maker.build();
    const paths = store.map!.notes.map((n) => n[0]);
    const pairs = inputs[0]!.links.map(([a, b]) => [paths[a], paths[b]]);
    expect(pairs).toEqual([["food/Bread a.md", "sport/Run a.md"]]);
  });

  test("the groups are the same array while the map is not made again, so the page can compare maps by identity", async () => {
    await maker.build();
    const first = maker.current()!.groups;
    vault.notes.set("food/New.md", "flour and water");
    await indexer.apply(["food/New.md"]);
    expect(maker.current()!.groups).toBe(first);
    await maker.build();
    expect(maker.current()!.groups).not.toBe(first);
  });

  test("there is no map before one was made", () => {
    expect(maker.current()).toBeUndefined();
  });
});
