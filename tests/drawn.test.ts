import { describe, expect, test } from "vitest";
import { groupsWithDots, isDrawn } from "../src/view/drawn";

describe("the groups with a dot on the screen", () => {
  // Three notes: the first two are in group 0 (part 1 and part 2), the third in group 3 (part 3). All three are on the map.
  const notes = [
    { group: 0, subgroup: 1 },
    { group: 0, subgroup: 2 },
    { group: 3, subgroup: 3 },
  ];
  const ON3 = [1, 1, 1];

  test("a group is marked when one of its notes has a dot", () => {
    expect(Array.from(groupsWithDots(notes, [0], ON3, 4))).toEqual([1, 1, 0, 0]);
  });

  test("a group with no dot is not marked, even when its name would be on the map", () => {
    expect(Array.from(groupsWithDots(notes, [2], ON3, 4))).toEqual([0, 0, 0, 1]);
  });

  test("notes that are not on the map carry no group", () => {
    expect(Array.from(groupsWithDots(notes, [3], [1, 1, 1, 0], 4))).toEqual([0, 0, 0, 0]);
  });

  test("no dots, no groups", () => {
    expect(Array.from(groupsWithDots(notes, [], ON3, 4))).toEqual([0, 0, 0, 0]);
  });
});

describe("a dot that is drawn", () => {
  const view = { shown: Uint8Array.from([1, 0, 1]) };

  test("a shown note is drawn", () => {
    expect(isDrawn(view, undefined, 0)).toBe(true);
  });

  test("a note whose dot is hidden by the filter is not drawn, so it has no ring", () => {
    expect(isDrawn(view, undefined, 1)).toBe(false);
  });

  test("around one note, only its notes are drawn", () => {
    expect(isDrawn(view, Uint8Array.from([1, 0, 0]), 2)).toBe(false);
    expect(isDrawn(view, Uint8Array.from([1, 0, 1]), 2)).toBe(true);
  });
});
