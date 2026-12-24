import { beforeEach, expect, test } from "vitest";
import { FreshNote } from "../src/index/fresh-note";
import { Indexer } from "../src/index/indexer";
import { NoteIndex } from "../src/index/note-index";
import { IndexStore } from "../src/index/store";
import { FakeDisk, FakeModel, FakeVault } from "./fake-vault";

let vault: FakeVault;
let model: FakeModel;
let index: NoteIndex;
let fresh: FreshNote;

beforeEach(async () => {
  vault = new FakeVault();
  model = new FakeModel();
  index = new NoteIndex();
  vault.notes.set("a/Bread.md", "flour and water");
  vault.notes.set("a/Rye.md", "rye flour and water");
  vault.notes.set("b/Run.md", "long run");
  const store = new IndexStore(new FakeDisk(), "x", index);
  await new Indexer({ index, store, model, vault, pause: () => Promise.resolve() }).scan();
  model.texts = [];
  fresh = new FreshNote({ index, store, model, vault });
});

test("an unchanged note comes from the index, without the model", async () => {
  expect(await fresh.entry("a/Bread.md")).toBe(index.get("a/Bread.md"));
  expect(model.texts).toEqual([]);
});

test("lines that moved are followed, without the model", async () => {
  vault.notes.set("a/Bread.md", "\n\nflour and water");
  expect(Array.from((await fresh.entry("a/Bread.md"))!.lines)).toEqual([2]);
  expect(model.texts).toEqual([]);
});

test("a changed note is computed in memory, the index stays as it is", async () => {
  vault.notes.set("a/Bread.md", "a long run");
  const before = index.get("a/Bread.md");
  const entry = await fresh.entry("a/Bread.md");
  expect(index.relatedTo(entry!, 1)[0]!.path).toBe("b/Run.md");
  expect(index.get("a/Bread.md")).toBe(before);
});

test("the same text is computed once", async () => {
  vault.notes.set("a/New.md", "water");
  await fresh.entry("a/New.md");
  await fresh.entry("a/New.md");
  expect(model.texts).toEqual(["New. water"]);
});

test("several changed notes on the screen are computed once each", async () => {
  vault.notes.set("a/Bread.md", "a long run");
  vault.notes.set("a/New.md", "water");
  for (let i = 0; i < 3; i++) for (const path of ["a/Bread.md", "a/New.md"]) await fresh.entry(path);
  expect(model.texts).toEqual(["Bread. a long run", "New. water"]);
});

test("a note that two views ask for at the same time is computed once", async () => {
  vault.notes.set("a/New.md", "water");
  const [a, b] = await Promise.all([fresh.entry("a/New.md"), fresh.entry("a/New.md")]);
  expect(a).toBe(b);
  expect(model.texts).toEqual(["New. water"]);
});

test("after a failure the next question gets an answer", async () => {
  vault.notes.set("a/New.md", "water");
  const embed = model.embed.bind(model);
  model.embed = () => Promise.reject(new Error("no model"));
  await expect(fresh.entry("a/New.md")).rejects.toThrow("no model");
  model.embed = embed;
  expect((await fresh.entry("a/New.md"))!.lines).toHaveLength(1);
});

test("a note that is gone has no entry", async () => {
  expect(await fresh.entry("a/Nothing.md")).toBeUndefined();
});
