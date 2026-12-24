// A device that only reads the index follows the changes made on it. The computer and the device are two cores with the
// same disk and the same vault, as after a sync.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Core } from "../src/core";
import { shardOf } from "../src/index/format";
import { buildMap, type MapInput } from "../src/map/build";
import { neighbours } from "../src/map/neighbours";
import { SIMILAR_PER_NOTE } from "../src/index/edges";
import { FakeDevice, FakeDisk, FakeModel, FakeVault } from "./fake-vault";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let vault: FakeVault;
let disk: FakeDisk;
let model: FakeModel; // of the device
let device: FakeDevice;
let visible: boolean;
let on: boolean;
let keeps: boolean; // the role of the device
const cores: Core[] = [];

function make(engineModel: FakeModel, keepsIndex: () => boolean, record: FakeDevice): Core {
  const core = new Core({
    files: disk,
    folder: "x",
    vault,
    engine: {
      embed: (texts: string[]) => engineModel.embed(texts),
      question: (text: string) => new FakeModel().question(text),
      map: async (input: MapInput) => buildMap(input),
      near: async (vectors: Float32Array, count: number) => neighbours(vectors, count, SIMILAR_PER_NOTE),
    },
    record,
    guard: { on: () => on, visible: () => visible, recall: () => record.mark, remember: (value) => (record.mark = value) },
    keepsIndex,
    onMap: () => true,
    linksFrom: () => [],
    allLinks: () => [],
    linksVersion: () => undefined,
    markdownPaths: () => vault.paths(),
    linksReady: () => Promise.resolve(),
    pause: () => Promise.resolve(),
  });
  cores.push(core);
  return core;
}

// The computer works through all notes and writes the files.
const computer = async (): Promise<void> => {
  const core = make(new FakeModel(), () => true, new FakeDevice());
  await core.update();
  core.close();
};
// The device starts, a view opens, and what is left from before is looked at.
const start = async (): Promise<Core> => {
  const core = make(model, () => keeps, device);
  await core.update();
  await core.load();
  await vi.advanceTimersByTimeAsync(MINUTE);
  return core;
};
const write = (path: string, text: string): void => {
  vault.notes.set(path, text);
  vault.times.set(path, Date.now());
};
const edit = (core: Core, path: string, text: string): void => {
  write(path, text);
  core.noteEdited(path);
};
const remove = (core: Core, path: string): void => {
  vault.notes.delete(path);
  vault.times.delete(path);
  core.noteEdited(path);
};
const move = (core: Core, from: string, to: string): void => {
  write(to, vault.notes.get(from)!);
  vault.notes.delete(from);
  vault.times.delete(from);
  core.noteRenamed(from, to);
};
const found = async (core: Core, question: string): Promise<string | undefined> => (await core.search(question, 1))[0]?.path;
// The minute after which the device looks again, as the plugin does.
const lookAgain = async (core: Core, ms = MINUTE): Promise<void> => {
  await core.refresh();
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-25T10:00:00Z") });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vault = new FakeVault();
  disk = new FakeDisk();
  model = new FakeModel();
  device = new FakeDevice();
  visible = on = true;
  keeps = false;
  write("food/Bread.md", "flour and water and warm dough");
  write("food/Rye.md", "rye flour and water");
  write("sport/Run.md", "a long run with new shoes");
  write("sport/Swim.md", "cold water and a long lane");
  vi.advanceTimersByTime(HOUR);
  await computer();
  disk.writes = [];
});
afterEach(() => {
  cores.splice(0).forEach((core) => core.close());
  expect(disk.writes).toEqual([]); // whatever happens on it, such a device writes nothing into the vault
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what changes on the device", () => {
  test("a new note is found by search and in the lists of other notes, half a minute after its last edit", async () => {
    const core = await start();
    edit(core, "food/Yeast.md", "yeast");
    await vi.advanceTimersByTimeAsync(20_000);
    edit(core, "food/Yeast.md", "yeast and flour and warm dough");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(model.texts).toEqual([]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(model.texts).toEqual(["Yeast. yeast and flour and warm dough"]);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
    const lists: string[][] = [];
    await core.related("food/Bread.md", 1, (hits) => lists.push(hits.map((h) => h.path)));
    expect(lists).toEqual([["food/Yeast.md"]]);
  });

  test("an edited note is found by its new text, and the views are told", async () => {
    const core = await start();
    const changed = vi.fn();
    core.changed.on(changed);
    edit(core, "sport/Swim.md", "sourdough starter");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(changed).toHaveBeenCalled();
  });

  test("only the changed sections are computed, one at a time, so that a question can go between them", async () => {
    const long = (word: string): string => `${word} `.repeat(80);
    const core = await start();
    edit(core, "food/Long.md", `# A\n${long("salt")}\n# B\n${long("sugar")}\n# C\n${long("pepper")}`);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(model.calls).toEqual([1, 1, 1]);
    edit(core, "food/Long.md", `# A\n${long("salt")}\n# B\n${long("honey")}\n# C\n${long("pepper")}`);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(model.calls).toHaveLength(4);
    expect(model.texts[3]).toContain("honey");
  });

  test("lines that only moved cost nothing", async () => {
    const core = await start();
    edit(core, "sport/Run.md", "\n\na long run with new shoes");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(model.texts).toEqual([]);
    expect((await core.search("run shoes", 1))[0]!.line).toBe(2);
  });

  test("a renamed note is there at once under its new name", async () => {
    const core = await start();
    move(core, "sport/Run.md", "sport/Race.md");
    expect(await found(core, "long run shoes")).toBe("sport/Race.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.map()!.notes.map((n) => n.path)).toContain("sport/Race.md");
    expect(model.texts).toEqual(["Race. a long run with new shoes"]); // the title is part of what a note is about
  });

  test("a moved note is not computed again, only the name of a new folder is", async () => {
    const core = await start();
    move(core, "sport/Run.md", "outside/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(model.texts).toEqual(["outside"]);
    expect(core.index.folders.has("outside")).toBe(true);
    await lookAgain(core);
    expect(model.texts).toEqual(["outside"]);
  });

  test("a note moved there and back is the one of the files again", async () => {
    const core = await start();
    move(core, "sport/Run.md", "outside/Run.md");
    move(core, "outside/Run.md", "sport/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.own.count).toBe(0);
    expect(model.texts).toEqual([]);
    expect(await found(core, "long run shoes")).toBe("sport/Run.md");
  });

  test("a deleted note is gone, also one that was made on the device", async () => {
    const core = await start();
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.own.count).toBe(1);
    remove(core, "food/Yeast.md");
    remove(core, "food/Rye.md");
    expect((await core.search("yeast rye flour", 5)).map((h) => h.path)).not.toContain("food/Yeast.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.own.count).toBe(0);
    expect((await core.search("yeast rye flour", 5)).map((h) => h.path)).not.toContain("food/Rye.md");
  });

  test("a note that sync moves, as a new one and a deleted one, is not computed again", async () => {
    const core = await start();
    edit(core, "outside/Run.md", vault.notes.get("sport/Run.md")!);
    remove(core, "sport/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(model.texts).toEqual(["outside"]);
    expect(await found(core, "long run shoes")).toBe("outside/Run.md");
  });

  test("a note that is edited while it is computed is computed again", async () => {
    const core = await start();
    model.ms = 5_000;
    edit(core, "sport/Swim.md", "sourdough starter");
    await vi.advanceTimersByTimeAsync(32_000);
    edit(core, "sport/Swim.md", "apple pie");
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await found(core, "apple pie")).toBe("sport/Swim.md");
  });

  test("an older text that takes long does not win over a newer one from the screen", async () => {
    const core = await start();
    model.ms = 5_000;
    edit(core, "sport/Swim.md", "sourdough starter");
    await vi.advanceTimersByTimeAsync(32_000);
    edit(core, "sport/Swim.md", "apple pie");
    model.ms = 0;
    await core.related("sport/Swim.md", 1, () => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await found(core, "apple pie")).toBe("sport/Swim.md");
  });

  test("a note that cannot be read now is looked at later", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "sourdough starter");
    vault.onRead = () => {
      throw new Error("the file is not here yet");
    };
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(core.waiting).toBe(1);
    expect(core.status.problem).toBe("");
    vault.onRead = undefined;
    await lookAgain(core);
    expect(core.waiting).toBe(0);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
  });

  test("a note that is renamed while it is read leaves nothing under its old name", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "rye flour and water");
    vault.onRead = () => {
      vault.onRead = undefined;
      move(core, "sport/Swim.md", "sport/Dive.md");
    };
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.index.get("sport/Swim.md")).toBeUndefined();
  });

  test("a note that is deleted while it is computed does not come back", async () => {
    const core = await start();
    model.ms = 5_000;
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(32_000);
    remove(core, "food/Yeast.md");
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(core.index.get("food/Yeast.md")).toBeUndefined();
    expect(core.own.count).toBe(0);
  });

  test("the note on the screen counts for the search as soon as it is computed", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "sourdough starter");
    await core.related("sport/Swim.md", 3, () => undefined);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    model.texts = [];
    await vi.advanceTimersByTimeAsync(40_000);
    expect(model.texts).toEqual([]);
  });
});

describe("together with the computer", () => {
  test("when the computer has caught up, its files count again and nothing is computed", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "sourdough starter");
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.own.count).toBe(2);
    model.texts = [];
    await computer();
    disk.writes = [];
    await lookAgain(core);
    expect(core.own.count).toBe(0);
    expect(model.texts).toEqual([]);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
  });

  test("a file of the computer that is older than the note here does not win", async () => {
    const core = await start();
    // The computer has another version of the note, and does not know the last edit here.
    write("sport/Swim.md", "a lake in summer");
    await computer();
    disk.writes = [];
    edit(core, "sport/Swim.md", "sourdough starter");
    await vi.advanceTimersByTimeAsync(40_000);
    await lookAgain(core);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(core.own.count).toBe(1);
  });

  test("notes that come with a sync are not computed when their entries come too", async () => {
    const core = await start();
    // Different words, because a line that many notes share up to its digits counts as part of a template.
    const word = (i: number): string => `hill${"abcdefghijklmnopqrst"[i]}`;
    for (let i = 0; i < 20; i++) write(`trip/Day ${i}.md`, `walk to ${word(i)}`);
    const paths = vault.paths().filter((p) => p.startsWith("trip/"));
    // The notes arrive one after the other, for longer than half a minute, and the index files last.
    for (const path of paths) {
      core.noteEdited(path);
      await vi.advanceTimersByTimeAsync(3_000);
    }
    expect(model.texts).toEqual([]);
    await computer();
    disk.writes = [];
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(model.texts).toEqual([]);
    expect(core.own.count).toBe(0);
    expect(await found(core, word(7))).toBe("trip/Day 7.md");
  });

  test("a sync in the middle of the work", async () => {
    const core = await start();
    model.ms = 5_000;
    edit(core, "sport/Swim.md", "sourdough starter");
    await vi.advanceTimersByTimeAsync(32_000);
    await computer();
    disk.writes = [];
    await core.refresh();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(core.own.count).toBe(0);
  });

  test("a line that became part of a template on the computer does not keep the own entry alive", async () => {
    const core = await start();
    for (let i = 0; i < 12; i++) edit(core, `journal/Day ${i}.md`, `What went well?\nentry number${i}`);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(core.own.count).toBe(12);
    await computer(); // leaves the question out of all twelve
    disk.writes = [];
    model.texts = [];
    await lookAgain(core);
    expect(core.own.count).toBe(0);
    expect(model.texts).toEqual([]);
  });

  test("the name of a new folder outlasts files of the computer that do not know it yet", async () => {
    const core = await start();
    move(core, "sport/Run.md", "outside/Run.md");
    await vi.advanceTimersByTimeAsync(40_000);
    const vector = core.index.folders.get("outside");
    expect(vector).toBeDefined();
    // The computer changes one note, and then the names of its folders. It has not seen the new one.
    const [moved] = [vault.notes.get("outside/Run.md")!];
    for (const [path, text] of [["food/Rye.md", "rye bread"], ["garden/Rose.md", "a red rose"]] as const) {
      vault.notes.delete("outside/Run.md");
      vault.notes.set("sport/Run.md", moved);
      write(path, text);
      await computer();
      vault.notes.delete("sport/Run.md");
      vault.notes.set("outside/Run.md", moved);
      await lookAgain(core);
      expect(core.index.folders.get("outside")).toBe(vector);
    }
    disk.writes = [];
    expect(core.index.folders.has("garden")).toBe(true);
    expect(model.texts).toEqual(["outside"]);
  });

  test("a crowd of changes that does not end is waited for five minutes and no longer", async () => {
    const core = await start();
    for (let i = 0; i < 90; i++) {
      edit(core, `trip/Day ${i}.md`, `walk ${i}`);
      await vi.advanceTimersByTimeAsync(4_000);
      if (i === 60) expect(model.texts).toEqual([]);
    }
    expect(model.texts.length).toBeGreaterThan(0);
  });

  test("looking again and finding nothing does not redraw the views", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "sourdough starter");
    await vi.advanceTimersByTimeAsync(MINUTE);
    const changed = vi.fn();
    core.changed.on(changed);
    await core.update();
    await lookAgain(core);
    core.noteEdited("sport/Swim.md"); // written again with the same text
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(core.waiting).toBe(0);
    expect(changed).not.toHaveBeenCalled();
  });

  test("without an index nothing is computed: this device does not do the work of a computer", async () => {
    disk = new FakeDisk();
    const core = await start();
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(model.texts).toEqual([]);
    expect(core.index.size).toBe(0);
    disk.reads = [];
    const looks = vi.spyOn(disk, "stat");
    await lookAgain(core);
    expect(looks.mock.calls.length).toBeLessThan(100); // the files are looked for once in that minute, not again and again
    // The index comes with the next sync.
    const before = vault.notes.get("food/Yeast.md")!;
    vault.notes.delete("food/Yeast.md");
    await computer();
    disk.writes = [];
    write("food/Yeast.md", before);
    await lookAgain(core);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
  });
});

describe("between two starts of the app", () => {
  // Reading 3,500 notes fills hundreds of megabytes for a moment.
  test("the first time only the notes are read that changed after the computer wrote their file", async () => {
    vi.advanceTimersByTime(HOUR);
    write("sport/Swim.md", "sourdough starter");
    write("food/Yeast.md", "yeast and flour");
    vault.times.set("food/Yeast.md", 1); // not in the index, whatever its date
    const read = new Set<string>();
    vault.onRead = (path) => read.add(path);
    const core = await start();
    vault.onRead = undefined;
    expect([...read].sort()).toEqual(["food/Yeast.md", "sport/Swim.md"]);
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
    core.close();
    vault.reads = 0;
    await start();
    expect(vault.reads).toBe(2); // the own ones: their text decides
  });

  test("that is made up for when the index is first read in a later start", async () => {
    vi.advanceTimersByTime(HOUR);
    write("sport/Swim.md", "sourdough starter");
    vi.advanceTimersByTime(HOUR);
    const first = make(model, () => keeps, device);
    await first.update();
    edit(first, "food/Yeast.md", "yeast and flour"); // the device writes down what it knows
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(device.kept).toBeDefined();
    first.close();
    const core = await start();
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
  });

  test("own entries are there again without the model", async () => {
    const first = await start();
    edit(first, "food/Yeast.md", "yeast and flour");
    move(first, "sport/Run.md", "outside/Run.md");
    await vi.advanceTimersByTimeAsync(MINUTE);
    first.close();
    model.texts = [];
    const core = make(model, () => keeps, device);
    await core.load();
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
    expect(await found(core, "long run shoes")).toBe("outside/Run.md");
    expect(core.index.folders.has("outside")).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(model.texts).toEqual([]);
    expect(core.own.count).toBe(2);
  });

  test("a note that was waiting when the app ended is computed after the start", async () => {
    const first = await start();
    edit(first, "food/Yeast.md", "yeast and flour");
    vault.times.set("food/Yeast.md", 1); // sync gave it an old date, so only the event tells
    await vi.advanceTimersByTimeAsync(5_000);
    first.close();
    expect(model.texts).toEqual([]);
    const core = await start();
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
  });

  test("notes that were changed, moved or deleted while the app was closed", async () => {
    const first = await start();
    edit(first, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(MINUTE);
    first.close();
    vi.advanceTimersByTime(HOUR);
    write("sport/Swim.md", "sourdough starter");
    write("sport/Race.md", vault.notes.get("sport/Run.md")!);
    vault.notes.delete("sport/Run.md");
    vault.notes.delete("food/Yeast.md");
    const core = await start();
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(await found(core, "long run shoes")).toBe("sport/Race.md");
    expect((await core.search("yeast flour", 5)).map((h) => h.path)).not.toContain("food/Yeast.md");
  });

  test("a storage that fails does not stop anything", async () => {
    device.error = "no storage";
    const core = await start();
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
    expect(core.status.problem).toBe("");
  });

  test("before a view needs the index, changes are only remembered", async () => {
    const core = make(model, () => keeps, device);
    await core.update();
    disk.reads = [];
    edit(core, "food/Yeast.md", "yeast and flour");
    move(core, "sport/Run.md", "sport/Race.md");
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(disk.reads).toEqual([]);
    expect(core.index.size).toBe(0);
    await core.load();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
    expect(await found(core, "long run shoes")).toBe("sport/Race.md");
  });
});

describe("when the device is short of something", () => {
  const long = (n: number): string => Array.from({ length: n }, (_x, i) => `# Part${i}\n${`word${i} `.repeat(60)}`).join("\n");

  test("in the background it stops after the section at work, and goes on later without doing it twice", async () => {
    const core = await start();
    model.ms = 1_000;
    edit(core, "food/Long.md", long(6));
    await vi.advanceTimersByTimeAsync(33_500);
    visible = false;
    core.away();
    expect(device.mark).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    const before = model.texts.length;
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(6);
    visible = true;
    await lookAgain(core);
    expect(model.texts).toHaveLength(6);
    expect(new Set(model.texts).size).toBe(6);
    expect(await found(core, "word5")).toBe("food/Long.md");
  });

  test("it rests as long as it worked", async () => {
    const core = await start();
    model.ms = 1_000;
    edit(core, "food/Long.md", long(10));
    await vi.advanceTimersByTimeAsync(30_000 + 10_000);
    expect(model.texts.length).toBeGreaterThanOrEqual(4);
    expect(model.texts.length).toBeLessThanOrEqual(6);
  });

  test("three minutes of work in an hour: the newest notes first, the others later or by the computer", async () => {
    const core = await start();
    model.ms = 4_000;
    for (let i = 0; i < 60; i++) {
      edit(core, `trip/Day ${i}.md`, `walk number${i}`);
      vi.advanceTimersByTime(10);
    }
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(model.texts).toHaveLength(45);
    expect(model.texts[0]).toContain("number59");
    expect(core.own.reason).toBe("time");
    expect(core.waiting).toBe(15);
    vault.reads = 0;
    await lookAgain(core);
    expect(vault.reads).toBe(0); // what waits for the model is not read again and again
    await vi.advanceTimersByTimeAsync(HOUR);
    await lookAgain(core, 5 * MINUTE);
    expect(core.waiting).toBe(0);
    expect(core.own.reason).toBe("");
  });

  test("after the app was ended in the middle of the work, there is none for a day, and names still follow", async () => {
    const first = await start();
    model.ms = 5_000;
    edit(first, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(32_000);
    expect(device.mark).toBe("working");
    // The system ends the app: nothing is closed, and nothing more is written.
    const kept = device;
    device = new FakeDevice();
    device.kept = kept.kept;
    device.mark = "working";
    visible = false;
    await vi.advanceTimersByTimeAsync(MINUTE);
    visible = true;
    model = new FakeModel();
    const core = await start();
    expect(core.own.reason).toBe("memory");
    expect(model.texts).toEqual([]);
    expect(core.waiting).toBe(1);
    move(core, "sport/Run.md", "food/Run.md");
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await found(core, "long run shoes")).toBe("food/Run.md");
    expect(model.texts).toEqual([]);
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    await lookAgain(core);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
  });

  test("no more than 500 own notes", async () => {
    const core = await start();
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 180; i++) edit(core, `trip${round}/Day ${i}.md`, `walk number${i}`);
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
    }
    expect(core.own.count).toBe(500);
    expect(core.waiting).toBe(40);
    expect(core.own.reason).toBe("many");
  });

  // Half an index in the middle of the first sync, or a large import. The device would work for minutes for nothing.
  test("more than 200 notes at once are the work of the computer", async () => {
    const core = await start();
    for (let i = 0; i < 230; i++) edit(core, `trip/Day ${i}.md`, `walk number${i}`);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(model.texts).toEqual([]);
    expect(core.waiting).toBe(230);
    expect(core.own.reason).toBe("many");
    vault.reads = 0;
    await lookAgain(core);
    expect(vault.reads).toBe(0);
    await computer();
    disk.writes = [];
    await lookAgain(core);
    expect(core.waiting).toBe(0);
    expect(core.own.reason).toBe("");
    expect(model.texts).toEqual([]);
  });

  test("time in which the system had stopped the app does not count as work", async () => {
    const core = await start();
    model.ms = 20 * MINUTE; // one section, and the app was asleep in the middle of it
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(21 * MINUTE);
    expect(core.own.count).toBe(1);
    expect(core.own.reason).toBe("");
    model.ms = 0;
    edit(core, "food/Salt.md", "salt and pepper");
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await found(core, "pepper")).toBe("food/Salt.md");
  });

  test("an update of the plugin in the middle of the work is no reason to stop for a day", async () => {
    const first = await start();
    model.ms = 5_000;
    edit(first, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(32_000);
    expect(device.mark).toBe("working");
    first.close();
    expect(device.mark).toBeNull();
  });

  test("a model that fails is reported, and tried again after some minutes, not at every look", async () => {
    const core = await start();
    model.error = "the model file is missing";
    edit(core, "food/Yeast.md", "yeast and flour");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(core.status.problem).toBe("the model file is missing");
    model.error = undefined;
    await lookAgain(core);
    expect(core.waiting).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(core.status.problem).toBe("");
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
  });
});

describe("switches", () => {
  test("off: the files count alone, and on again: everything is looked at", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "sourdough starter");
    move(core, "sport/Run.md", "outside/Run.md");
    await vi.advanceTimersByTimeAsync(MINUTE);
    on = false;
    core.follow();
    expect(core.own.count).toBe(0);
    expect(core.index.get("sport/Run.md")).toBeDefined();
    expect(core.index.folders.has("outside")).toBe(false);
    expect(core.own.reason).toBe("off");
    model.texts = [];
    edit(core, "food/Yeast.md", "yeast and flour");
    await core.related("food/Yeast.md", 1, () => undefined);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(core.index.get("food/Yeast.md")).toBeUndefined();
    on = true;
    core.follow();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
    expect(await found(core, "sourdough")).toBe("sport/Swim.md");
    expect(await found(core, "long run shoes")).toBe("outside/Run.md");
  });

  test("work of the computer that was still in the queue is not done by a device that only reads now", async () => {
    keeps = true;
    const core = make(model, () => keeps, device);
    model.ms = 5_000;
    write("food/Salt.md", "salt and pepper");
    void core.update();
    await vi.advanceTimersByTimeAsync(1_000); // it computes the salt
    write("food/Yeast.md", "yeast and flour");
    void core.update();
    const stop = core.progress.on(() => {
      if (core.status.work !== "none") return;
      stop();
      disk.writes = [];
      keeps = false;
      core.follow();
    });
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(await found(core, "yeast")).toBe("food/Yeast.md");
  });

  // The files would keep the old entries for ever if the own ones counted as already written.
  test("a device that starts to keep the index writes what it had only for itself", async () => {
    const core = await start();
    edit(core, "sport/Swim.md", "sourdough starter");
    move(core, "sport/Run.md", "outside/Run.md");
    await vi.advanceTimersByTimeAsync(MINUTE);
    keeps = true;
    core.follow();
    await core.update();
    expect(disk.writes).toContain(`x/notes-${shardOf("sport/Swim.md").toString().padStart(2, "0")}.bin`);
    disk.writes = [];
    keeps = false;
    device = new FakeDevice();
    model.texts = [];
    const reader = await start();
    expect(reader.own.count).toBe(0);
    expect(model.texts).toEqual([]);
    expect(await found(reader, "sourdough")).toBe("sport/Swim.md");
    expect(await found(reader, "long run shoes")).toBe("outside/Run.md");
    disk.writes = [];
  });
});
