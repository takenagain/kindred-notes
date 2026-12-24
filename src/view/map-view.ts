// The map of all notes: similar notes lie near each other, groups have names.
import { debounce, ItemView, Notice, Platform, SearchComponent, setIcon, setTooltip, type WorkspaceLeaf } from "obsidian";
import type KindredNotesPlugin from "../main";
import { noteTitle } from "../text/prepare";
import { between, Camera, type Area, type Covered, type View } from "./camera";
import { MapPicture, type Dot, type Scene } from "./map-picture";
import { NARROW } from "./names";
import { createModeSwitch } from "./mode-switch";
import { Tip } from "./tip";
import { colourStyle, folderOf, plural } from "./words";

export const VIEW_MAP = "kindred-map";

const WHOLE: Area = { left: 0, top: 0, right: 10_000, bottom: 10_000 };
const AROUND = 550; // what is shown around a note, in units of the map: near enough for titles
const TYPING_MS = 300;
const GLIDE_MS = 350;
const NEAR = 8; // similar notes to connect with the chosen one
const FOUND = 40; // most results to light up
const NAMED = 12; // results that get their title
const MOUSE_REACH = 14;
const FINGER_REACH = 28;
const STILL = 6; // pixels: less movement than this is a click
const FAR_AWAY = 0.03; // share of a group's notes that may lie far from the rest, on each side

export class MapView extends ItemView {
  navigation = false;
  private readonly camera = new Camera();
  private picture!: MapPicture;
  private tip!: Tip;
  private scene: Scene = { dots: [], groups: [], open: undefined, chosen: undefined, near: [], lit: undefined, group: -1, named: [] };
  private places = new Map<string, Dot>();
  private drawn: unknown; // the map that the scene was made of
  private question = "";
  private found: string[] | undefined; // paths of the results, undefined without a search
  private request = 0;
  private wanted: string | undefined; // note to go to once the map is there
  private frame = 0;
  private glide: { from: View; to: View; start: number } | undefined;
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private travelled = 0;
  private started = false;
  private styled = false;

  private message!: HTMLElement;
  private listButton!: HTMLElement;
  private groupList!: HTMLElement;
  private search!: SearchComponent;
  private count!: HTMLElement;
  private card!: HTMLElement;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: KindredNotesPlugin,
  ) {
    super(leaf);
    this.icon = "map";
  }

  getViewType(): string {
    return VIEW_MAP;
  }

  getDisplayText(): string {
    return "Graph";
  }

  async onOpen(): Promise<void> {
    const { app, core } = this.plugin;
    const el = this.contentEl;
    el.addClass("kindred-map");
    const canvas = el.createEl("canvas", { attr: { tabindex: "0", role: "img", "aria-label": "Map of all notes. The list of groups and the search field show the same notes as text." } });
    canvas.style.touchAction = "none"; // Obsidian looks for this too: without it a swipe opens a side bar
    this.picture = new MapPicture(canvas);
    this.tip = new Tip(el);
    this.addControls(el);
    this.message = el.createDiv({ cls: "kindred-map-message" });
    this.card = el.createDiv({ cls: "kindred-card" });
    this.card.hide();
    this.listen(canvas);

    this.registerEvent(app.workspace.on("file-open", () => this.markOpenNote()));
    this.registerEvent(app.workspace.on("css-change", () => this.restyle()));
    this.register(core.changed.on(() => this.reload()));
    this.register(core.progress.on(() => this.tell()));
    this.register(() => this.containerEl.win.cancelAnimationFrame(this.frame));
    this.restyle();
    this.reload();
    await core.load().catch(() => undefined);
    this.tell();
  }

  onResize(): void {
    this.resize();
    this.reload();
  }

  // Goes to a note and marks it.
  goTo(path: string): void {
    this.wanted = this.drawn ? undefined : path;
    if (this.wanted) return; // "reload" comes back to it
    const dot = this.places.get(path);
    if (!dot) {
      new Notice("This note is not on the map.");
      return;
    }
    const { lit } = this.scene;
    // Without results yet, a search would later move the map away from the note.
    if (lit ? !lit.has(dot) : this.search.getValue()) this.pick(-1);
    this.choose(dot);
    this.glideTo({ left: dot.x - AROUND, right: dot.x + AROUND, top: dot.y - AROUND, bottom: dot.y + AROUND });
  }

  private addControls(el: HTMLElement): void {
    const left = el.createDiv({ cls: "kindred-map-left" });
    // Above the groups button: the two can never cover each other.
    createModeSwitch(left, "topics", (mode) => void this.plugin.showGraph(mode, this.leaf));
    this.listButton = left.createEl("button", { cls: "kindred-map-button" });
    setIcon(this.listButton.createSpan(), "list");
    this.listButton.createSpan({ text: "Groups" });
    this.groupList = left.createDiv({ cls: "kindred-map-groups" });
    this.openList(false);
    this.listButton.addEventListener("click", () => {
      this.choose(undefined);
      this.openList(!this.groupList.isShown());
    });

    const right = el.createDiv({ cls: "kindred-map-right" });
    const field = right.createDiv({ cls: "kindred-search" });
    this.search = new SearchComponent(field).setPlaceholder("Search by meaning…");
    this.search.onChange(debounce(() => void this.ask(), TYPING_MS, true));
    this.search.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) this.search.inputEl.blur(); // closes the keyboard of a phone
      if (event.key !== "Escape" || !this.search.getValue()) return;
      event.stopPropagation();
      this.clearSearch();
      this.light();
    });
    this.count = right.createDiv({ cls: "kindred-map-count" });
    const icons = right.createDiv({ cls: "kindred-map-icons" });
    const icon = (name: string, label: string, action: () => void): void => {
      const b = icons.createEl("button", { cls: "clickable-icon" });
      setIcon(b, name);
      setTooltip(b, label);
      b.addEventListener("click", action);
    };
    icon("locate-fixed", "Go to the open note", () => {
      const file = this.app.workspace.getActiveFile();
      if (file) this.goTo(file.path);
    });
    icon("maximize", "Show everything", () => {
      if (!this.question) this.pick(-1);
      this.glideTo(WHOLE);
    });
  }

  // --- what is shown

  private reload(): void {
    if (!this.contentEl.isShown()) return;
    const map = this.plugin.core.map();
    if (map !== this.drawn) {
      const { scene } = this;
      // After an edit it is still the same map, only with other notes on it: what was chosen or found stays.
      const group = map?.groups === scene.groups ? scene.group : -1;
      this.drawn = map;
      scene.dots = map?.notes.map((n) => ({ ...n, title: noteTitle(n.path) })) ?? [];
      scene.groups = map?.groups ?? [];
      this.places = new Map(scene.dots.map((d) => [d.path, d]));
      scene.chosen = scene.chosen && this.places.get(scene.chosen.path);
      scene.near = this.dotsOf(scene.near.map((d) => d.path));
      this.listGroups();
      this.markGroup(group);
      this.light();
      this.markOpenNote();
    }
    this.tell();
    if (this.wanted) this.goTo(this.wanted);
    this.redraw();
  }

  private listGroups(): void {
    this.groupList.empty();
    this.scene.groups.forEach((g, i) => {
      if (g.parent >= 0) return;
      const row = this.groupList.createEl("button", { cls: "kindred-map-group", attr: { "data-group": String(i) } });
      row.createDiv({ cls: "kindred-dot", attr: { style: colourStyle(g.colour) } });
      row.createSpan({ cls: "kindred-map-group-name", text: g.name });
      row.createSpan({ cls: "kindred-map-group-size", text: String(this.scene.dots.reduce((n, d) => n + (d.group === i ? 1 : 0), 0)) });
      row.addEventListener("click", () => {
        this.pick(this.scene.group === i ? -1 : i);
        const dots = this.scene.dots.filter((d) => d.group === this.scene.group);
        this.glideTo(dots.length > 0 ? areaOf(dots, FAR_AWAY) : WHOLE);
      });
    });
  }

  // Lights up one group and lets the others step back. -1: all groups.
  private pick(group: number): void {
    this.clearSearch();
    this.choose(undefined);
    this.markGroup(group);
    this.light();
  }

  private markGroup(group: number): void {
    this.scene.group = group;
    for (const row of Array.from(this.groupList.children)) row.toggleClass("is-active", row.getAttribute("data-group") === String(group));
  }

  private clearSearch(): void {
    this.request++;
    this.question = "";
    this.found = undefined;
    this.search.setValue("");
    this.count.setText("");
  }

  private openList(open: boolean): void {
    this.groupList.toggle(open);
    this.listButton.setAttribute("aria-expanded", String(open));
  }

  private dotsOf(paths: string[]): Dot[] {
    return paths.flatMap((path) => this.places.get(path) ?? []);
  }

  private light(): void {
    const { scene } = this;
    const found = this.found && this.dotsOf(this.found);
    if (found) scene.lit = new Set(found);
    else scene.lit = scene.group < 0 ? undefined : new Set(scene.dots.filter((d) => d.group === scene.group));
    scene.named = found?.slice(0, NAMED) ?? [];
    this.redraw();
  }

  private async ask(): Promise<void> {
    const question = this.search.getValue().trim();
    if (question === this.question) return;
    this.question = question;
    const request = ++this.request;
    this.count.setText("");
    if (!question) {
      this.found = undefined;
      return this.light();
    }
    try {
      const hits = await this.plugin.core.search(question, FOUND, (path) => this.places.has(path));
      if (request !== this.request) return;
      this.found = hits.filter((h) => h.score >= hits[0]!.score * 0.8).map((h) => h.path);
      const found = this.dotsOf(this.found);
      this.choose(undefined);
      this.markGroup(-1);
      this.light();
      this.count.setText(plural(found.length, "note", "notes"));
      const { left, top, right, bottom } = this.camera.visible();
      if (found.some((d) => d.x < left || d.x > right || d.y < top || d.y > bottom)) this.glideTo(areaOf(found));
    } catch (e) {
      if (request === this.request) this.count.setText(e instanceof Error ? e.message : String(e));
    }
  }

  private markOpenNote(): void {
    const file = this.app.workspace.getActiveFile();
    this.scene.open = file ? this.places.get(file.path) : undefined;
    this.redraw();
  }

  private choose(dot: Dot | undefined, withCard = false): void {
    const { scene } = this;
    if (dot !== scene.chosen) {
      scene.chosen = dot;
      scene.near = dot ? this.plugin.core.index.related(dot.path, NEAR * 3).flatMap((h) => this.places.get(h.path) ?? []).slice(0, NEAR) : [];
      this.redraw();
    }
    this.card.toggle(withCard && dot !== undefined);
    if (withCard && dot) this.fillCard(dot);
    this.showTip(withCard ? undefined : dot);
  }

  private fillCard(dot: Dot): void {
    this.card.empty();
    const text = this.card.createDiv({ cls: "kindred-card-text" });
    text.createDiv({ cls: "kindred-title", text: dot.title });
    text.createDiv({ cls: "kindred-folder", text: this.describe(dot) });
    const open = this.card.createEl("button", { cls: "mod-cta", text: "Open" });
    open.addEventListener("click", (event) => this.plugin.openNote(dot.path, event));
  }

  private describe(dot: Dot): string {
    return [folderOf(dot.path), this.scene.groups[dot.group]?.name ?? ""].filter(Boolean).join(" · ");
  }

  private showTip(dot: Dot | undefined): void {
    if (!dot) return this.tip.hide();
    const { x, y } = this.camera.toScreen(dot.x, dot.y);
    this.tip.show(x, y, dot.title, this.describe(dot));
  }

  private tell(): void {
    if (!this.message) return;
    const empty = this.scene.dots.length === 0;
    const text = this.plugin.describeWork() || (empty ? this.plugin.describeMissing() : "");
    this.message.toggle(text !== "");
    this.message.toggleClass("is-small", !empty);
    this.message.setText(text);
  }

  // --- drawing

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.contentEl;
    if (width === 0 || height === 0 || !this.styled) return;
    this.camera.resize(width, height);
    if (!this.started) this.camera.fit(WHOLE, this.makeRoom());
    this.started = true;
    this.redraw();
  }

  // When the plugin starts, Obsidian adds its styles only after the views that were open are back.
  private restyle(tries = 50): void {
    this.styled = this.picture.readStyle() || tries === 0;
    if (this.styled) this.resize();
    else this.containerEl.win.setTimeout(() => this.restyle(tries - 1), 100);
  }

  private redraw(): void {
    if (this.frame || !this.started) return;
    this.frame = this.containerEl.win.requestAnimationFrame((time) => {
      this.frame = 0;
      if (this.glide) this.takeStep(time);
      this.picture.draw(this.camera, this.scene);
    });
  }

  private glideTo(area: Area): void {
    const from = this.camera.view;
    this.camera.show(area, this.makeRoom());
    const still = this.containerEl.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.glide = { from, to: this.camera.view, start: still ? -Infinity : 0 };
    this.camera.view = from;
    this.tip.hide();
    this.redraw();
  }

  // What the controls and the bar of a phone hide. On a phone the list of groups would hide almost everything, so it closes.
  private makeRoom(): Covered {
    if (this.contentEl.clientWidth < NARROW) this.openList(false);
    const view = this.contentEl.getBoundingClientRect();
    return {
      left: this.groupList.isShown() ? this.groupList.getBoundingClientRect().right - view.left : 0,
      top: this.listButton.getBoundingClientRect().bottom - view.top,
      bottom: parseFloat(this.containerEl.win.getComputedStyle(this.listButton.parentElement!).marginBottom) || 0,
    };
  }

  private takeStep(time: number): void {
    const glide = this.glide!;
    glide.start ||= time;
    const share = Math.min(1, (time - glide.start) / GLIDE_MS);
    this.camera.view = between(glide.from, glide.to, share * share * (3 - 2 * share));
    if (share < 1) return this.redraw();
    this.glide = undefined;
    if (!this.card.isShown()) this.showTip(this.scene.chosen);
  }

  // --- mouse, fingers and keys

  private listen(canvas: HTMLCanvasElement): void {
    const { fingers, camera } = this;
    const place = (event: MouseEvent): { x: number; y: number } => {
      const area = canvas.getBoundingClientRect();
      return { x: event.clientX - area.left, y: event.clientY - area.top };
    };
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button > 1) return;
      canvas.setPointerCapture(event.pointerId);
      if (fingers.size === 0) this.travelled = 0;
      fingers.set(event.pointerId, place(event));
      this.glide = undefined;
    });
    canvas.addEventListener("pointermove", (event) => {
      const now = place(event);
      const before = fingers.get(event.pointerId);
      if (!before) {
        if (event.pointerType === "mouse" && this.card.isShown() === false) {
          const dot = this.dotAt(now.x, now.y, MOUSE_REACH);
          canvas.toggleClass("is-pointing", dot !== undefined);
          this.choose(dot);
        }
        return;
      }
      const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
      fingers.set(event.pointerId, now);
      const [dx, dy] = [now.x - before.x, now.y - before.y];
      this.travelled += Math.hypot(dx, dy);
      if (this.travelled < STILL) return;
      this.tip.hide();
      if (other) {
        this.travelled += STILL; // two fingers never click
        camera.pan(dx / 2, dy / 2);
        const [old, wide] = [before, now].map((p) => Math.hypot(p.x - other.x, p.y - other.y)) as [number, number];
        if (old > 0) camera.zoomAt((now.x + other.x) / 2, (now.y + other.y) / 2, wide / old);
      } else camera.pan(dx, dy);
      this.redraw();
    });
    const lift = (event: PointerEvent): void => {
      if (!fingers.delete(event.pointerId) || event.type === "pointercancel") return;
      if (fingers.size > 0 || this.travelled >= STILL) return;
      const { x, y } = place(event);
      const mouse = event.pointerType === "mouse";
      const dot = this.dotAt(x, y, mouse ? MOUSE_REACH : FINGER_REACH);
      if (mouse && dot) this.plugin.openNote(dot.path, event);
      else this.choose(dot, !mouse);
    };
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
    canvas.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse" && !fingers.has(event.pointerId)) this.choose(undefined);
    });
    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.glide = undefined;
        const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
        const { x, y } = place(event);
        camera.zoomAt(x, y, Math.exp(-pixels * (event.ctrlKey ? 0.01 : 0.002)));
        this.tip.hide();
        this.redraw();
      },
      { passive: false },
    );
    canvas.addEventListener("keydown", (event) => {
      const [w, h] = [camera.width, camera.height];
      const pan: Record<string, [number, number]> = { ArrowLeft: [w / 6, 0], ArrowRight: [-w / 6, 0], ArrowUp: [0, h / 6], ArrowDown: [0, -h / 6] };
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (pan[event.key]) camera.pan(...pan[event.key]!);
      else if (event.key === "+" || event.key === "=") camera.zoomAt(w / 2, h / 2, 1.4);
      else if (event.key === "-") camera.zoomAt(w / 2, h / 2, 1 / 1.4);
      else if (event.key === "0") this.glideTo(WHOLE);
      else if (event.key === "Escape") this.pick(-1);
      else return;
      event.preventDefault();
      this.redraw();
    });
  }

  private dotAt(x: number, y: number, reach: number): Dot | undefined {
    let best: Dot | undefined;
    let distance = Math.max(reach, MapPicture.radius(this.camera) + (Platform.isMobile ? 8 : 3));
    for (const dot of this.scene.dots) {
      if (this.scene.lit && !this.scene.lit.has(dot)) continue;
      const p = this.camera.toScreen(dot.x, dot.y);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < distance) [best, distance] = [dot, d];
    }
    return best;
  }
}

// skip: share of the outermost dots, on each side, that need not be in it.
function areaOf(dots: Dot[], skip = 0): Area {
  const range = (values: number[]): [number, number] => {
    values.sort((a, b) => a - b);
    const cut = Math.floor(values.length * skip);
    return [values[cut]!, values[values.length - 1 - cut]!];
  };
  const [left, right] = range(dots.map((d) => d.x));
  const [top, bottom] = range(dots.map((d) => d.y));
  return { left: left - 200, right: right + 200, top: top - 200, bottom: bottom + 200 };
}
