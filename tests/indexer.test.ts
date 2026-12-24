import { beforeEach, describe, expect, test } from "vitest";
import { Indexer } from "../src/index/indexer";
import { NoteIndex } from "../src/index/note-index";
import { IndexStore } from "../src/index/store";
import { shardOf } from "../src/index/format";
import { FakeDisk, FakeModel, FakeVault } from "./fake-vault";

const FOLDER = ".obsidian/plugins/kindred-notes/index";
let vault: FakeVault;
let disk: FakeDisk;
let model: FakeModel;

async function start(): Promise<{ index: NoteIndex; indexer: Indexer }> {
  const index = new NoteIndex();
  const store = new IndexStore(disk, FOLDER, index);
  await store.refresh();
  const indexer = new Indexer({ index, store, model, vault, pause: () => Promise.resolve() });
  return { index, indexer };
}

beforeEach(() => {
  vault = new FakeVault();
  disk = new FakeDisk();
  model = new FakeModel();
  vault.notes.set("bread/Sourdough.md", "feed the starter with flour and water");
  vault.notes.set("bread/Rye.md", "rye flour needs more water");
  vault.notes.set("run/Marathon.md", "a long slow run every week");
  vault.notes.set("run/Shoes.md", "new shoes for the long run");
  vault.notes.set("run/run.md", "%% folder-links:start %%\n- [[Shoes]]\n%% folder-links:end %%");
});

describe("a first scan", () => {
  test("computes every note and leaves an index another device can read", async () => {
    const { index, indexer } = await start();
    await indexer.scan();
    expect(index.related("bread/Sourdough.md", 1)[0]!.path).toBe("bread/Rye.md");
    const reader = (await start()).index;
    expect(reader.related("bread/Sourdough.md", 4)).toEqual(index.related("bread/Sourdough.md", 4));
    expect(reader.get("run/run.md")!.generated).toBe(true);
    expect([...reader.folders.keys()].sort()).toEqual(["bread", "run"]);
  });

  test("a note without text is found by its title, but not when the title is a date", async () => {
    vault.notes.set("run/Trail ideas.md", "");
    vault.notes.set("journal/2026-12-24.md", "");
    const { index, indexer } = await start();
    await indexer.scan();
    expect(model.texts).toContain("Trail ideas");
    expect(index.get("journal/2026-12-24.md")!.lines).toHaveLength(0);
  });

  test("reports progress and ends idle", async () => {
    const { indexer } = await start();
    const states: string[] = [];
    indexer.onProgress = (p) => states.push(p.state);
    await indexer.scan();
    expect(states[0]).toBe("reading");
    expect(states).toContain("computing");
    expect(states[states.length - 1]).toBe("idle");
  });
});

describe("later scans", () => {
  beforeEach(async () => {
    await (await start()).indexer.scan();
    model.texts = [];
    disk.writes = [];
  });

  test("nothing changed: nothing computed, nothing written", async () => {
    await (await start()).indexer.scan();
    expect(model.texts).toEqual([]);
    expect(disk.writes).toEqual([]);
  });

  test("only the changed section of a note is computed and only its file is written", async () => {
    const long = "word ".repeat(80);
    vault.notes.set("bread/Rye.md", `# A\n${long}\n# B\n${long} b`);
    await (await start()).indexer.scan();
    model.texts = [];
    disk.writes = [];
    vault.notes.set("bread/Rye.md", `# A\n${long}\n# B\n${long} changed`);
    await (await start()).indexer.scan();
    expect(model.texts).toHaveLength(1);
    expect(model.texts[0]).toMatch(/changed$/);
    expect(disk.writes).toEqual([`${FOLDER}/notes-${shardOf("bread/Rye.md").toString().padStart(2, "0")}.bin`]);
  });

  test("a moved note is not computed again", async () => {
    vault.notes.set("run/shoes/Shoes.md", vault.notes.get("run/Shoes.md")!);
    vault.notes.delete("run/Shoes.md");
    const { index, indexer } = await start();
    await indexer.scan();
    expect(model.texts).toEqual(["run, shoes"]); // the new folder's name only
    expect(index.get("run/Shoes.md")).toBeUndefined();
    expect(index.get("run/shoes/Shoes.md")!.lines).toHaveLength(1);
  });

  test("moved lines keep their vectors but get their new line numbers", async () => {
    vault.notes.set("bread/Rye.md", `\n\n${vault.notes.get("bread/Rye.md")!}`);
    const { index, indexer } = await start();
    await indexer.scan();
    expect(model.texts).toEqual([]);
    expect(index.get("bread/Rye.md")!.lines[0]).toBe(2);
    expect(disk.writes).toHaveLength(1);
  });

  test("a deleted note disappears, also from the files", async () => {
    vault.notes.delete("run/Shoes.md");
    await (await start()).indexer.scan();
    expect((await start()).index.get("run/Shoes.md")).toBeUndefined();
  });

  test("the notes of a damaged file are computed again, the others are not", async () => {
    const name = `${FOLDER}/notes-${shardOf("run/Shoes.md").toString().padStart(2, "0")}.bin`;
    disk.put(name, disk.files.get(name)!.data.slice(0, 50));
    const { index, indexer } = await start();
    expect(index.get("run/Shoes.md")).toBeUndefined();
    await indexer.scan();
    expect(model.texts.every((t) => vault.paths().filter((p) => shardOf(p) === shardOf("run/Shoes.md")).some((p) => t.includes(p.split("/")[1]!.slice(0, -3))))).toBe(true);
    expect(index.get("run/Shoes.md")).toBeDefined();
  });
});

describe("lines that occur in many notes", () => {
  test("do not count as text of a note", async () => {
    for (let i = 0; i < 12; i++) vault.notes.set(`journal/2026-01-${10 + i}.md`, `What went well?\nentry ${"abcdefghijkl"[i]} about something`);
    const { indexer } = await start();
    await indexer.scan();
    expect(model.texts.filter((t) => t.includes("What went well"))).toEqual([]);
    expect(model.texts.filter((t) => t.startsWith("entry"))).toHaveLength(12);
  });

  test("stay left out when a few of those notes go", async () => {
    for (let i = 0; i < 13; i++) vault.notes.set(`n/Day ${i}.md`, `What went well?\nentry ${i} text`);
    await (await start()).indexer.scan();
    model.texts = [];
    for (let i = 0; i < 3; i++) vault.notes.delete(`n/Day ${i}.md`);
    await (await start()).indexer.scan();
    expect(model.texts).toEqual([]);
  });
});

describe("while Obsidian runs", () => {
  test("a changed note is updated and saved", async () => {
    const { index, indexer } = await start();
    await indexer.scan();
    vault.notes.set("run/Shoes.md", "flour and water for the starter");
    await indexer.apply(["run/Shoes.md"]);
    expect(index.related("run/Shoes.md", 1)[0]!.path).toMatch(/^bread/);
    expect((await start()).index.related("run/Shoes.md", 1)[0]!.path).toMatch(/^bread/);
  });

  test("a renamed note keeps its vectors when only the folder changed", async () => {
    const { index, indexer } = await start();
    await indexer.scan();
    model.texts = [];
    vault.notes.set("old/Shoes.md", vault.notes.get("run/Shoes.md")!);
    vault.notes.delete("run/Shoes.md");
    indexer.rename("run/Shoes.md", "old/Shoes.md");
    expect(index.get("run/Shoes.md")).toBeUndefined();
    expect(index.get("old/Shoes.md")!.lines).toHaveLength(1); // at once, before the text is compared
    await indexer.apply(["old/Shoes.md"]);
    expect(model.texts).toEqual(["old"]);
    expect(index.get("old/Shoes.md")).toBeDefined();
    const reader = (await start()).index;
    expect(reader.get("run/Shoes.md")).toBeUndefined();
    expect(reader.get("old/Shoes.md")).toBeDefined();
  });

  test("a note that is renamed during a scan is there once afterwards, under its new name", async () => {
    const { index, indexer } = await start();
    await indexer.scan();
    model.texts = [];
    vault.onRead = (path) => {
      if (path !== "run/run.md" || !vault.notes.has("run/Shoes.md")) return;
      vault.notes.set("old/Shoes.md", vault.notes.get("run/Shoes.md")!);
      vault.notes.delete("run/Shoes.md");
      indexer.rename("run/Shoes.md", "old/Shoes.md");
    };
    await indexer.scan();
    await indexer.apply(["old/Shoes.md"]);
    for (const found of [index, (await start()).index]) expect([...found.all()].map((n) => n.path).filter((p) => p.endsWith("Shoes.md"))).toEqual(["old/Shoes.md"]);
    expect(model.texts).toEqual(["old"]);
  });

  test("a note that cannot be read right now stays as it was", async () => {
    const { index, indexer } = await start();
    await indexer.scan();
    const before = index.get("run/Shoes.md");
    vault.onRead = () => {
      throw new Error("busy");
    };
    await indexer.apply(["run/Shoes.md"]);
    expect(before).toBeDefined();
    expect(index.get("run/Shoes.md")).toBe(before);
  });

  test("a deleted note", async () => {
    const { index, indexer } = await start();
    await indexer.scan();
    vault.notes.delete("run/Shoes.md");
    await indexer.apply(["run/Shoes.md"]);
    expect(index.get("run/Shoes.md")).toBeUndefined();
    expect((await start()).index.get("run/Shoes.md")).toBeUndefined();
  });

  test("a note that changes during a scan is right afterwards", async () => {
    const { index, indexer } = await start();
    let changed: Promise<void> | undefined;
    vault.onRead = (path) => {
      if (path !== "run/Marathon.md" || changed) return;
      changed = Promise.resolve().then(() => {
        vault.notes.set("run/Shoes.md", "flour and water for the starter");
        return indexer.apply(["run/Shoes.md"]);
      });
    };
    await indexer.scan();
    await changed;
    expect(index.related("run/Shoes.md", 1)[0]!.path).toMatch(/^bread/);
  });
});

describe("when something goes wrong", () => {
  test("a note that cannot be read is skipped", async () => {
    const { index, indexer } = await start();
    vault.onRead = (path) => {
      if (path === "run/Shoes.md") throw new Error("no permission");
    };
    await indexer.scan();
    expect(index.get("run/Marathon.md")).toBeDefined();
  });

  test("when the model fails the scan ends with its message, and a later scan does the rest", async () => {
    const { indexer } = await start();
    model.error = "The model file is damaged or incomplete.";
    await expect(indexer.scan()).rejects.toThrow("damaged");
    model.error = undefined;
    await indexer.scan();
    expect((await start()).index.related("bread/Sourdough.md", 1)[0]!.path).toBe("bread/Rye.md");
  });
});

describe("a device that only reads", () => {
  test("sees new files without a restart and reads only those", async () => {
    await (await start()).indexer.scan();
    const index = new NoteIndex();
    const store = new IndexStore(disk, FOLDER, index);
    expect(await store.refresh()).toBe(true);
    disk.reads = [];
    expect(await store.refresh()).toBe(false);
    expect(disk.reads).toEqual([]);
    vault.notes.set("bread/Rye.md", "a long run in new shoes");
    await (await start()).indexer.scan();
    disk.reads = [];
    expect(await store.refresh()).toBe(true);
    expect(disk.reads).toHaveLength(1);
    expect(index.related("bread/Rye.md", 1)[0]!.path).toMatch(/^run/);
  });

  test("keeps what it has when a new file arrives damaged", async () => {
    await (await start()).indexer.scan();
    const index = new NoteIndex();
    const store = new IndexStore(disk, FOLDER, index);
    await store.refresh();
    const name = `${FOLDER}/notes-${shardOf("run/Shoes.md").toString().padStart(2, "0")}.bin`;
    disk.put(name, new ArrayBuffer(30));
    await store.refresh();
    expect(index.get("run/Shoes.md")).toBeDefined();
  });
});
