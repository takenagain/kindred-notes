import { describe, expect, test } from "vitest";
import { folderText, lineKey, noteTitle, readLines, sectionInput, splitSections } from "../src/text/prepare";

const none = () => false;
const text = (md: string) => readLines(md).lines.map((l) => l.text).filter(Boolean);

describe("reading lines", () => {
  test("front matter, comments, embeds, addresses and markup go", () => {
    const md = [
      "---", "tags: [a]", "---", "# Title **bold**", "- [x] done with [[folder/Other note|the other]] and [site](https://x.y/z)",
      "> quoted `code` ==mark==", "![[picture.png]]", "%% hidden %% visible <br> https://example.org/abc", "1. first", "___",
    ].join("\n");
    expect(text(md)).toEqual(["Title bold", "done with the other and site", "quoted code mark", "visible", "first"]);
  });

  test("line numbers are those of the file, also after front matter and generated blocks", () => {
    const md = "---\na: 1\n---\n\nfirst\n%% folder-links:start (x) %%\n- [[a]]\n- [[b]]\n%% folder-links:end %%\nlast";
    expect(readLines(md).lines.filter((l) => l.text).map((l) => [l.line, l.text])).toEqual([[4, "first"], [9, "last"]]);
  });

  test("line ends of Windows change nothing", () => {
    const md = "---\na: 1\n---\n# Dough\nflour\n\n## Oven\n```dataview\nTABLE a\n```\n%% x:start %%\n- [[a]]\n%% x:end %%\nstone";
    expect(readLines(md.replace(/\n/g, "\r\n"))).toEqual(readLines(md));
    const drawing = "---\nexcalidraw-plugin: parsed\n---\n## Text Elements\nBox one ^abcdefgh\n\n%%\n## Drawing\n%%";
    expect(text(drawing.replace(/\n/g, "\r\n"))).toEqual(["Box one"]);
  });

  test("pictures written into the text go, words that look a little like them stay", () => {
    expect(text("before url(data:image/svg+xml;utf8,%3Csvg) metadata:value data:next")).toEqual(["before url( metadata:value data:next"]);
  });

  // No clock here: the proof is what comes back. Every line of the input gives one line of the result, with the text the
  // rules give; a pattern that ran away would show as a different result, or as no result, which the runner reports.
  test("a note full of blocks or brackets that never end is read through, line by line", () => {
    const comments = readLines("%% list:start %% text\n".repeat(600)).lines.map((l) => l.text);
    expect(comments).toHaveLength(601); // 600 lines and the empty one after the last line break
    expect(comments.slice(0, 600)).toEqual(Array(600).fill("text"));
    expect(comments[600]).toBe("");
    const brackets = readLines("[".repeat(40_000)).lines.map((l) => l.text);
    expect(brackets).toEqual([""]); // one long word with no letters: the limit on long words takes it away
    const links = readLines("![[a ".repeat(10_000)).lines.map((l) => l.text);
    expect(links).toEqual(["![[a ".repeat(10_000).trim()]); // an embed that never closes is plain text
  });

  test("a slash in the text of a link is not a folder", () => {
    expect(text("see [[work/plans|the Q1/Q2 plan]] and [[work/plans#Costs]]")).toEqual(["see the Q1/Q2 plan and plans Costs"]);
  });

  test("tags go, smaller and greater stay", () => {
    expect(text("if a < b and c > d then <b class='x'>stop</b><br/> <!-- hidden --> now")).toEqual(["if a < b and c > d then stop now"]);
  });

  test("a link to a heading keeps note and heading, without the folder", () => {
    expect(text("see [[a/b/Bread#Second rise]]")).toEqual(["see Bread Second rise"]);
  });

  test("query blocks are not text", () => {
    expect(text("before\n```dataview\nTABLE a FROM b\n```\n```js\nlet x\n```\nafter")).toEqual(["before", "js", "let x", "after"]);
  });

  test("only the text elements of a drawing count", () => {
    const md = "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n## Text Elements\nBox one ^abcdefgh\n\nBox two ^12345678\n\n%%\n## Drawing\n```compressed-json\nN4KAkAR\n```\n%%";
    expect(text(md)).toEqual(["Box one", "Box two"]);
  });

  test("a note with nothing but generated links is marked", () => {
    expect(readLines("%% folder-links:start %%\n- [[a]]\n%% folder-links:end %%").generated).toBe(true);
    expect(readLines("text").generated).toBe(false);
  });
});

describe("splitting", () => {
  const split = (md: string, repeated: (key: string) => boolean = none) => splitSections(readLines(md).lines, repeated);

  test("short parts stay together, a heading starts a new section once there is enough text", () => {
    const long = "word ".repeat(60).trim();
    const s = split(`# One\nshort\n## Two\n${long}\n## Three\n${long}`);
    expect(s.map((x) => [x.line, x.heading])).toEqual([[0, "One"], [4, "One > Three"]]);
    expect(s[0]!.text).toBe(`short\nTwo.\n${long}`);
  });

  test("no section is longer than 1,000 characters, also without spaces to cut at", () => {
    const s = split(`${"abc ".repeat(700)}\n${"z ".repeat(900)}`);
    expect(Math.max(...s.map((x) => x.text.length))).toBeLessThanOrEqual(1000);
    expect(s.map((x) => x.text).join(" ").replace(/\s/g, "").length).toBe(2100 + 900);
  });

  test("repeated lines are left out, whatever their numbers are", () => {
    const repeated = (key: string) => key === lineKey("Water: 3 glasses");
    expect(split("Water: 12 glasses\nmy day", repeated).map((x) => x.text)).toEqual(["my day"]);
  });

  test("a very short last section joins the one before", () => {
    const long = "word ".repeat(199).trim();
    expect(split(`${long}\n${long}\nend`)).toHaveLength(2);
  });

  test("at most 300 sections per note", () => {
    expect(split(`${"word ".repeat(200)}\n`.repeat(400))).toHaveLength(300);
  });

  test("an empty note has no section", () => {
    expect(split("")).toEqual([]);
  });
});

describe("what the model reads", () => {
  test("title, headings, text; a date as title is left out", () => {
    const section = { line: 0, heading: "A > B", text: "text" };
    expect(sectionInput("Bread", section)).toBe("Bread. A > B. text");
    expect(sectionInput("2026-12-24", section)).toBe("A > B. text");
    expect(sectionInput("2026-12-24 Thursday", { ...section, heading: "" })).toBe("text");
    expect(sectionInput("2026-12-24 14.30", { ...section, heading: "" })).toBe("text");
    expect(sectionInput("2026-12-24 Trip to the coast", { ...section, heading: "" })).toBe("Trip to the coast. text");
    expect(sectionInput("1984", { ...section, heading: "" })).toBe("1984. text");
  });

  test("titles and folder names", () => {
    expect(noteTitle("a/b/Plan.excalidraw.md")).toBe("Plan");
    expect(folderText("journal/2026/12-December/x.md")).toBe("journal");
    expect(folderText("food/meal-prep/x.md")).toBe("food, meal-prep");
    expect(folderText("x.md")).toBe("");
  });
});

describe("web addresses", () => {
  const text = (line: string) => readLines(line).lines[0]!.text;

  test("the words of an address stay, its ids and the rest go", () => {
    expect(text("- https://example.org/recipes/how-to-bake-rye-bread")).toBe("how to bake rye bread");
    expect(text("https://example.org/series/30-years-of-sourdough-f886a8af/")).toBe("30 years of sourdough");
    expect(text("see https://example.org/2024/05/the_long_run.html?utm_source=x#top now")).toBe("see the long run now");
    expect(text("<https://example.org/a-baker-s-week>")).toBe("baker week");
    expect(text("[https://example.org/dough-and-water](https://example.org/dough-and-water)")).toBe("dough and water");
  });

  test("an address without words says nothing", () => {
    expect(text("https://example.org")).toBe("");
    expect(text("https://example.org/watch?v=dQw4w9WgXcQ")).toBe("");
    expect(text("https://example.org/123456/99-1")).toBe("");
  });

  test("a link with a text of its own is only that text", () => {
    expect(text("[Bread](https://example.org/how-to-bake-rye-bread)")).toBe("Bread");
  });

  test("a note of addresses and generated links is not taken for a generated list", () => {
    const note = "- https://example.org/how-to-bake\n\n%% related:start %%\n- [[Rye]]\n%% related:end %%";
    expect(readLines(note).generated).toBe(false);
  });
});
