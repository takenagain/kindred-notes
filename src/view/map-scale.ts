// How big things are on the screen at a zoom. Zoom 1 is the whole map fitted to the screen; pure numbers, no canvas.

const DOT_MAX = 9; // pixels, before the size of the note and the option

// A dot grows slowly with the zoom, and stops growing at its largest size.
export function dotRadius(zoom: number, size: number, dots: number): number {
  return Math.min(DOT_MAX, 2.4 * zoom ** 0.45) * size * dots;
}

// Titles come earlier with a higher "titles" setting: each step is about 30 % less zoom.
const TITLES_AT = 7;
export function titlesFrom(titles: number): number {
  return TITLES_AT * 0.7 ** titles;
}

// Arrow heads are drawn from zoom 2, and are fully there from 3.5: before, the lines are too dense to read them.
const ARROWS_FROM = 2;
const ARROWS_FULL = 3.5;
export function arrowShare(zoom: number): number {
  return Math.max(0, Math.min(1, (zoom - ARROWS_FROM) / (ARROWS_FULL - ARROWS_FROM)));
}

// Lines get thinner as the map is zoomed out, but never thinner than a hair.
export function lineWidth(base: number, lines: number, zoom: number): number {
  return base * lines * Math.max(0.6, Math.min(1.6, zoom ** 0.3));
}
