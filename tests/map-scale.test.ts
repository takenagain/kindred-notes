import { describe, expect, test } from "vitest";
import { arrowShare, dotRadius, lineWidth, titlesFrom } from "../src/view/map-scale";

describe("dot size", () => {
  test("grows with the zoom, slowly", () => {
    expect(dotRadius(2, 1, 1)).toBeGreaterThan(dotRadius(1, 1, 1));
    expect(dotRadius(4, 1, 1) / dotRadius(2, 1, 1)).toBeLessThan(2);
  });

  test("stops at nine pixels times the size and the option", () => {
    expect(dotRadius(1000, 1, 1)).toBe(9);
    expect(dotRadius(1000, 2, 1)).toBe(18);
    expect(dotRadius(1000, 1, 3)).toBe(27);
  });

  test("the option and the size of the note scale it in proportion", () => {
    expect(dotRadius(1.5, 2, 1)).toBeCloseTo(2 * dotRadius(1.5, 1, 1), 10);
    expect(dotRadius(1.5, 1, 0.5)).toBeCloseTo(0.5 * dotRadius(1.5, 1, 1), 10);
  });
});

describe("titles", () => {
  test("the standard setting comes at zoom 7", () => {
    expect(titlesFrom(0)).toBe(7);
  });

  test("a higher setting brings the titles earlier, a lower one later", () => {
    expect(titlesFrom(3)).toBeLessThan(titlesFrom(2));
    expect(titlesFrom(2)).toBeLessThan(titlesFrom(0));
    expect(titlesFrom(-3)).toBeGreaterThan(titlesFrom(0));
  });
});

describe("arrow heads", () => {
  test("none up to zoom 2", () => {
    expect(arrowShare(0.5)).toBe(0);
    expect(arrowShare(2)).toBe(0);
  });

  test("fully there from zoom 3.5", () => {
    expect(arrowShare(3.5)).toBe(1);
    expect(arrowShare(10)).toBe(1);
  });

  test("fade in between", () => {
    expect(arrowShare(2.75)).toBeCloseTo(0.5, 10);
  });
});

describe("line width", () => {
  test("the base width at zoom 1 with the standard option", () => {
    expect(lineWidth(1, 1, 1)).toBe(1);
  });

  test("never thinner than 60 % of the base, never thicker than 160 %", () => {
    expect(lineWidth(1, 1, 0.0001)).toBeCloseTo(0.6, 10);
    expect(lineWidth(1, 1, 1000)).toBeCloseTo(1.6, 10);
  });

  test("the option scales it", () => {
    expect(lineWidth(1.5, 2, 1)).toBeCloseTo(3, 10);
  });
});
