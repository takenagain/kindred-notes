// Draws the map on a canvas.
import type { StoredGroup } from "../map/types";
import { shorten } from "./arrange";
import type { Camera } from "./camera";
import { chooseNames, type Name } from "./names";

export interface Dot {
  path: string;
  title: string;
  x: number;
  y: number;
  group: number;
  subgroup: number;
}

export interface Scene {
  dots: Dot[];
  groups: StoredGroup[];
  open: Dot | undefined; // the note that is open
  chosen: Dot | undefined; // under the mouse, or tapped
  near: Dot[]; // the notes most similar to the chosen one
  lit: Set<Dot> | undefined; // results of a search, or the notes of one group: the others step back
  named: Dot[]; // these get their titles at any size
}

const SMALLER_GROUPS_FROM = 2; // zoom from which the smaller groups have names
const LARGE_GROUPS_TO = 3.2;
const TITLES_FROM = 7;
const MOST_TITLES = 60;
const LONGEST_TITLE = 30;

interface Style {
  colours: string[];
  none: string;
  ground: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  font: string;
}

export class MapPicture {
  private readonly context: CanvasRenderingContext2D;
  private readonly widths = new Map<string, number>();
  private style!: Style;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d")!;
    this.readStyle();
  }

  // The theme's colours. Call it again when the theme changes.
  readStyle(): void {
    const css = this.canvas.win.getComputedStyle(this.canvas);
    const value = (name: string): string => css.getPropertyValue(name).trim();
    this.style = {
      colours: Array.from({ length: 8 }, (_, i) => value(`--kindred-${i}`)),
      none: value("--text-faint"),
      ground: value("--background-primary"),
      text: value("--text-normal"),
      muted: value("--text-muted"),
      line: value("--text-faint"),
      accent: value("--interactive-accent"),
      font: css.fontFamily || "sans-serif",
    };
    this.widths.clear();
  }

  static radius(camera: Camera): number {
    return Math.min(9, 2.4 * camera.zoom ** 0.45);
  }

  draw(camera: Camera, scene: Scene): void {
    const { context: c, style } = this;
    const ratio = this.canvas.win.devicePixelRatio || 1;
    const [width, height] = [Math.round(camera.width * ratio), Math.round(camera.height * ratio)];
    if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, camera.width, camera.height);

    const radius = MapPicture.radius(camera);
    const inside = scene.dots.flatMap((dot) => {
      const p = camera.toScreen(dot.x, dot.y);
      return p.x > -10 && p.y > -10 && p.x < camera.width + 10 && p.y < camera.height + 10 ? [{ dot, ...p }] : [];
    });
    this.drawDots(inside.filter((d) => scene.lit && !scene.lit.has(d.dot)), scene, radius, 0.16);
    this.drawLines(camera, scene);
    this.drawDots(inside.filter((d) => !scene.lit || scene.lit.has(d.dot)), scene, scene.lit ? radius * 1.25 : radius, 0.9);
    if (scene.open) this.ring(camera, scene.open, radius + 4, style.accent, 2.5);
    if (scene.chosen) this.ring(camera, scene.chosen, radius + 2.5, style.text, 2);
    this.drawNames(camera, scene, inside, radius);
  }

  private drawDots(dots: { dot: Dot; x: number; y: number }[], scene: Scene, radius: number, alpha: number): void {
    const { context: c, style } = this;
    const byColour = new Map<string, { x: number; y: number }[]>();
    for (const { dot, x, y } of dots) {
      const colour = style.colours[scene.groups[dot.group]?.colour ?? -1] ?? style.none;
      const list = byColour.get(colour);
      if (list) list.push({ x, y });
      else byColour.set(colour, [{ x, y }]);
    }
    c.globalAlpha = alpha;
    c.strokeStyle = style.ground;
    c.lineWidth = radius > 4 ? 1.5 : 0.75; // a thin gap between dots that touch
    for (const [colour, list] of byColour) {
      c.fillStyle = colour;
      c.beginPath();
      for (const { x, y } of list) {
        c.moveTo(x + radius, y);
        c.arc(x, y, radius, 0, 2 * Math.PI);
      }
      c.fill();
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  private drawLines(camera: Camera, { chosen, near }: Scene): void {
    if (!chosen) return;
    const { context: c, style } = this;
    const from = camera.toScreen(chosen.x, chosen.y);
    c.strokeStyle = style.line;
    c.lineWidth = 1;
    c.beginPath();
    for (const dot of near) {
      const to = camera.toScreen(dot.x, dot.y);
      c.moveTo(from.x, from.y);
      c.lineTo(to.x, to.y);
    }
    c.stroke();
  }

  private ring(camera: Camera, dot: Dot, radius: number, colour: string, width: number): void {
    const { context: c } = this;
    const { x, y } = camera.toScreen(dot.x, dot.y);
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.beginPath();
    c.arc(x, y, radius, 0, 2 * Math.PI);
    c.stroke();
  }

  private drawNames(camera: Camera, scene: Scene, inside: { dot: Dot; x: number; y: number }[], radius: number): void {
    const { style } = this;
    const { zoom } = camera;
    const names: (Name & { font: string; colour: string })[] = [];
    const add = (text: string, x: number, y: number, size: number, weight: number, colour: string, must = false): void => {
      const font = `${weight} ${size}px ${style.font}`;
      names.push({ text, x, y, width: this.widthOf(text, font), height: size, must, font, colour });
    };
    const title = (dot: Dot, x: number, y: number, strong: boolean): void =>
      add(shorten(dot.title, LONGEST_TITLE), x, y + radius + 10, 12, strong ? 600 : 400, style.text, strong);

    for (const dot of scene.named) {
      const { x, y } = camera.toScreen(dot.x, dot.y);
      title(dot, x, y, true);
    }
    if (!scene.lit || scene.named.length === 0) {
      for (const g of scene.groups) {
        const large = g.parent < 0;
        if (large ? zoom > LARGE_GROUPS_TO : zoom < SMALLER_GROUPS_FROM) continue;
        const { x, y } = camera.toScreen(g.x, g.y);
        if (large) add(g.name, x, y, 15, 600, style.text, true);
      }
      for (const g of scene.groups) {
        if (g.parent < 0 || zoom < SMALLER_GROUPS_FROM) continue;
        const { x, y } = camera.toScreen(g.x, g.y);
        add(g.name, x, y, 13, 600, style.muted);
      }
    }
    if (zoom >= TITLES_FROM) {
      const wanted = inside.filter(({ dot, x, y }) => (!scene.lit || scene.lit.has(dot)) && x > 0 && y > 0 && x < camera.width && y < camera.height);
      for (const { dot, x, y } of wanted.slice(0, MOST_TITLES * 4)) title(dot, x, y, false);
    }
    const { context: c } = this;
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
