// Places the notes of the small graph around the open one, and their titles where there is room.

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  width: number;
  height: number;
}

export interface Label extends Point {
  side: "below" | "above" | "right" | "left";
}

const EDGE = 14; // room for a dot at the border
const APART = 18; // between two dots
const LINE = 13; // height of a title

const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));

// Nearer to the middle means more similar to the open note. Notes that are like each other sit side by side on the round.
export function arrange(scores: number[], similarity: (i: number, j: number) => number, box: Box): Point[] {
  const count = scores.length;
  if (count === 0) return [];
  const centre = { x: box.width / 2, y: box.height / 2 };
  const reach = { x: box.width / 2 - EDGE, y: box.height / 2 - EDGE };
  const [high, low] = [Math.max(...scores), Math.min(...scores)];

  // Go from each note to the most similar one that is left.
  const round = [0];
  const left = new Set(scores.keys());
  left.delete(0);
  while (left.size > 0) {
    const last = round[round.length - 1]!;
    let next = -1;
    for (const i of left) if (next < 0 || similarity(last, i) > similarity(last, next)) next = i;
    round.push(next);
    left.delete(next);
  }
  const gaps = round.map((i, at) => 0.35 + 1 - clamp(similarity(i, round[(at + 1) % count]!), 0, 1));
  const total = gaps.reduce((a, b) => a + b, 0);
  const points: Point[] = new Array<Point>(count);
  let angle = -Math.PI / 2;
  round.forEach((i, at) => {
    const far = 0.42 + 0.58 * ((high - scores[i]!) / (high - low || 1));
    points[i] = { x: centre.x + Math.cos(angle) * reach.x * far, y: centre.y + Math.sin(angle) * reach.y * far };
    angle += (gaps[at]! / total) * 2 * Math.PI;
  });

  const push = (a: Point, b: Point, distance: number, both: boolean): void => {
    const [dx, dy] = [b.x - a.x || 0.01, b.y - a.y || 0.01];
    const now = Math.hypot(dx, dy);
    if (now >= distance) return;
    const step = (distance - now) / (both ? 2 : 1) / now;
    b.x = clamp(b.x + dx * step, EDGE, box.width - EDGE);
    b.y = clamp(b.y + dy * step, EDGE, box.height - EDGE);
    if (!both) return;
    a.x = clamp(a.x - dx * step, EDGE, box.width - EDGE);
    a.y = clamp(a.y - dy * step, EDGE, box.height - EDGE);
  };
  for (let n = 0; n < 80; n++) {
    for (let i = 0; i < count; i++) {
      push(centre, points[i]!, APART * 1.6, false);
      for (let j = i + 1; j < count; j++) push(points[i]!, points[j]!, APART, true);
    }
  }
  return points;
}

// A title goes below its dot, or above, right or left of it, wherever it covers nothing. Otherwise it is left out.
export function placeLabels(points: Point[], widths: number[], box: Box, centre: Point): (Label | undefined)[] {
  interface Area {
    left: number;
    right: number;
    top: number;
    bottom: number;
  }
  const around = (x: number, y: number, w: number, h: number): Area => ({ left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 });
  const hit = (a: Area, b: Area): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const taken: Area[] = [around(centre.x, centre.y, 24, 24), ...points.map((p) => around(p.x, p.y, 18, 12))];
  return points.map((p, i) => {
    const w = widths[i]!;
    const options: Label[] = [
      { side: "below", x: p.x, y: p.y + 14 },
      { side: "above", x: p.x, y: p.y - 14 },
      { side: "right", x: p.x + 10 + w / 2, y: p.y },
      { side: "left", x: p.x - 10 - w / 2, y: p.y },
    ];
    for (const option of options) {
      if (option.side === "below" || option.side === "above") option.x = clamp(p.x, w / 2 + 2, Math.max(w / 2 + 2, box.width - w / 2 - 2));
      const area = around(option.x, option.y, w, LINE);
      if (area.left < 0 || area.right > box.width || area.top < 0 || area.bottom > box.height) continue;
      if (taken.some((t) => hit(area, t))) continue;
      taken.push(area);
      return option;
    }
    return undefined;
  });
}

export function shorten(title: string, longest: number): string {
  if (title.length <= longest) return title;
  const cut = title.slice(0, longest);
  const space = cut.lastIndexOf(" ");
  return `${space > longest / 2 ? cut.slice(0, space) : title.slice(0, longest - 1).replace(/[\ud800-\udbff]$/, "")}…`;
}
