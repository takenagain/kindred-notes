import { describe, expect, test } from "vitest";
import { pageStateOf } from "../src/view/map-state";

describe("the state of the Topics page in the layout", () => {
  test("keeps the place, the surroundings and the question", () => {
    expect(pageStateOf({ camera: { x: 10, y: -4, scale: 0.5 }, surround: "a/B.md", question: "bread" })).toEqual({
      camera: { x: 10, y: -4, scale: 0.5 },
      surround: "a/B.md",
      question: "bread",
    });
  });

  test("nothing saved gives nothing", () => {
    expect(pageStateOf(undefined)).toEqual({});
    expect(pageStateOf(null)).toEqual({});
    expect(pageStateOf("camera")).toEqual({});
    expect(pageStateOf({})).toEqual({});
  });

  test("a damaged place is left out", () => {
    expect(pageStateOf({ camera: { x: 1, y: 2, scale: 0 } }).camera).toBeUndefined();
    expect(pageStateOf({ camera: { x: "1", y: 2, scale: 1 } }).camera).toBeUndefined();
    expect(pageStateOf({ camera: { x: 1, y: Number.NaN, scale: 1 } }).camera).toBeUndefined();
    expect(pageStateOf({ camera: { x: 1, y: 2 } }).camera).toBeUndefined();
  });

  test("an empty or wrong text is left out", () => {
    expect(pageStateOf({ surround: "", question: "" })).toEqual({});
    expect(pageStateOf({ surround: 3, question: ["x"] })).toEqual({});
  });
});
