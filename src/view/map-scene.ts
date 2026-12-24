// Small answers about the scene of the Topics page: which notes are in a mask, what a hovered note is joined to, the
// area that holds some notes. Pure: no canvas, no Obsidian.
import { neighbours, surroundings, type Colouring, type Graph, type Kind, type View } from "./graph-model";
import type { Area } from "./camera";
import type { GraphOptions } from "../settings-data";
import type { CurrentMap } from "../map/map-maker";
import { groupsWithDots } from "./drawn";
import type { Scene } from "./map-picture";

export const FAR_AWAY = 0.03; // share of a group's notes that may lie far from the rest, on each side
export const WHOLE: Area = { left: 0, top: 0, right: 10_000, bottom: 10_000 };
const NEIGHBOURS = 12; // titles shown for the neighbours of the hovered note

export function maskOf(count: number, nodes: ArrayLike<number>): Uint8Array {
  const mask = new Uint8Array(count);
  for (let i = 0; i < nodes.length; i++) mask[nodes[i]!] = 1;
  return mask;
}

export function listOf(mask: Uint8Array): number[] {
  const out: number[] = [];
  mask.forEach((v, i) => v && out.push(i));
  return out;
}

// The notes on the screen that are in one legend entry.
export function entryMask(graph: Graph, view: View, colours: Colouring, entry: number): Uint8Array {
  const mask = new Uint8Array(graph.count);
  const entryOf = graph.entryOf[colours];
  for (const node of view.dots) if (entryOf[node] === entry) mask[node] = 1;
  return mask;
}

// The notes around a note over the lines on screen: the note first, then its steps.
export function surroundMask(graph: Graph, view: View, node: number, options: Pick<GraphOptions, "steps" | "incoming" | "outgoing">): Uint8Array {
  return maskOf(graph.count, surroundings(graph, view, node, options));
}

// Titles for the hovered note: the notes it links to, the notes that link to it and the similar ones, nearest first,
// the kinds taking turns.
export function neighbourTitles(graph: Graph, view: View, node: number): number[] {
  const [x, y] = [view.x[node]!, view.y[node]!];
  const lists = (["out", "in", "similar"] as Kind[]).map((kind) =>
    Array.from(neighbours(graph, view, node, kind)).sort((a, b) => Math.hypot(view.x[a]! - x, view.y[a]! - y) - Math.hypot(view.x[b]! - x, view.y[b]! - y)),
  );
  const out: number[] = [];
  for (let i = 0; out.length < NEIGHBOURS && lists.some((list) => i < list.length); i++) {
    for (const list of lists) if (i < list.length && out.length < NEIGHBOURS) out.push(list[i]!);
  }
  return out;
}

// The area that holds the given notes, with the outermost share on each side left out.
export function areaOf(view: View, nodes: ArrayLike<number>, skip = 0): Area {
  if (nodes.length === 0) return WHOLE;
  const range = (values: number[]): [number, number] => {
    values.sort((a, b) => a - b);
    const cut = Math.floor(values.length * skip);
    return [values[cut]!, values[values.length - 1 - cut]!];
  };
  const [left, right] = range(Array.from(nodes, (n) => view.x[n]!));
  const [top, bottom] = range(Array.from(nodes, (n) => view.y[n]!));
  return { left: left - 200, right: right + 200, top: top - 200, bottom: bottom + 200 };
}

// The state of the page as the picture needs it, for a map that is made and its table: nothing lit yet.
export function sceneOf(map: CurrentMap, graph: Graph, view: View, options: GraphOptions): Scene {
  const groupsShown = groupsWithDots(map.notes, view.dots, graph.mapCount, map.groups.length);
  return { graph, view, options, groups: map.groups, groupsShown, pick: -1, hover: -1, strong: undefined, near: [], open: -1, lit: undefined, focus: undefined, named: [] };
}

// The area that a legend entry covers: its shown notes, far-away ones left out. The whole map when none of them is shown.
export function entryViewArea(graph: Graph, view: View, colours: Colouring, entry: number): Area {
  const entryOf = graph.entryOf[colours];
  const dots: number[] = [];
  for (const node of view.dots) if (entryOf[node] === entry && node < graph.mapCount) dots.push(node);
  return dots.length > 0 ? areaOf(view, dots, FAR_AWAY) : WHOLE;
}

// The hovered note of the picture, undefined for none: its neighbours and lines stay strong, the others step back.
export function lightHover(scene: Scene, node: number | undefined): void {
  const { graph, view } = scene;
  scene.hover = node !== undefined && view.shown[node] ? node : -1;
  scene.strong = undefined;
  scene.near = [];
  if (scene.hover < 0) return;
  const strong = new Uint8Array(graph.count);
  strong[scene.hover] = 1;
  scene.near = neighbourTitles(graph, view, scene.hover);
  for (const n of scene.near) strong[n] = 1;
  scene.strong = strong;
}
