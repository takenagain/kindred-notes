import { describe, expect, test } from "vitest";
import { arrange, placeLabels, shorten } from "../src/view/arrange";
import { between, Camera } from "../src/view/camera";
import { chooseNames, groupLabel } from "../src/view/names";
import { folderOf } from "../src/view/words";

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

  test("a title keeps its distance from the dots of other notes", () => {
    const [label] = placeLabels([{ x: 100, y: 100 }, { x: 151, y: 114 }], [90, 0], { width: 320, height: 240 }, { x: 300, y: 20 });
    expect(label!.side).not.toBe("below"); // it would end 1 pixel beside the other dot
  });

  test("long titles are cut at a word", () => {
    expect(shorten("Short", 20)).toBe("Short");
    expect(shorten("A very long title about sourdough bread", 20)).toBe("A very long title…");
    expect(shorten("Donaudampfschifffahrtsgesellschaft", 10)).toBe("Donaudamp…");
    expect(shorten("Sourdough🍞bread", 11)).toBe("Sourdough…"); // no half of an emoji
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

describe("moving the camera", () => {
  const square = { left: 0, top: 0, right: 1000, bottom: 1000 };

  test("half way between two views the centre and the size are in between, at the end it is there", () => {
    const camera = new Camera();
    camera.resize(500, 500);
    camera.fit(square);
    const from = camera.view;
    camera.show({ left: 100, top: 100, right: 200, bottom: 200 });
    const to = camera.view;
    camera.view = between(from, to, 0.5);
    expect(camera.view.scale).toBeGreaterThan(from.scale);
    expect(camera.view.scale).toBeLessThan(to.scale);
    camera.view = between(from, to, 1);
    expect(camera.toScreen(150, 150)).toEqual({ x: 250, y: 250 });
  });

  test("shows an area beside something that covers the left side", () => {
    const camera = new Camera();
    camera.resize(800, 500);
    camera.fit(square);
    camera.show({ left: 100, top: 100, right: 200, bottom: 200 }, { left: 300, right: 0, top: 0, bottom: 0 });
    expect(camera.toScreen(150, 150).x).toBeCloseTo(550, 6);
    expect(camera.toScreen(100, 150).x).toBeGreaterThan(300);
    expect(camera.toScreen(200, 150).x).toBeLessThan(800);
  });

  test("the first view keeps free room at the right too: the area is smaller and sits to the left", () => {
    const camera = new Camera();
    camera.resize(800, 500);
    camera.fit(square, { left: 0, right: 200, top: 0, bottom: 0 });
    expect(camera.toScreen(500, 500).x).toBeCloseTo(300, 6);
    expect(camera.toScreen(1000, 500).x).toBeLessThan(600);
  });

  test("shows an area between bars at the top and the bottom, from the first view on", () => {
    const camera = new Camera();
    camera.resize(400, 800);
    camera.fit({ left: 0, top: 0, right: 100, bottom: 1000 }, { left: 0, right: 0, top: 50, bottom: 150 });
    expect(camera.toScreen(50, 500).y).toBeCloseTo(350, 6);
    expect(camera.toScreen(50, 0).y).toBeGreaterThan(50);
    expect(camera.toScreen(50, 1000).y).toBeLessThan(650);
  });

  test("says which part of the map is on the screen", () => {
    const camera = new Camera();
    camera.resize(500, 500);
    camera.fit(square);
    camera.show({ left: 400, top: 400, right: 600, bottom: 600 });
    const { left, right } = camera.visible();
    expect(left).toBeLessThan(400);
    expect(right).toBeGreaterThan(600);
    expect(right - left).toBeLessThan(300);
  });
});

describe("names on the map", () => {
  const box = { width: 300, height: 200 };
  const name = (text: string, x: number, y: number, must = false) => ({ text, x, y, width: 60, height: 14, must });

  test("the first ones win, later ones that would cover them are left out", () => {
    const shown = chooseNames([name("a", 100, 100), name("b", 110, 104), name("c", 200, 100)], box);
    expect(shown.map((n) => n.text)).toEqual(["a", "c"]);
  });

  test("names that must be shown move out of the way", () => {
    const shown = chooseNames([name("a", 100, 100, true), name("b", 110, 104, true)], box);
    expect(shown.map((n) => n.text)).toEqual(["a", "b"]);
    expect(Math.abs(shown[0]!.y - shown[1]!.y)).toBeGreaterThanOrEqual(14);
  });

  test("no name is cut off at the edge, whether it must be shown or not", () => {
    const [shown] = chooseNames([name("edge", 5, 100)], box);
    expect(shown!.x).toBeGreaterThanOrEqual(30);
    expect(chooseNames([name("outside", -5, 100)], box)).toEqual([]);
  });

  test("names stay inside the picture, and those far outside are not drawn", () => {
    const shown = chooseNames([name("edge", 5, 100, true), name("outside", 900, 100, true)], box);
    expect(shown.map((n) => n.text)).toEqual(["edge"]);
    expect(shown[0]!.x).toBeGreaterThanOrEqual(30);
  });
});

describe("the name of a group", () => {
  test("is one word while the whole map is as narrow as a phone", () => {
    expect(groupLabel("Kubernetes, Docker, proxmox", 390)).toBe("Kubernetes");
    expect(groupLabel("Kubernetes, Docker, proxmox", 800)).toBe("Kubernetes, Docker, proxmox");
    expect(groupLabel("Garden tools", 390)).toBe("Garden tools");
  });
});

describe("the folder of a note", () => {
  test("is written with its last two names, which say the most", () => {
    expect(folderOf("a.md")).toBe("");
    expect(folderOf("food/a.md")).toBe("food");
    expect(folderOf("food/recipes/a.md")).toBe("food / recipes");
    expect(folderOf("work/tools/containers/linux/a.md")).toBe("… / containers / linux");
  });
});
