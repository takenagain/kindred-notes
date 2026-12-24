// Places linked notes near each other and all others apart, in the way UMAP does it: many small steps, each pulling one
// linked pair together and pushing a few random notes away.
import type { Links } from "./groups";

const SPREAD = 1.2; // larger: notes of a group lie closer together
const PUSHES = 5;
const LONGEST_STEP = 4;

// Numbers from 0 to 1, always the same for the same seed (mulberry32).
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const limit = (x: number): number => (x > LONGEST_STEP ? LONGEST_STEP : x < -LONGEST_STEP ? -LONGEST_STEP : x);

export function layout(count: number, links: Links, start: Float32Array, options: { epochs: number; seed: number; rate: number }): Float32Array {
  const xy = Float32Array.from(start);
  const rnd = random(options.seed);
  const top = links.weight.reduce((a, b) => Math.max(a, b), 0);
  const every = links.weight.map((w) => top / w); // a strong link pulls in every round, a weak one now and then
  const due = every.map((e) => e * rnd());

  const step = (head: number, tail: number, rate: number): void => {
    let dx = xy[head]! - xy[tail]!;
    let dy = xy[head + 1]! - xy[tail + 1]!;
    const pull = (-2 * SPREAD) / (1 + SPREAD * (dx * dx + dy * dy));
    const px = limit(pull * dx) * rate;
    const py = limit(pull * dy) * rate;
    xy[head]! += px;
    xy[head + 1]! += py;
    xy[tail]! -= px;
    xy[tail + 1]! -= py;
    for (let n = 0; n < PUSHES; n++) {
      const other = Math.floor(rnd() * count) * 2;
      if (other === head) continue;
      dx = xy[head]! - xy[other]!;
      dy = xy[head + 1]! - xy[other + 1]!;
      const square = dx * dx + dy * dy;
      const push = 2 / ((0.001 + square) * (1 + SPREAD * square));
      xy[head]! += limit(push * dx) * rate;
      xy[head + 1]! += limit(push * dy) * rate;
    }
  };

  for (let epoch = 0; epoch < options.epochs; epoch++) {
    const rate = options.rate * (1 - epoch / options.epochs);
    for (let l = 0; l < every.length; l++) {
      if (due[l]! > epoch) continue;
      due[l]! += every[l]!;
      const a = links.a[l]! * 2;
      const b = links.b[l]! * 2;
      step(a, b, rate);
      step(b, a, rate);
    }
  }
  return xy;
}
