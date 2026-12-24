// Draws the Topics page on a canvas: the lines, the dots, and the names of groups and notes.
import type { StoredGroup } from "../map/types";
import type { GraphOptions } from "../settings-data";
import { shorten } from "./arrange";
import type { Camera } from "./camera";
import { colourOf, type Graph, type View } from "./graph-model";
import { isDrawn } from "./drawn";
import { chooseNames, groupLabel, type Name } from "./names";
import { drawLines } from "./map-lines";
import { dotRadius, titlesFrom } from "./map-scale";
import { readStyle, type Style } from "./map-style";

export interface Scene {
  graph: Graph;
  view: View;
  options: GraphOptions;
  groups: StoredGroup[]; // the groups of the map, with the places of their names
  groupsShown: Uint8Array; // per group, 1 when one of its notes has a dot: only those get a name
  pick: number; // a group picked in the legend, -1 for none
  hover: number; // the note under the mouse or tapped, -1 for none
  strong: Uint8Array | undefined; // the hovered note and its neighbours: the rest steps back
  near: number[]; // the neighbours of the hovered note, whose titles show
  open: number; // the note that is open, -1 for none
  lit: Uint8Array | undefined; // search results or a legend entry: the others step back
  focus: Uint8Array | undefined; // surroundings: only these notes are drawn
  named: number[]; // search results: their titles show at any size
}

const SMALLER_GROUPS_FROM = 2; // zoom from which the smaller groups have names
const LARGE_GROUPS_TO = 3.2;
const MOST_TITLES = 60;
const LONGEST_TITLE = 30;
const DIM = 0.16; // dots that step back
const GAP = 1.2; // pixels of background between dots, and the ring of a note that is not on the map
const SHOWN_NEAR = 12;

export class MapPicture {
  private readonly context: CanvasRenderingContext2D;
  private readonly widths = new Map<string, number>();
  private style: Style | undefined;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d")!;
    this.readStyle();
  }

  // The theme's colours. Call it again when the theme changes. False if the plugin's own styles are not there yet.
  readStyle(): boolean {
    this.style = readStyle(this.canvas);
    this.widths.clear();
    return this.style !== undefined;
  }

  draw(camera: Camera, scene: Scene): void {
    const { context: c } = this;
    const style = this.style;
    const ratio = this.canvas.win.devicePixelRatio || 1;
    const [width, height] = [Math.round(camera.width * ratio), Math.round(camera.height * ratio)];
    if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, camera.width, camera.height);
    if (!style) return;

    const radiusOf = (node: number): number => dotRadius(camera.zoom, scene.graph.size[node]!, scene.options.dots);
    const dots = this.placed(camera, scene, radiusOf);
    drawLines(c, camera, { view: scene.view, options: scene.options, hover: scene.hover, lit: scene.lit, focus: scene.focus, radius: radiusOf }, style);

    const fade = (node: number): boolean => (scene.lit !== undefined && !scene.lit[node]) || (scene.strong !== undefined && !scene.strong[node]);
    this.drawDots(dots.filter((d) => fade(d.node)), scene, DIM);
    this.drawDots(dots.filter((d) => !fade(d.node)), scene, 1);
    // A ring goes only round a dot that is drawn: the open note may be hidden by the filter.
    if (scene.open >= 0 && isDrawn(scene.view, scene.focus, scene.open)) this.ring(camera, scene, scene.open, radiusOf(scene.open) + 4, style.accent, 2.5);
    if (scene.hover >= 0 && isDrawn(scene.view, scene.focus, scene.hover)) this.ring(camera, scene, scene.hover, radiusOf(scene.hover) + 2.5, style.text, 2);
    this.drawNames(camera, scene, dots, radiusOf);
  }

  // The dots on the screen, with their places, and only those that are drawn.
  private placed(camera: Camera, scene: Scene, radiusOf: (node: number) => number): { node: number; x: number; y: number; r: number }[] {
    const { view } = scene;
    const out: { node: number; x: number; y: number; r: number }[] = [];
    for (const node of view.dots) {
      if (scene.focus && !scene.focus[node]) continue;
      const p = camera.toScreen(view.x[node]!, view.y[node]!);
      if (p.x < -20 || p.y < -20 || p.x > camera.width + 20 || p.y > camera.height + 20) continue;
      out.push({ node, x: p.x, y: p.y, r: radiusOf(node) });
    }
    return out;
  }

  // Dots in one colour per batch. A note that is not on the map is a hollow ring.
  private drawDots(dots: { node: number; x: number; y: number; r: number }[], scene: Scene, alpha: number): void {
    const { context: c, style } = this;
    if (!style) return;
    const byColour = new Map<string, { x: number; y: number; r: number }[]>();
    const hollow: { x: number; y: number; r: number }[] = [];
    for (const d of dots) {
      if (d.node >= scene.graph.mapCount) {
        hollow.push(d);
        continue;
      }
      const colour = this.colourName(scene, d.node);
      const list = byColour.get(colour);
      if (list) list.push(d);
      else byColour.set(colour, [d]);
    }
    c.save();
    c.globalAlpha = alpha;
    // The gap between dots: the outline is drawn first, in the background colour, so the fill keeps its full size.
    c.lineWidth = GAP;
    c.strokeStyle = style.ground;
    for (const [colour, list] of byColour) {
      c.beginPath();
      for (const { x, y, r } of list) {
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, 2 * Math.PI);
      }
      c.stroke();
      c.fillStyle = colour;
      c.fill();
    }
    if (hollow.length > 0) {
      c.beginPath();
      for (const { x, y, r } of hollow) {
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, 2 * Math.PI);
      }
      c.fillStyle = style.ground;
      c.fill();
      c.strokeStyle = style.muted;
      c.lineWidth = GAP;
      c.stroke();
    }
    c.restore();
  }

  private colourName(scene: Scene, node: number): string {
    const style = this.style!;
    const colour = colourOf(scene.graph, node, scene.options.colours);
    return colour === undefined ? style.none : (style.colours[colour] ?? style.none);
  }

  private ring(camera: Camera, scene: Scene, node: number, radius: number, colour: string, width: number): void {
    const { context: c } = this;
    const x = camera.toScreen(scene.view.x[node]!, scene.view.y[node]!);
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.beginPath();
    c.arc(x.x, x.y, radius, 0, 2 * Math.PI);
    c.stroke();
  }

  private drawNames(camera: Camera, scene: Scene, dots: { node: number; x: number; y: number; r: number }[], radiusOf: (node: number) => number): void {
    const style = this.style!;
    const { zoom } = camera;
    const names: (Name & { font: string; colour: string })[] = [];
    const add = (text: string, x: number, y: number, size: number, weight: number, colour: string, must = false): void => {
      const font = `${weight} ${size}px ${style.font}`;
      names.push({ text, x, y, width: this.widthOf(text, font), height: size, must, font, colour });
    };
    const title = (node: number, strong: boolean): void => {
      const { x, y } = camera.toScreen(scene.view.x[node]!, scene.view.y[node]!);
      add(shorten(scene.graph.notes[node]!.title, LONGEST_TITLE), x, y + radiusOf(node) + 10, 12, strong ? 600 : 400, style.text, strong);
    };

    // The names of groups with a dot on the screen, unless a search or a legend entry is shown: then only the groups of the entry.
    const shown = scene.groups.filter((g, i) => scene.groupsShown[i] === 1 && (scene.pick < 0 || scene.pick === i || scene.pick === g.parent));
    const write = (g: StoredGroup, size: number, colour: string, must: boolean): void => {
      const { x, y } = camera.toScreen(g.x, g.y);
      add(groupLabel(g.name, camera.width * zoom), x, y, size, 600, colour, must);
    };
    // Around one note, only its notes are drawn: the names of groups would be left over.
    if (scene.named.length === 0 && !scene.focus) {
      if (zoom <= LARGE_GROUPS_TO) shown.filter((g) => g.parent < 0).forEach((g) => write(g, 15, style.text, true));
      if (zoom >= SMALLER_GROUPS_FROM) shown.filter((g) => g.parent >= 0).forEach((g) => write(g, 13, style.muted, false));
    }

    const done = new Set<number>();
    const once = (node: number, strong: boolean): void => {
      if (done.has(node)) return;
      done.add(node);
      title(node, strong);
    };
    if (scene.hover >= 0) once(scene.hover, true);
    for (const node of scene.named) once(node, true);
    for (const node of scene.near.slice(0, SHOWN_NEAR)) once(node, false);
    if (zoom >= titlesFrom(scene.options.titles)) {
      const onScreen = dots.filter((d) => (!scene.lit || scene.lit[d.node]) && d.x > 0 && d.y > 0 && d.x < camera.width && d.y < camera.height);
      for (const d of onScreen.slice(0, MOST_TITLES * 4)) once(d.node, false);
    }

    const { context: c } = this;
    c.save();
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    c.strokeStyle = style.ground;
    c.lineWidth = 4;
    for (const name of chooseNames(names, camera)) {
      c.font = name.font;
      c.strokeText(name.text, name.x, name.y);
      c.fillStyle = name.colour;
      c.fillText(name.text, name.x, name.y);
    }
    c.restore();
  }

  private widthOf(text: string, font: string): number {
    const key = `${font} ${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.context.font = font;
      this.widths.set(key, (width = this.context.measureText(text).width));
    }
    return width;
  }
}
