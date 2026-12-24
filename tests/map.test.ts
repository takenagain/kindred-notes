import { describe, expect, test } from "vitest";
import { neighbours } from "../src/map/neighbours";
import { findGroups, linksFrom, mergeSmall } from "../src/map/groups";
import { layout, random } from "../src/map/layout";
import { areApart, chooseColours, COLOURS, matchGroups } from "../src/map/colours";
import { Namer } from "../src/map/names";
import { buildMap } from "../src/map/build";
import { repoFile } from "./helpers";

const D = 256;

// Clusters of notes around random directions.
function clusters(sizes: number[], spread = 0.35, seed = 1): { vectors: Float32Array; truth: number[] } {
  const rnd = random(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const n = sizes.reduce((a, b) => a + b, 0);
  const vectors = new Float32Array(n * D);
  const truth: number[] = [];
  sizes.forEach((size, g) => {
    const centre = Array.from({ length: D }, gauss);
    for (let k = 0; k < size; k++) {
      const v = centre.map((c) => c + spread * gauss() * 2);
      const length = Math.hypot(...v);
      vectors.set(v.map((x) => x / length), truth.length * D);
      truth.push(g);
    }
  });
  return { vectors, truth };
}

// How many pairs of notes are together or apart in both groupings.
function agreement(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let same = 0;
  let all = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      all++;
      if ((a[i] === a[j]) === (b[i] === b[j])) same++;
    }
  }
  return same / all;
}

describe("neighbours", () => {
  test("the nearest of every note, best first, never the note itself", () => {
    const { vectors, truth } = clusters([20, 20]);
    const near = neighbours(vectors, 40, 5);
    for (let i = 0; i < 40; i++) {
      const mine = [...near.index.subarray(i * 5, i * 5 + 5)];
      const sims = [...near.similarity.subarray(i * 5, i * 5 + 5)];
      expect(mine).not.toContain(i);
      expect(mine.every((j) => truth[j] === truth[i])).toBe(true);
      expect(sims).toEqual([...sims].sort((a, b) => b - a));
    }
  });

  test("a vault with fewer notes than neighbours", () => {
    const { vectors } = clusters([3]);
    const near = neighbours(vectors, 3, 15);
    expect(near.k).toBe(2);
  });
});

describe("groups", () => {
  test("finds the clusters that are there", () => {
    const { vectors, truth } = clusters([60, 40, 25, 80]);
    const groups = findGroups(205, linksFrom(neighbours(vectors, 205, 15), 205), 1);
    expect(agreement(groups, truth)).toBeGreaterThan(0.95);
  });

  test("numbers them from the largest to the smallest, without gaps", () => {
    const { vectors } = clusters([10, 50, 30]);
    const groups = findGroups(90, linksFrom(neighbours(vectors, 90, 10), 90), 0.5);
    const sizes: number[] = [];
    groups.forEach((g) => (sizes[g] = (sizes[g] ?? 0) + 1));
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(sizes.every((s) => s > 0)).toBe(true);
  });

  test("tiny groups join the one they are linked to most", () => {
    const links = { a: Int32Array.of(0, 1, 2, 3, 4, 5), b: Int32Array.of(1, 2, 0, 4, 5, 3), weight: Float32Array.of(1, 1, 1, 1, 1, 1) };
    const joined = { a: Int32Array.of(...links.a, 6, 6), b: Int32Array.of(...links.b, 0, 3), weight: Float32Array.of(...links.weight, 0.9, 0.2) };
    expect([...mergeSmall(Int32Array.of(0, 0, 0, 1, 1, 1, 2), joined, 2)]).toEqual([0, 0, 0, 1, 1, 1, 0]);
  });

  test("notes without any link still get a group", () => {
    const none = { a: new Int32Array(), b: new Int32Array(), weight: new Float32Array() };
    expect(findGroups(3, none, 1)).toHaveLength(3);
  });
});

describe("layout", () => {
  test("puts linked notes near each other", () => {
    const { vectors, truth } = clusters([50, 50, 50]);
    const links = linksFrom(neighbours(vectors, 150, 10), 150);
    const rnd = random(3);
    const xy = layout(150, links, Float32Array.from({ length: 300 }, () => rnd() * 20 - 10), { epochs: 150, seed: 1, rate: 1 });
    let within = 0;
    let across = 0;
    let w = 0;
    let c = 0;
    for (let i = 0; i < 150; i++) {
      for (let j = i + 1; j < 150; j++) {
        const d = Math.hypot(xy[i * 2]! - xy[j * 2]!, xy[i * 2 + 1]! - xy[j * 2 + 1]!);
        if (truth[i] === truth[j]) [within, w] = [within + d, w + 1];
        else [across, c] = [across + d, c + 1];
      }
    }
    expect(across / c).toBeGreaterThan((within / w) * 2);
  });

  test("the same input gives the same picture", () => {
    const { vectors } = clusters([20, 20]);
    const links = linksFrom(neighbours(vectors, 40, 5), 40);
    const start = Float32Array.from({ length: 80 }, (_, i) => Math.sin(i) * 5);
    const options = { epochs: 50, seed: 7, rate: 1 };
    expect(layout(40, links, start, options)).toEqual(layout(40, links, start, options));
  });
});

describe("the whole map", () => {
  const { vectors, truth } = clusters([120, 80, 60, 40]);

  test("positions, groups and smaller groups for every note", () => {
    const map = buildMap({ count: 300, vectors, positions: null, unit: 0 });
    expect(agreement(map.groups, truth)).toBeGreaterThan(0.9);
    expect(map.positions).toHaveLength(600);
    expect(Math.min(...map.positions)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...map.positions)).toBeLessThanOrEqual(10_000);
    // A smaller group lies in one large group.
    const parent = new Map<number, number>();
    map.subgroups.forEach((s, i) => {
      if (parent.has(s)) expect(parent.get(s)).toBe(map.groups[i]);
      parent.set(s, map.groups[i]!);
    });
  });

  test("starting from the old picture, notes stay where they were", () => {
    const first = buildMap({ count: 300, vectors, positions: null, unit: 0 });
    const old = Float32Array.from(first.positions);
    old[10] = NaN;
    old[11] = NaN; // a new note
    const second = buildMap({ count: 300, vectors, positions: old, unit: first.unit });
    let moved = 0;
    for (let i = 0; i < 300; i++) if (i !== 5) moved += Math.hypot(second.positions[i * 2]! - old[i * 2]!, second.positions[i * 2 + 1]! - old[i * 2 + 1]!) / 299;
    expect(moved).toBeLessThan(1200);
    expect(Number.isFinite(second.positions[10]!)).toBe(true);
  });

  test("very small vaults", () => {
    for (const n of [0, 1, 2, 5]) {
      const small = buildMap({ count: n, vectors: vectors.slice(0, n * D), positions: null, unit: 0 });
      expect(small.positions).toHaveLength(n * 2);
      expect([...small.positions].every(Number.isFinite)).toBe(true);
    }
  });
});

describe("colours", () => {
  test("groups side by side get colours that are easy to tell apart", () => {
    const touching = Array.from({ length: 12 }, (_, i) => Array.from({ length: 12 }, (_, j) => (Math.abs(i - j) === 1 ? 1 : 0)));
    const colours = chooseColours(touching, []);
    for (let i = 1; i < 12; i++) expect(areApart(colours[i - 1]!, colours[i]!)).toBe(true);
  });

  test("a group keeps the colour it had", () => {
    const touching = [[0, 1], [1, 0]];
    expect(chooseColours(touching, [5, undefined])[0]).toBe(5);
  });

  test("a group is recognised by the notes it shares with an old one", () => {
    const old = new Map([["a", 0], ["b", 0], ["c", 1], ["d", 1]]);
    expect(matchGroups(["a", "b", "x", "c", "d"], [1, 1, 1, 0, 0], old)).toEqual([1, 0]);
  });
});

describe("names", () => {
  test("say what is common in the group and rare outside it", () => {
    const namer = new Namer([-1, -1]);
    for (let i = 0; i < 10; i++) {
      namer.add([0], `Sourdough ${i}`, "", `the starter needs flour and water, baking bread at home ${i}`);
      namer.add([1], `Marathon week ${i}`, "", `the long run and the training plan for running shoes ${i}`);
    }
    const [bread, run] = namer.names(2);
    expect(bread!.toLowerCase()).toContain("sourdough");
    expect(run!.toLowerCase()).toContain("marathon");
    expect(bread!.toLowerCase()).not.toMatch(/\bthe\b|marathon/);
  });

  test("keep the usual spelling and do not repeat a word", () => {
    const namer = new Namer([-1, -1]);
    for (let i = 0; i < 6; i++) {
      namer.add([0], "AI agents", "", "AI agents write code. AI agent");
      namer.add([1], "Garden", "", "soil and seeds");
    }
    const [name] = namer.names(2);
    expect(name).toContain("AI");
    expect(name!.toLowerCase().match(/agent/g)).toHaveLength(1);
  });

  test("a part of a group is named after what sets it apart inside the group", () => {
    const namer = new Namer([-1, -1, 0, 0]);
    for (let i = 0; i < 5; i++) {
      namer.add([0, 2], "Bread rye", "", "bread with rye");
      namer.add([0, 3], "Bread wheat", "", "bread with wheat");
      namer.add([1], "Garden", "", "soil");
    }
    const names = namer.names(1);
    expect(names[0]).toBe("Bread");
    expect(names[2]).toMatch(/rye/i);
    expect(names[3]).toMatch(/wheat/i);
  });

  test("can come from the two folders closest to the notes, without years, months and hyphens", () => {
    const namer = new Namer([-1, -1, -1]);
    for (let i = 0; i < 6; i++) {
      namer.add([0], `2026-03-0${i + 1}`, "diary/2026/03-March", `thing${i}`);
      namer.add([1], `Pasta ${i}`, "home/kitchen/meal-prep", `stuff${i}`);
      namer.add([2], `Tool ${i}`, "home/garage", `other${i}`);
    }
    const [diary, meals, garage] = namer.names(3);
    expect(diary).toBe("Diary");
    expect(meals!.toLowerCase()).toContain("meal prep");
    expect(meals!.toLowerCase()).not.toContain("home");
    expect(garage!.toLowerCase()).toContain("garage");
  });

  test("use the form that most notes have, not the one repeated most in a single note", () => {
    const namer = new Namer([-1, -1]);
    for (let i = 0; i < 6; i++) {
      namer.add([0], "", "reading", i === 0 ? "read read read read read read read read read read read read read read read read read read read" : "");
      namer.add([1], "Garden", "", "soil");
    }
    expect(namer.names(1)[0]).toBe("Reading");
  });

  test("leave out further words that say much less than the first", () => {
    const namer = new Namer([-1, -1]);
    for (let i = 0; i < 20; i++) {
      namer.add([0], "Sourdough", "", i < 2 ? "umbrella" : "");
      namer.add([1], "Garden", "", "soil");
    }
    expect(namer.names(3)[0]).toBe("Sourdough");
  });

  test("groups without words, or with the same words, still get different names", () => {
    const namer = new Namer([-1, -1]);
    namer.add([0], "", "", "");
    namer.add([1], "2026-12-24", "", "");
    expect(new Set(namer.names(2)).size).toBe(2);
    expect(namer.names(2).every((n) => n.length > 0)).toBe(true);
  });
});

test("the style sheet has a colour for every group in both themes", () => {
  const css = repoFile("styles.css").toString();
  for (let i = 0; i < COLOURS; i++) expect(css.match(new RegExp(`--kindred-${i}: #[0-9a-f]{6};`, "g"))).toHaveLength(2);
});
