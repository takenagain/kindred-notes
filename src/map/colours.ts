// Colours of the groups. Eight hues, checked for colour-blind readers in the light and in the dark theme. Not every pair
// of them is easy to tell apart, so groups that lie side by side get a pair that is. A group's name is on the map too.

const PAIRS = [
  [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 7], [1, 2], [1, 6], [2, 3], [2, 6], [3, 4], [3, 6], [4, 5], [4, 6], [5, 6], [6, 7],
];
const WEAK_PAIRS = [[1, 4], [2, 7], [3, 7]];

const has = (pairs: number[][], a: number, b: number): boolean => pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

export const COLOURS = 8; // blue, orange, aqua, yellow, magenta, green, violet, red: the values are in styles.css

export const areApart = (a: number, b: number): boolean => has(PAIRS, a, b);

// touching[i][j]: how much groups i and j lie side by side. before[i]: the colour the group had, if it is an old one.
export function chooseColours(touching: number[][], before: (number | undefined)[]): number[] {
  const count = touching.length;
  const colours: number[] = [];
  const used = new Array<number>(COLOURS).fill(0);
  const cost = (group: number, colour: number): number => {
    let sum = used[colour]! * 5 + colour * 0.001;
    for (let other = 0; other < count; other++) {
      const c = colours[other];
      if (c === undefined || !touching[group]![other]) continue;
      sum += touching[group]![other]! * (c === colour ? 20 : areApart(c, colour) ? 0 : has(WEAK_PAIRS, c, colour) ? 2 : 6);
    }
    return sum;
  };
  const take = (group: number, colour: number): void => {
    colours[group] = colour;
    used[colour]!++;
  };
  for (let g = 0; g < count; g++) if (before[g] !== undefined) take(g, before[g]!);
  // The group with the most neighbours first: later it would have the least choice.
  const neighbours = touching.map((row) => row.reduce((a, b) => a + b, 0));
  for (const g of [...touching.keys()].sort((a, b) => neighbours[b]! - neighbours[a]!)) {
    if (colours[g] !== undefined) continue;
    let cheapest = 0;
    for (let c = 1; c < used.length; c++) if (cost(g, c) < cost(g, cheapest)) cheapest = c;
    take(g, cheapest);
  }
  return colours;
}

// Which old group is which new one? Pairs with the most notes in common first, every old group once.
export function matchGroups(paths: string[], groups: ArrayLike<number>, old: Map<string, number>): (number | undefined)[] {
  const common = new Map<string, number>();
  let count = 0;
  paths.forEach((path, i) => {
    count = Math.max(count, groups[i]! + 1);
    const before = old.get(path);
    if (before !== undefined) common.set(`${groups[i]!} ${before}`, (common.get(`${groups[i]!} ${before}`) ?? 0) + 1);
  });
  const result = new Array<number | undefined>(count).fill(undefined);
  const taken = new Set<number>();
  for (const [pair] of [...common].sort((a, b) => b[1] - a[1])) {
    const [now, before] = pair.split(" ").map(Number) as [number, number];
    if (result[now] !== undefined || taken.has(before)) continue;
    result[now] = before;
    taken.add(before);
  }
  return result;
}
