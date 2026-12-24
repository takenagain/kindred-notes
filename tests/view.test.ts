import { describe, expect, test } from "vitest";
import { arrange, placeLabels, shorten } from "../src/view/arrange";
import { Camera } from "../src/view/camera";

const scores = [0.8, 0.75, 0.7, 0.6, 0.55, 0.5, 0.45, 0.4];
const alike = (i: number, j: number) => (i % 2 === j % 2 ? 0.9 : 0.1);

describe("the small graph", () => {
  const box = { width: 320, height: 240 };
  const spots = arrange(scores, alike, box);
  const centre = { x: box.width / 2, y: box.height / 2 };
  const distance = (p: { x: number; y: number }) => Math.hypot((p.x - centre.x) / box.width, (p.y - centre.y) / box.height);

  test("the more similar a note, the nearer it is to the middle", () => {
    expect(distance(spots[0]!)).toBeLessThan(distance(spots[7]!));
  });

  test("everything stays inside, nothing overlaps", () => {
    for (const [i, a] of spots.entries()) {
      expect(a.x).toBeGreaterThan(5);
      expect(a.x).toBeLessThan(box.width - 5);
      expect(a.y).toBeGreaterThan(5);
      expect(a.y).toBeLessThan(box.height - 5);
      for (const b of spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(12);
    }
  });

  test("works with one note and with many", () => {
    expect(arrange([0.5], () => 0, box)).toHaveLength(1);
    expect(arrange(Array.from({ length: 50 }, (_, i) => 1 - i / 100), () => 0.5, box).every((p) => Number.isFinite(p.x + p.y))).toBe(true);
  });

  test("labels never cover each other, the best notes get theirs first", () => {
    const labels = placeLabels(spots, spots.map(() => 90), box, centre);
    expect(labels[0]).toBeDefined();
    const shown = labels.filter((l) => l !== undefined);
    for (const [i, a] of shown.entries()) {
      for (const b of shown.slice(i + 1)) {
        const apart = Math.abs(a.x - b.x) >= 90 || Math.abs(a.y - b.y) >= 11;
        expect(apart).toBe(true);
      }
    }
  });

  test("long titles are cut at a word", () => {
    expect(shorten("Short", 20)).toBe("Short");
    expect(shorten("A very long title about sourdough bread", 20)).toBe("A very long title…");
    expect(shorten("Donaudampfschifffahrtsgesellschaft", 10)).toBe("Donaudamp…");
  });
});

describe("the camera of the map", () => {
  test("shows everything at first, with a margin", () => {
    const camera = new Camera();
    camera.resize(800, 600);
    camera.fit({ left: 0, top: 0, right: 10_000, bottom: 10_000 });
    const a = camera.toScreen(0, 0);
    const b = camera.toScreen(10_000, 10_000);
    expect(a.y).toBeGreaterThan(0);
    expect(b.y).toBeLessThan(600);
    expect((a.x + b.x) / 2).toBeCloseTo(400, 3);
  });

  test("zooming keeps the point under the pointer where it is", () => {
    const camera = new Camera();
    camera.resize(800, 600);
    camera.fit({ left: 0, top: 0, right: 10_000, bottom: 10_000 });
    const before = camera.toWorld(200, 100);
    camera.zoomAt(200, 100, 3);
    const after = camera.toWorld(200, 100);
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.y).toBeCloseTo(before.y, 3);
  });

  test("zoom has limits, and the map cannot be pushed out of sight", () => {
    const camera = new Camera();
    camera.resize(800, 600);
    camera.fit({ left: 0, top: 0, right: 10_000, bottom: 10_000 });
    for (let i = 0; i < 100; i++) camera.zoomAt(400, 300, 0.5);
    expect(camera.zoom).toBeGreaterThanOrEqual(0.5);
    for (let i = 0; i < 100; i++) camera.zoomAt(400, 300, 2);
    expect(camera.zoom).toBeLessThanOrEqual(60);
    camera.pan(1e9, 1e9);
    const middle = camera.toWorld(400, 300);
    expect(middle.x).toBeGreaterThanOrEqual(0);
    expect(middle.y).toBeGreaterThanOrEqual(0);
  });
});
