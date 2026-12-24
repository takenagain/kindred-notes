// Chooses which names can be written on the map without covering each other.
import type { Box } from "./arrange";

export interface Name {
  text: string;
  x: number; // middle of the text
  y: number;
  width: number;
  height: number;
  must: boolean; // move it up or down rather than leave it out
}

const GAP = 3;
const MOVES = [0, 1, -1, 2, -2, 3, -3]; // in heights

// The names that come first win.
export function chooseNames<T extends Name>(names: T[], box: Box): T[] {
  const shown: T[] = [];
  for (const name of names) {
    const outside = name.must ? name.width / 2 : 0;
    if (name.x < -outside || name.x > box.width + outside || name.y < 0 || name.y > box.height) continue;
    const half = name.width / 2 + GAP;
    const x = Math.max(half, Math.min(box.width - half, name.x));
    for (const move of name.must ? MOVES : [0]) {
      const y = name.y + move * (name.height + GAP);
      if (shown.some((s) => Math.abs(s.x - x) < (s.width + name.width) / 2 + GAP && Math.abs(s.y - y) < (s.height + name.height) / 2 + GAP / 2)) continue;
      shown.push({ ...name, x, y });
      break;
    }
  }
  return shown;
}
