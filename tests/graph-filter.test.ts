import { describe, expect, test } from "vitest";
import { readFilter } from "../src/view/graph-filter";

const notes = {
  pie: { path: "food/recipes/Apple Pie.md", title: "Apple Pie", tags: ["dessert", "fruit/apple"] },
  soup: { path: "food/Soup.md", title: "Soup", tags: ["Dinner"] },
  kanban: { path: "tools/Kanban.md", title: "Kanban", tags: [] },
  zebra: { path: "templates/Zebra.md", title: "Zebra", tags: ["#template"] },
  cafe: { path: "Café/Crème brûlée.md", title: "Crème brûlée", tags: ["Dessert/Cold"] },
  themes: { path: "themes/themes/Dark.md", title: "Dark", tags: [] },
};

const pick = (text: string): string[] => Object.entries(notes).filter(([, note]) => readFilter(text)(note)).map(([key]) => key);

describe("the graph filter", () => {
  test("an empty filter shows everything", () => {
    expect(pick("")).toHaveLength(6);
    expect(pick("   ")).toHaveLength(6);
  });

  test("words match the path or the title, without case or accents", () => {
    expect(pick("pie")).toEqual(["pie"]);
    expect(pick("CREME")).toEqual(["cafe"]);
    expect(pick("brulee")).toEqual(["cafe"]);
    expect(pick("recipes")).toEqual(["pie"]);
  });

  test("quoted text is a literal part of the path and the title, as in Obsidian's search", () => {
    expect(pick('"apple pie"')).toEqual(["pie"]);
    expect(pick('"apple pi"')).toEqual(["pie"]);
    expect(pick('"food/recipes"')).toEqual(["pie"]);
    expect(pick('"food recipes"')).toEqual([]);
    expect(pick('"CREME BRULEE"')).toEqual(["cafe"]);
    expect(pick('"crème"')).toEqual(["cafe"]);
  });

  test("path: finds a folder part of the path", () => {
    expect(pick("path:food")).toEqual(["pie", "soup"]);
    expect(pick('path:"themes/themes"')).toEqual(["themes"]);
  });

  test("file: finds the title", () => {
    expect(pick("file:kan")).toEqual(["kanban"]);
    expect(pick("file:Soup")).toEqual(["soup"]);
  });

  test("tag: with or without the hash, and a parent tag finds its children", () => {
    expect(pick("tag:fruit")).toEqual(["pie"]);
    expect(pick("tag:#fruit/apple")).toEqual(["pie"]);
    expect(pick("tag:dessert")).toEqual(["pie", "cafe"]);
    expect(pick("tag:#template")).toEqual(["zebra"]);
    expect(pick("tag:dinner")).toEqual(["soup"]);
    expect(pick("tag:dessert/cold")).toEqual(["cafe"]);
    expect(pick("tag:des")).toEqual([]);
  });

  test("a minus leaves a note out, with each kind of term", () => {
    expect(pick("-path:food/recipes")).toEqual(["soup", "kanban", "zebra", "cafe", "themes"]);
    expect(pick("-path:templates -path:\"themes/themes\" -file:Kanban -file:Tasks")).toEqual(["pie", "soup", "cafe"]);
    expect(pick('-"apple pie"')).toEqual(["soup", "kanban", "zebra", "cafe", "themes"]);
  });

  test("OR between groups, and words inside a group are all needed", () => {
    expect(pick("kanban OR zebra")).toEqual(["kanban", "zebra"]);
    expect(pick("path:food file:soup OR tag:template")).toEqual(["soup", "zebra"]);
    expect(pick("path:food tag:fruit OR kanban")).toEqual(["pie", "kanban"]);
  });

  test("an unknown operator is a word, and half a query shows what it can", () => {
    expect(pick("line:soup")).toEqual([]);
    expect(pick("path:")).toHaveLength(6);
    expect(pick("-")).toHaveLength(6);
    expect(pick('"')).toHaveLength(6);
    expect(pick('path:"food')).toEqual(["pie", "soup"]);
    expect(pick("OR")).toHaveLength(6);
    expect(pick("kanban OR")).toEqual(["kanban"]);
    expect(pick("-tag:")).toHaveLength(6);
  });
});

describe("the graph filter, half typed", () => {
  test("a term with nothing to look for is dropped", () => {
    expect(pick("tag:#")).toHaveLength(6);
    expect(pick('""')).toHaveLength(6);
    expect(pick('"..."')).toHaveLength(6);
    expect(pick('-tag:"  "')).toHaveLength(6);
  });
});

describe("quoted text with signs", () => {
  test("C++ finds the note with C++, not every note with a C", () => {
    const found = (text: string) => [
      { path: "lang/c-language.md", title: "c language", tags: [] },
      { path: "lang/cpp.md", title: "C++ basics", tags: [] },
    ].filter(readFilter(text)).map((n) => n.title);
    expect(found('"C++"')).toEqual(["C++ basics"]);
    expect(found('"c language"')).toEqual(["c language"]);
  });
});
