// The small graph in the side panel: the open note in the middle, related notes around it. Nearer means more similar.
import type { Hit } from "../index/note-index";
import { noteTitle } from "../text/prepare";
import { arrange, placeLabels, shorten, type Box, type Point } from "./arrange";
import { Tip } from "./tip";
import { colourStyle, folderOf, percent } from "./words";

export interface GraphData {
  path: string; // of the note in the middle
  hits: Hit[];
  likeness: (a: string, b: string) => number;
  colourOf: (path: string) => number | undefined;
}

interface Actions {
  open(path: string, event: MouseEvent): void;
  point(path: string | undefined): void; // the note under the mouse or finger
}

const LONGEST_TITLE = 24;
const MOUSE_REACH = 16;
const FINGER_REACH = 30;

export class SmallGraph {
  readonly el: HTMLElement;
  private readonly picture: HTMLElement;
  private readonly tip: Tip;
  private data: GraphData | undefined;
  private box: Box = { width: 0, height: 0 };
  private points: Point[] = [];
  private marks: SVGElement[] = [];
  private marked = -1;
  private byFinger = false;

  constructor(
    parent: HTMLElement,
    private readonly actions: Actions,
  ) {
    this.el = parent.createDiv({ cls: "kindred-graph" });
    this.picture = this.el.createDiv({ cls: "kindred-graph-picture", attr: { role: "img" } });
    this.tip = new Tip(this.el);
    this.el.addEventListener("pointerdown", (event) => (this.byFinger = event.pointerType !== "mouse"));
    this.el.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse") this.choose(this.nearest(event, MOUSE_REACH));
    });
    this.el.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") this.choose(-1);
    });
    // With a mouse a click opens the note. A finger has no hover: the first tap shows the title, the second one opens.
    this.el.addEventListener("click", (event) => {
      const i = this.nearest(event, this.byFinger ? FINGER_REACH : MOUSE_REACH);
      if (i >= 0 && (!this.byFinger || i === this.marked)) this.actions.open(this.data!.hits[i]!.path, event);
      else this.choose(i);
    });
  }

  show(data: GraphData | undefined): void {
    this.data = data;
    this.draw();
  }

  // After a change of the panel's width.
  resize(): void {
    if (this.el.clientWidth !== this.box.width) this.draw();
  }

  mark(path: string | undefined): void {
    const i = path === undefined ? -1 : (this.data?.hits.findIndex((h) => h.path === path) ?? -1);
    this.highlight(i);
  }

  private draw(): void {
    this.picture.empty();
    this.tip.hide();
    this.marks = [];
    this.points = [];
    this.marked = -1;
    const { data } = this;
    this.el.toggle(data !== undefined && data.hits.length > 0);
    if (!data || data.hits.length === 0) return;
    const width = this.el.clientWidth;
    this.box = { width, height: Math.round(Math.max(180, Math.min(320, width * 0.8))) };
    if (width === 0) return; // hidden: "resize" draws it when it is seen again
    const { box } = this;
    const { hits } = data;
    const centre = { x: box.width / 2, y: box.height / 2 };
    this.points = arrange(hits.map((h) => h.score), (i, j) => data.likeness(hits[i]!.path, hits[j]!.path), box);

    // The label is on the frame, not on the drawing: Obsidian's tooltip code runs a second after the mouse came in,
    // and it fails for an SVG that was replaced meanwhile.
    this.picture.setAttribute("aria-label", `${noteTitle(data.path)} and ${hits.length} related notes. The list below has the same notes.`);
    const svg = this.picture.createSvg("svg", { attr: { width: box.width, height: box.height } });
    const at = (name: string, p: Point, r: number, cls: string, style = ""): SVGElement => svg.createSvg("circle", { cls: `${name} ${cls}`.trim(), attr: { cx: p.x, cy: p.y, r, style } });
    for (const p of this.points) svg.createSvg("line", { cls: "kindred-spoke", attr: { x1: centre.x, y1: centre.y, x2: p.x, y2: p.y } });
    at("kindred-centre", centre, 7, "");
    this.marks = this.points.map((p, i) => at("kindred-mark", p, 5, "", colourStyle(data.colourOf(hits[i]!.path))));

    const titles = hits.map((h) => shorten(noteTitle(h.path), LONGEST_TITLE));
    const texts = titles.map((title) => svg.createSvg("text", { cls: "kindred-label" }, (el) => el.setText(title)));
    const labels = placeLabels(this.points, texts.map((t) => t.getComputedTextLength()), box, centre);
    texts.forEach((text, i) => {
      const label = labels[i];
      if (!label) return text.remove();
      text.setAttribute("x", String(label.x));
      text.setAttribute("y", String(label.y));
    });
  }

  private nearest(event: MouseEvent, reach: number): number {
    const area = this.picture.getBoundingClientRect();
    const [x, y] = [event.clientX - area.left, event.clientY - area.top];
    let best = -1;
    let distance = reach;
    this.points.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < distance) [best, distance] = [i, d];
    });
    return best;
  }

  private choose(i: number): void {
    if (i === this.marked) return;
    this.highlight(i);
    this.actions.point(this.data?.hits[i]?.path);
  }

  private highlight(i: number): void {
    this.marks[this.marked]?.removeClass("is-marked");
    this.marked = i;
    this.el.toggleClass("is-pointing", i >= 0);
    const hit = this.data?.hits[i];
    if (!hit) return this.tip.hide();
    this.marks[i]?.addClass("is-marked");
    const p = this.points[i]!;
    if (p) this.tip.show(p.x, p.y, noteTitle(hit.path), [percent(hit.score), folderOf(hit.path)].filter(Boolean).join(" · "));
  }
}
