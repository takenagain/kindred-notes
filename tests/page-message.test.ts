import { describe, expect, test } from "vitest";
import { pageMessage } from "../src/view/page-message";

const missing = "The index is not ready yet.";

describe("the line over the map", () => {
  test("work in progress comes first", () => {
    expect(pageMessage({ work: "Making the map…", hasMap: false, shown: 0, missing })).toBe("Making the map…");
  });

  test("no map yet: the reason why", () => {
    expect(pageMessage({ work: "", hasMap: false, shown: 0, missing })).toBe(missing);
  });

  test("a map with nothing shown says no notes match, and points at the filter", () => {
    const text = pageMessage({ work: "", hasMap: true, shown: 0, missing });
    expect(text.startsWith("No notes match.")).toBe(true);
    expect(text).toContain("filter");
    expect(text).not.toContain("not ready");
  });

  test("a map with notes shown has no line", () => {
    expect(pageMessage({ work: "", hasMap: true, shown: 5, missing })).toBe("");
  });
});
