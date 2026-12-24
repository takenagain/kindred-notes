// The lines between notes on the Topics page: links with arrow heads, and similar notes. Drawn in a few batches, one per
// style, so that some thousands of lines cost a few milliseconds per frame.
import type { GraphOptions } from "../settings-data";
import type { Camera } from "./camera";
import { BACK, FORWARD, SIMILAR, type View } from "./graph-model";
import { arrowShare, lineWidth } from "./map-scale";
import type { Style } from "./map-style";

export interface LineScene {
  view: View;
  options: GraphOptions;
  hover: number; // the hovered note, -1 for none
  lit: Uint8Array | undefined; // a search or a legend entry: lines between other notes step back
  focus: Uint8Array | undefined; // surroundings: only lines between these notes
  radius(node: number): number; // on the screen, of the dot
}

// Shared with the key of the options, which draws the same kinds of lines. A link is Obsidian's own graph line at full
// strength (its colour is --graph-line); similar notes are weaker, so that links stay the lines to follow.
export const LINK_ALPHA = 1;
export const SIMILAR_ALPHA = 0.45;
export const LINK_WIDTH = 1;
export const SIMILAR_WIDTH = 0.6;
export const HEAD_HALF_WIDTH = 0.45; // half the width of an arrow head, in its lengths

const FADED_ALPHA = 0.1; // lines between notes that step back
const STRONG_WIDTH = 1.5;
const ARROW = 6; // length of an arrow head, in pixels at a width of 1

// How long an arrow head is at a thickness of the lines (the option "Line thickness").
export function headSize(lines: number): number {
  return ARROW * Math.max(0.7, lines);
}

// Batches: a style for lines, and one for arrow heads per style. Kept apart so that each one is one stroke or fill.
type Stroke = "link" | "similar" | "faded" | "out" | "in" | "near";
type Head = "link" | "out" | "in";

export function drawLines(c: CanvasRenderingContext2D, camera: Camera, scene: LineScene, style: Style): void {
  const { view, options, hover, lit, focus } = scene;
  const { width, height } = camera;
  const strokes = new Map<Stroke, Path2D>();
  const heads = new Map<Head, Path2D>();
  const share = options.arrows ? arrowShare(camera.zoom) : 0;
  const pathOf = <K>(map: Map<K, Path2D>, key: K): Path2D => {
    let path = map.get(key);
    if (!path) map.set(key, (path = new Path2D()));
    return path;
  };

  for (let i = 0; i < view.lineA.length; i++) {
    const a = view.lineA[i]!;
    const b = view.lineB[i]!;
    if (focus && !(focus[a] && focus[b])) continue;
    const p = camera.toScreen(view.x[a]!, view.y[a]!);
    const q = camera.toScreen(view.x[b]!, view.y[b]!);
    if (Math.max(p.x, q.x) < -10 || Math.min(p.x, q.x) > width + 10 || Math.max(p.y, q.y) < -10 || Math.min(p.y, q.y) > height + 10) continue;

    const flags = view.lineFlags[i]!;
    const similar = (flags & SIMILAR) !== 0;
    const touching = hover >= 0 && (a === hover || b === hover);
    const faded = (hover >= 0 && !touching) || (lit !== undefined && !(lit[a] && lit[b]));
    let stroke: Stroke;
    if (faded) stroke = "faded";
    else if (touching) stroke = similar ? "near" : leavesHover(hover, a, flags) ? "out" : "in";
    else stroke = similar ? "similar" : "link";
    addSegment(pathOf(strokes, stroke), p.x, p.y, q.x, q.y);

    if (similar || !options.arrows || faded) continue;
    // A head at the note that is linked to, when the line is drawn on the way to it.
    const heading = (flags & FORWARD) !== 0;
    const backing = (flags & BACK) !== 0;
    if (touching) {
      if (heading) addHead(pathOf(heads, hover === b ? "in" : "out"), p, q, b, scene);
      if (backing) addHead(pathOf(heads, hover === a ? "in" : "out"), q, p, a, scene);
    } else if (share > 0) {
      if (heading) addHead(pathOf(heads, "link"), p, q, b, scene);
      if (backing) addHead(pathOf(heads, "link"), q, p, a, scene);
    }
  }

  const width1 = lineWidth(LINK_WIDTH, options.lines, camera.zoom);
  const strokeStyle: Record<Stroke, { colour: string; alpha: number; width: number; dash?: number[] }> = {
    link: { colour: style.faint, alpha: LINK_ALPHA, width: width1 },
    similar: { colour: style.faint, alpha: SIMILAR_ALPHA, width: lineWidth(SIMILAR_WIDTH, options.lines, camera.zoom) },
    faded: { colour: style.faint, alpha: FADED_ALPHA, width: width1 },
    out: { colour: style.accent, alpha: 0.9, width: lineWidth(STRONG_WIDTH, options.lines, camera.zoom) },
    in: { colour: style.text, alpha: 0.75, width: lineWidth(STRONG_WIDTH, options.lines, camera.zoom) },
    near: { colour: style.muted, alpha: 0.8, width: lineWidth(STRONG_WIDTH * 0.8, options.lines, camera.zoom), dash: [4, 3] },
  };
  for (const [key, path] of strokes) {
    const s = strokeStyle[key];
    c.save();
    c.strokeStyle = s.colour;
    c.globalAlpha = s.alpha;
    c.lineWidth = s.width;
    c.setLineDash(s.dash ?? []);
    c.stroke(path);
    c.restore();
  }
  const headColour: Record<Head, { colour: string; alpha: number }> = {
    link: { colour: style.faint, alpha: LINK_ALPHA * share },
    out: { colour: style.accent, alpha: 0.9 },
    in: { colour: style.text, alpha: 0.75 },
  };
  for (const [key, path] of heads) {
    const s = headColour[key];
    c.save();
    c.fillStyle = s.colour;
    c.globalAlpha = s.alpha;
    c.fill(path);
    c.restore();
  }
}

// A line that touches the hovered note leaves it when the link goes out from there.
function leavesHover(hover: number, a: number, flags: number): boolean {
  return hover === a ? (flags & FORWARD) !== 0 : (flags & BACK) !== 0;
}

function addSegment(path: Path2D, x1: number, y1: number, x2: number, y2: number): void {
  path.moveTo(x1, y1);
  path.lineTo(x2, y2);
}

// A head at the end q of the line p-q, just outside the dot of the note that it points to (node `to`).
function addHead(path: Path2D, p: { x: number; y: number }, q: { x: number; y: number }, to: number, scene: LineScene): void {
  const length = Math.hypot(q.x - p.x, q.y - p.y);
  if (length < 1) return;
  const [ux, uy] = [(q.x - p.x) / length, (q.y - p.y) / length];
  const tip = scene.radius(to) + 1;
  const [tx, ty] = [q.x - ux * tip, q.y - uy * tip];
  const size = headSize(scene.options.lines);
  const [bx, by] = [tx - ux * size, ty - uy * size];
  const [nx, ny] = [-uy * size * HEAD_HALF_WIDTH, ux * size * HEAD_HALF_WIDTH];
  // No closePath: fill closes the triangle itself, and closePath alone cost most of a frame with every head.
  path.moveTo(tx, ty);
  path.lineTo(bx + nx, by + ny);
  path.lineTo(bx - nx, by - ny);
}
