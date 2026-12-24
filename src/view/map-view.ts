// The Topics page: the map of all notes, with links, similar notes, a filter, options, hover, previews and surroundings.
import { ItemView, Menu, Notice, Platform, type HoverParent, type HoverPopover, type TFile, type WorkspaceLeaf } from "obsidian";
import type KindredNotesPlugin from "../main";
import { noteTitle } from "../text/prepare";
import { GRAPH_DEFAULTS, type GraphOptions } from "../settings-data";
import { between, Camera, type Area, type Covered } from "./camera";
import { MapCard, SurroundChip } from "./map-card";
import { buildControls, fillLegend, type Controls } from "./map-controls";
import { TopicsData } from "./map-data";
import { attachGestures, type Gestures } from "./map-input";
import { Preview } from "./map-preview";
import { MapPicture, type Scene } from "./map-picture";
import { dotRadius } from "./map-scale";
import { NARROW } from "./names";
import { GraphOptionsPanel } from "./graph-options";
import { legendOf, neighbours, nodeOf, surroundings, type Graph, type Kind, type View } from "./graph-model";
import { folderOf, plural } from "./words";

export const VIEW_MAP = "kindred-map";

const WHOLE: Area = { left: 0, top: 0, right: 10_000, bottom: 10_000 };
const GLIDE_MS = 350;
const FOUND = 40; // most results to light up
const NAMED = 12; // results that get their title
const NEIGHBOURS = 12; // titles shown for the neighbours of the hovered note
const FAR_AWAY = 0.03; // share of a group's notes that may lie far from the rest, on each side
const PANEL_KEY = "kindred-notes-graph-options"; // "open" on this device when the options are shown
const AFTER_WHEEL_MS = 400; // no preview while the wheel turns

type Glide = { from: { x: number; y: number; scale: number }; to: { x: number; y: number; scale: number }; start: number };

export class MapView extends ItemView implements HoverParent {
  navigation = false;
  hoverPopover: HoverPopover | null = null;
  private readonly camera = new Camera();
  private readonly data: TopicsData;
  private canvas!: HTMLCanvasElement;
  private picture!: MapPicture;
  private options: GraphOptions = { ...GRAPH_DEFAULTS };
  private scene: Scene | undefined;
  private controls!: Controls;
  private panel!: GraphOptionsPanel;
  private card!: MapCard;
  private chip!: SurroundChip;
  private preview!: Preview;
  private message!: HTMLElement;
  private hoverPath = ""; // the hovered or tapped note, by path: node numbers change when the map is made again
  private found: string[] | undefined; // paths of the results, undefined without a search
  private question = "";
  private request = 0;
  private wanted: string | undefined; // note to go to once the map is there
  private focusPath: string | undefined; // the note whose surroundings are shown
  private pick = -1; // legend entry that is lit, -1 for none
  private legendKey = "";
  private frame = 0;
  private glide: Glide | undefined;
  private started = false; // the first view is fitted
  private sized = false; // the camera has its size
  private styled = false;
  private drawnMap: unknown;
  private drawnEdges: unknown;
  private wheelAt = 0;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: KindredNotesPlugin,
  ) {
    super(leaf);
    this.icon = "map";
    this.data = new TopicsData(this.app);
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
    this.options = { ...this.plugin.settings.graph };
    this.canvas = el.createEl("canvas", { attr: { tabindex: "0", role: "img", "aria-label": "Map of all notes. The list of groups and the search field show the same notes as text." } });
    this.canvas.style.touchAction = "none"; // Obsidian looks for this too: without it a swipe opens a side bar
    this.picture = new MapPicture(this.canvas);
    this.addControls(el);
    this.message = el.createDiv({ cls: "kindred-map-message" });
    attachGestures(this.canvas, this.gestures());
    this.registerDomEvent(el.win.document, "keydown", (event) => this.keyDown(event));

    this.registerEvent(app.workspace.on("file-open", () => this.apply()));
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
    if (!this.scene) {
      this.wanted = path;
      return;
    }
    const { graph, view } = this.scene;
    const node = nodeOf(graph, path);
    if (node === undefined || node >= graph.mapCount) {
      new Notice("This note is not on the map.");
      return;
    }
    if (!view.shown[node]) {
      new Notice("This note is hidden by the filter.");
      return;
    }
    if (this.scene.lit && !this.scene.lit[node]) this.clearChoice();
    this.setHover(path);
    this.glideTo(areaOf(view, [node]));
  }

  private addControls(el: HTMLElement): void {
    this.controls = buildControls(el, {
      mode: (mode) => void this.plugin.showGraph(mode, this.leaf),
      groups: () => this.openLegend(!this.controls.legend.isShown()),
      typed: () => void this.ask(),
      searchKey: (event) => {
        if (event.key !== "Escape" || !this.controls.search.getValue()) return;
        event.stopPropagation();
        this.clearSearch();
        this.apply();
      },
      openNote: () => {
        const file = this.app.workspace.getActiveFile();
        if (file) this.goTo(file.path);
      },
      wholeMap: () => {
        this.endSurroundings();
        if (!this.question) this.pickEntry(-1);
        this.glideTo(WHOLE);
      },
      options: () => this.toggleOptions(),
    });
    this.openLegend(false);
    this.panel = new GraphOptionsPanel(
      this.controls.right,
      this.options,
      (patch) => this.change(patch),
      () => this.restoreDefaults(),
    );
    this.showOptions(this.app.loadLocalStorage(PANEL_KEY) === "open", false);
    this.card = new MapCard(el, {
      open: (path, event) => this.plugin.openNote(path, event),
      surroundings: (path) => this.startSurroundings(path),
    });
    this.chip = new SurroundChip(this.controls.left, () => this.endSurroundings(), this.controls.groupsButton);
    this.preview = new Preview(this, this.app.workspace);
  }

  // --- what is shown

  // Called when the notes, the links, the options or the view change. Makes the graph again when the map or the table changed.
  private reload(): void {
    if (!this.contentEl.isShown()) return;
    const { core, settings } = this.plugin;
    if (JSON.stringify(settings.graph) !== JSON.stringify(this.options)) {
      // Sync brought other options from another device.
      this.options = { ...settings.graph };
      this.panel.show(this.options);
    }
    const map = core.map();
    const edges = core.edges();
    if (map !== this.drawnMap || edges !== this.drawnEdges) {
      this.drawnMap = map;
      this.drawnEdges = edges;
      this.card.hide();
    }
    if (map && this.data.sync(map, edges, this.options)) this.pick = -1; // the colours of another map are other groups
    this.scene = map && this.data.graph && this.data.view ? this.makeScene(map.groups, this.data.graph, this.data.view) : undefined;
    this.apply();
    this.tell();
    if (this.wanted) this.goTo(this.wanted);
  }

  private makeScene(groups: Scene["groups"], graph: Graph, view: View): Scene {
    return { graph, view, options: this.options, groups, pick: -1, hover: -1, strong: undefined, near: [], open: -1, lit: undefined, focus: undefined, named: [] };
  }

  // Everything that depends on the state: lit notes, surroundings, hover and legend. Then the picture is drawn again.
  private apply(): void {
    const { scene } = this;
    if (!scene) return this.redraw();
    const { graph, view } = scene;
    scene.options = this.options;
    scene.pick = this.options.colours === "folder" ? -1 : this.pick;

    const hover = this.hoverPath ? nodeOf(graph, this.hoverPath) : undefined;
    scene.hover = hover !== undefined && view.shown[hover] ? hover : -1;
    scene.strong = undefined;
    scene.near = [];
    if (scene.hover >= 0) {
      const strong = new Uint8Array(graph.count);
      strong[scene.hover] = 1;
      scene.near = this.neighbourTitles(scene.hover);
      for (const node of scene.near) strong[node] = 1;
      scene.strong = strong;
    }

    const open = this.app.workspace.getActiveFile()?.path;
    scene.open = open !== undefined ? (nodeOf(graph, open) ?? -1) : -1;
    const found = this.found ? this.nodesOf(this.found) : undefined;
    scene.named = found?.slice(0, NAMED) ?? [];
    scene.lit = found ? this.maskOf(found) : this.pick >= 0 ? this.entryMask() : undefined;
    scene.focus = this.focusPath !== undefined ? this.surroundMask(this.focusPath) : undefined;
    this.fitFirst();
    this.showLegend();
    this.redraw();
  }

  // The shown notes among these paths.
  private nodesOf(paths: string[]): number[] {
    const { graph, view } = this.scene!;
    return paths.flatMap((path) => {
      const node = nodeOf(graph, path);
      return node !== undefined && view.shown[node] ? [node] : [];
    });
  }

  private maskOf(nodes: number[]): Uint8Array {
    const mask = new Uint8Array(this.scene!.graph.count);
    for (const node of nodes) mask[node] = 1;
    return mask;
  }

  private entryMask(): Uint8Array {
    const { graph, view } = this.scene!;
    const mask = new Uint8Array(graph.count);
    const entryOf = graph.entryOf[this.options.colours];
    for (const node of view.dots) if (entryOf[node] === this.pick) mask[node] = 1;
    return mask;
  }

  private surroundMask(path: string): Uint8Array | undefined {
    const { graph, view } = this.scene!;
    const node = nodeOf(graph, path);
    if (node === undefined) return undefined;
    return this.maskOf(Array.from(surroundings(graph, view, node, this.options)));
  }

  // Titles for the hovered note: the notes it links to, the notes that link to it and the similar ones, nearest first,
  // the kinds taking turns.
  private neighbourTitles(node: number): number[] {
    const { graph, view } = this.scene!;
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

  // The legend lists the colour that is chosen, with the notes on the screen in each. Built again only when it changes.
  private showLegend(): void {
    const { graph, view } = this.scene!;
    const colours = this.options.colours;
    const items = legendOf(graph, view, colours);
    const key = JSON.stringify([items, this.pick, colours]);
    if (key === this.legendKey) return;
    this.legendKey = key;
    this.controls.groupsLabel.setText(colours === "folder" ? "Folders" : "Groups");
    fillLegend(this.controls.legend, items, this.pick, (entry) => this.pickEntry(this.pick === entry ? -1 : entry));
  }

  private openLegend(open: boolean): void {
    this.controls.legend.toggle(open);
    this.controls.groupsButton.setAttribute("aria-expanded", String(open));
  }

  // Lights up one legend entry and lets the others step back. -1: none.
  private pickEntry(entry: number): void {
    this.clearSearch();
    this.pick = entry;
    this.apply();
    if (!this.scene || entry < 0) return;
    const { graph, view } = this.scene;
    const entryOf = graph.entryOf[this.options.colours];
    const dots: number[] = [];
    for (const node of view.dots) if (entryOf[node] === entry && node < graph.mapCount) dots.push(node);
    this.glideTo(dots.length > 0 ? areaOf(view, dots, FAR_AWAY) : WHOLE);
  }

  private clearSearch(): void {
    this.request++;
    this.question = "";
    this.found = undefined;
    this.controls.search.setValue("");
    this.controls.count.setText("");
  }

  private clearChoice(): void {
    this.clearSearch();
    this.pick = -1;
    this.apply();
  }

  private async ask(): Promise<void> {
    const question = this.controls.search.getValue().trim();
    if (question === this.question) return;
    this.question = question;
    const request = ++this.request;
    this.controls.count.setText("");
    if (!question) {
      this.found = undefined;
      return this.apply();
    }
    try {
      const hits = await this.plugin.core.search(question, FOUND, (path) => {
        const node = this.scene ? nodeOf(this.scene.graph, path) : undefined;
        return node !== undefined && this.scene !== undefined && this.scene.view.shown[node] === 1;
      });
      if (request !== this.request) return;
      this.found = hits.filter((h) => h.score >= hits[0]!.score * 0.8).map((h) => h.path);
      this.setHover("");
      this.card.hide();
      this.pick = -1;
      this.apply();
      const found = this.nodesOf(this.found);
      this.controls.count.setText(plural(found.length, "note", "notes"));
      if (!this.scene) return;
      const { view } = this.scene;
      const { left, top, right, bottom } = this.camera.visible();
      if (found.some((n) => view.x[n]! < left || view.x[n]! > right || view.y[n]! < top || view.y[n]! > bottom)) this.glideTo(areaOf(view, found));
    } catch (e) {
      if (request === this.request) this.controls.count.setText(e instanceof Error ? e.message : String(e));
    }
  }

  // The hovered or tapped note. Its lines and neighbours stay; the others step back.
  private setHover(path: string): void {
    if (path === this.hoverPath) return;
    this.hoverPath = path;
    this.apply();
  }

  private startSurroundings(path: string): void {
    if (!this.scene) return;
    const mask = this.surroundMask(path);
    if (!mask) return;
    const nodes = listOf(mask);
    if (nodes.length === 0) {
      new Notice("This note is hidden by the filter.");
      return;
    }
    this.focusPath = path;
    this.card.hide();
    this.chip.show(noteTitle(path));
    this.apply();
    this.glideTo(areaOf(this.scene.view, nodes));
  }

  private endSurroundings(): void {
    if (this.focusPath === undefined) return;
    this.focusPath = undefined;
    this.chip.hide();
    this.apply();
  }

  private toggleOptions(): void {
    this.showOptions(!this.panel.el.isShown(), true);
  }

  // The card moves clear of the options, when they are shown.
  private showOptions(open: boolean, remember: boolean): void {
    this.panel.el.toggle(open);
    this.contentEl.toggleClass("is-options-open", open);
    this.controls.optionsButton.setAttribute("aria-expanded", String(open));
    if (remember) this.app.saveLocalStorage(PANEL_KEY, open ? "open" : "closed");
  }

  // An option was changed on the page. It is saved in data.json a moment later.
  private change(patch: Partial<GraphOptions>): void {
    if ("colours" in patch) this.pick = -1;
    this.options = { ...this.options, ...patch };
    this.plugin.setGraphOptions(this.options);
    this.reload(); // the lines and dots depend on the options too: the view is made again
  }

  private restoreDefaults(): void {
    this.options = { ...GRAPH_DEFAULTS };
    this.pick = -1;
    this.plugin.setGraphOptions(this.options);
    this.panel.show(this.options);
    this.reload();
  }

  private tell(): void {
    if (!this.message) return;
    const empty = !this.scene || this.scene.view.dots.length === 0;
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
    this.sized = true;
    this.fitFirst();
    this.redraw();
  }

  // The first view fits the bulk of the notes. The few far away would make the map a small spot; "Show everything" keeps them.
  private fitFirst(): void {
    if (this.started || !this.sized || !this.scene) return;
    this.camera.fit(areaOf(this.scene.view, this.scene.view.dots, FAR_AWAY), this.makeRoom());
    this.started = true;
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
      if (this.scene) this.picture.draw(this.camera, this.scene);
    });
  }

  private glideTo(area: Area): void {
    const from = this.camera.view;
    this.camera.show(area, this.makeRoom());
    const still = this.containerEl.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.glide = { from, to: this.camera.view, start: still ? -Infinity : 0 };
    this.camera.view = from;
    this.preview.hide();
    this.redraw();
  }

  // What the controls and the bar of a phone hide. On a phone the list of groups would hide almost everything, so it closes.
  private makeRoom(): Covered {
    if (this.contentEl.clientWidth < NARROW) this.openLegend(false);
    const view = this.contentEl.getBoundingClientRect();
    return {
      left: this.controls.legend.isShown() ? this.controls.legend.getBoundingClientRect().right - view.left : 0,
      top: this.controls.groupsButton.getBoundingClientRect().bottom - view.top,
      bottom: parseFloat(this.containerEl.win.getComputedStyle(this.controls.left).marginBottom) || 0,
    };
  }

  private takeStep(time: number): void {
    const glide = this.glide!;
    glide.start ||= time;
    const share = Math.min(1, (time - glide.start) / GLIDE_MS);
    this.camera.view = between(glide.from, glide.to, share * share * (3 - 2 * share));
    if (share < 1) return this.redraw();
    this.glide = undefined;
  }

  // --- mouse, fingers and keys

  private gestures(): Gestures {
    const { camera } = this;
    return {
      hit: (x, y, reach) => this.nodeAt(x, y, reach),
      move: (node, event) => {
        this.canvas.toggleClass("is-pointing", node >= 0);
        if (Date.now() - this.wheelAt < AFTER_WHEEL_MS) return;
        const path = node >= 0 ? this.scene!.graph.path[node]! : "";
        if (path === this.hoverPath) return;
        this.setHover(path);
        if (node >= 0) this.preview.show(event, path, this.canvas);
        else this.preview.hide();
      },
      leave: () => {
        this.setHover("");
        this.preview.hide();
      },
      press: () => {
        this.glide = undefined;
        this.preview.hide();
      },
      tap: (node, event) => {
        if (node < 0) {
          if (event.pointerType !== "mouse") this.clearTap();
          return;
        }
        const path = this.scene!.graph.path[node]!;
        if (event.pointerType === "mouse") this.plugin.openNote(path, event);
        else {
          this.setHover(path);
          this.showCard(node);
        }
      },
      menu: (node, at, event) => this.menu(node, at, event),
      drag: (dx, dy) => {
        camera.pan(dx, dy);
        this.redraw();
      },
      pinch: (x, y, dx, dy, factor) => {
        camera.pan(dx, dy);
        camera.zoomAt(x, y, factor);
        this.redraw();
      },
      zoom: (x, y, factor) => {
        this.wheelAt = Date.now();
        this.glide = undefined;
        this.preview.hide();
        camera.zoomAt(x, y, factor);
        this.redraw();
      },
    };
  }

  // A tap on nothing: the card and the highlight of the tapped note go.
  private clearTap(): void {
    this.setHover("");
    this.card.hide();
  }

  private showCard(node: number): void {
    const { graph } = this.scene!;
    const path = graph.path[node]!;
    const topic = graph.entries.topic[graph.entryOf.topic[node]!]?.name ?? "";
    const details = [folderOf(path), node < graph.mapCount ? topic : "Not on the map"].filter(Boolean).join(" · ");
    this.card.show(path, graph.notes[node]!.title, details);
  }

  private menu(node: number, at: { x: number; y: number }, event?: MouseEvent): void {
    const path = this.scene?.graph.path[node];
    if (!path) return;
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("Show surroundings")
        .setIcon("git-fork")
        .onClick(() => this.startSurroundings(path)),
    );
    const file: TFile | null = this.app.vault.getFileByPath(path);
    if (file) {
      menu.addSeparator();
      this.app.workspace.trigger("file-menu", menu, file, "graph-context-menu", this.leaf);
    }
    if (event) menu.showAtMouseEvent(event);
    else menu.showAtPosition(at);
  }

  // The keys of the page while this page is the active one, whichever control of it has the focus: after a click on
  // "Surroundings" the focus is on the page itself. Keys typed into a field are left to the field.
  private keyDown(event: KeyboardEvent): void {
    if (this.app.workspace.activeLeaf !== this.leaf || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.matches("input, textarea, select, [contenteditable]")) return;
    if (target !== target.ownerDocument.body && !this.contentEl.contains(target)) return;
    if (this.key(event)) event.preventDefault();
  }

  private key(event: KeyboardEvent): boolean {
    const { camera } = this;
    const [w, h] = [camera.width, camera.height];
    const pan: Record<string, [number, number]> = { ArrowLeft: [w / 6, 0], ArrowRight: [-w / 6, 0], ArrowUp: [0, h / 6], ArrowDown: [0, -h / 6] };
    const step = pan[event.key];
    if (step) camera.pan(...step);
    else if (event.key === "+" || event.key === "=") camera.zoomAt(w / 2, h / 2, 1.4);
    else if (event.key === "-") camera.zoomAt(w / 2, h / 2, 1 / 1.4);
    else if (event.key === "0") this.glideTo(WHOLE);
    else if (event.key === "Escape") {
      if (this.focusPath !== undefined) this.endSurroundings();
      else this.clearChoice();
    } else return false;
    this.redraw();
    return true;
  }

  // The note under a point: the nearest dot on the screen that is shown, and lit when a search is shown.
  private nodeAt(x: number, y: number, reach: number): number {
    if (!this.scene) return -1;
    const { graph, view } = this.scene;
    let best = -1;
    let distance = reach;
    for (const node of view.dots) {
      if (this.scene.focus && !this.scene.focus[node]) continue;
      if (this.scene.lit && !this.scene.lit[node]) continue;
      const p = this.camera.toScreen(view.x[node]!, view.y[node]!);
      const d = Math.hypot(p.x - x, p.y - y);
      const size = dotRadius(this.camera.zoom, graph.size[node]!, this.options.dots) + (Platform.isMobile ? 8 : 3);
      if (d < Math.max(reach, size) && d < distance) {
        best = node;
        distance = d;
      }
    }
    return best;
  }
}

function listOf(mask: Uint8Array): number[] {
  const out: number[] = [];
  mask.forEach((v, i) => v && out.push(i));
  return out;
}

// The area that holds the given notes, with the outermost share on each side left out.
function areaOf(view: View, nodes: ArrayLike<number>, skip = 0): Area {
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
