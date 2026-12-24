// The Topics page: the map of all notes, with links, similar notes, a filter, options, hover, previews and surroundings.
// This file holds the state of the page and what it draws; the taps and the panels are in map-touch and map-panels.
import { ItemView, Notice, type HoverParent, type HoverPopover, type WorkspaceLeaf } from "obsidian";
import type KindredNotesPlugin from "../main";
import type { CurrentMap } from "../map/map-maker";
import { noteTitle } from "../text/prepare";
import { GRAPH_DEFAULTS, type GraphOptions } from "../settings-data";
import { Camera, type Area, type Covered } from "./camera";
import { groupsWithDots } from "./drawn";
import { nodeOf, type Graph, type View } from "./graph-model";
import { buildControls, type Controls } from "./map-controls";
import { TopicsData } from "./map-data";
import { attachGestures, type Gestures } from "./map-input";
import { GroupList } from "./map-legend";
import { MapPanels } from "./map-panels";
import { keyIsPages, pageKey, pointerGestures } from "./map-pointer";
import { Motion } from "./map-motion";
import { MapPicture, type Scene } from "./map-picture";
import { MapTouch } from "./map-touch";
import { NARROW } from "./names";
import { areaOf, entryMask, listOf, maskOf, neighbourTitles, surroundMask, WHOLE } from "./map-scene";
import { pageMessage } from "./page-message";
import { plural } from "./words";

export const VIEW_MAP = "kindred-map";

const CANVAS_LABEL = "Map of notes. Click a dot to open its note. Arrow keys move the map; plus and minus zoom it.";
const FOUND = 40; // most results to light up
const NAMED = 12; // results that get their title
const FAR_AWAY = 0.03; // share of a group's notes that may lie far from the rest, on each side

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
  private groups!: GroupList;
  private panels!: MapPanels;
  private touch!: MapTouch;
  private message!: HTMLElement;
  private hoverPath = ""; // the hovered or tapped note, by path: node numbers change when the map is made again
  private found: string[] | undefined; // paths of the results, undefined without a search
  private question = "";
  private request = 0;
  private wanted: string | undefined; // note to go to once the map is there
  private focusPath: string | undefined; // the note whose surroundings are shown
  private pick = -1; // legend entry that is lit, -1 for none
  private pickedGroups: unknown; // the groups of the map when the entry was picked: another map has other groups
  private readonly motion: Motion;
  private started = false; // the first view is fitted
  private sized = false; // the camera has its size
  private styled = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: KindredNotesPlugin,
  ) {
    super(leaf);
    this.icon = "map";
    this.data = new TopicsData(this.app);
    this.motion = new Motion(
      this.containerEl.win,
      this.camera,
      () => this.makeRoom(),
      () => {
        if (this.scene) this.picture.draw(this.camera, this.scene);
      },
      () => this.started,
    );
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
    this.canvas = el.createEl("canvas", { attr: { tabindex: "0", role: "img", "aria-label": CANVAS_LABEL } });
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
    this.register(() => this.motion.cancel());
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
    this.groups = new GroupList(this.controls);
    this.openLegend(false);
    this.panels = new MapPanels(el, this.controls, this.app, this.options, {
      change: (patch) => this.change(patch),
      restore: () => this.restoreDefaults(),
      endSurroundings: () => this.endSurroundings(),
    });
    this.panels.restoreOptions();
    this.touch = new MapTouch(el, this, this.app.workspace, this.app, this.leaf, {
      open: (path, event) => this.plugin.openNote(path, event),
      surroundings: (path) => this.startSurroundings(path),
    });
  }

  // --- what is shown

  // Called when the notes, the links, the options or the view change. Makes the graph again when the map or the table
  // changed.
  private reload(): void {
    if (!this.contentEl.isShown()) return;
    const { core, settings } = this.plugin;
    if (JSON.stringify(settings.graph) !== JSON.stringify(this.options)) {
      // Sync brought other options from another device.
      this.options = { ...settings.graph };
      this.panels.showValues(this.options);
    }
    const map = core.map();
    const edges = core.edges();
    // The chosen group stays while the map has the same groups: the notes of the map can change without them.
    if (map?.groups !== this.pickedGroups) {
      this.pickedGroups = map?.groups;
      this.pick = -1;
    }
    if (map) this.data.sync(map, edges, this.options);
    this.scene = map && this.data.graph && this.data.view ? this.makeScene(map, this.data.graph, this.data.view) : undefined;
    this.keepCard();
    this.apply();
    this.tell();
    if (this.wanted) this.goTo(this.wanted);
  }

  private makeScene(map: CurrentMap, graph: Graph, view: View): Scene {
    const groupsShown = groupsWithDots(map.notes, view.dots, graph.mapCount, map.groups.length);
    return { graph, view, options: this.options, groups: map.groups, groupsShown, pick: -1, hover: -1, strong: undefined, near: [], open: -1, lit: undefined, focus: undefined, named: [] };
  }

  // The card of a note stays while the note is on the page, also when the map is made again. It closes when the note goes.
  private keepCard(): void {
    const path = this.touch.cardPath;
    if (path === "") return;
    const node = this.scene ? nodeOf(this.scene.graph, path) : undefined;
    if (node === undefined || this.scene?.view.shown[node] !== 1) this.touch.hideCard();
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
      scene.near = neighbourTitles(graph, view, scene.hover);
      for (const node of scene.near) strong[node] = 1;
      scene.strong = strong;
    }

    const open = this.app.workspace.getActiveFile()?.path;
    scene.open = open !== undefined ? (nodeOf(graph, open) ?? -1) : -1;
    const found = this.found ? this.nodesOf(this.found) : undefined;
    scene.named = found?.slice(0, NAMED) ?? [];
    scene.lit = found ? maskOf(graph.count, found) : this.pick >= 0 ? entryMask(graph, view, this.options.colours, this.pick) : undefined;
    scene.focus = this.focusPath !== undefined ? this.surroundMask(this.focusPath) : undefined;
    this.fitFirst();
    this.groups.update(graph, view, this.options.colours, this.pick, (entry) => this.pickEntry(this.pick === entry ? -1 : entry));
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

  private surroundMask(path: string): Uint8Array | undefined {
    const { graph, view } = this.scene!;
    const node = nodeOf(graph, path);
    return node === undefined ? undefined : surroundMask(graph, view, node, this.options);
  }

  // On a narrow page the list and the options would cover the map together: opening one closes the other.
  private openLegend(open: boolean): void {
    if (open && this.narrow() && this.panels?.optionsShown) this.panels.setOptionsOpen(false, false);
    this.groups.toggle(open);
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
      this.touch.hideCard();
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
    this.touch.hideCard();
    this.panels.showChip(noteTitle(path));
    this.apply();
    this.glideTo(areaOf(this.scene.view, nodes));
  }

  private endSurroundings(): void {
    if (this.focusPath === undefined) return;
    this.focusPath = undefined;
    this.panels.hideChip();
    this.apply();
  }

  private toggleOptions(): void {
    const open = !this.panels.optionsShown;
    if (open && this.narrow()) this.openLegend(false);
    this.panels.setOptionsOpen(open, true);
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
    this.panels.showValues(this.options);
    this.reload();
  }

  // The line over the map: the work in progress, or why nothing is drawn.
  private tell(): void {
    if (!this.message) return;
    const shown = this.scene?.view.dots.length ?? 0;
    const text = pageMessage({ work: this.plugin.describeWork(), hasMap: this.scene !== undefined, shown, missing: this.plugin.describeMissing() });
    this.message.toggle(text !== "");
    this.message.toggleClass("is-small", this.scene !== undefined && shown > 0);
    this.message.setText(text);
  }

  // --- drawing

  private narrow(): boolean {
    return this.contentEl.clientWidth < NARROW;
  }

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
    this.motion.redraw();
  }

  private glideTo(area: Area): void {
    this.touch.hidePreview();
    this.motion.glideTo(area);
  }

  // What the controls and the bar of a phone hide. On a phone the list of groups would hide almost everything, so it closes.
  private makeRoom(): Covered {
    if (this.narrow()) this.openLegend(false);
    const view = this.contentEl.getBoundingClientRect();
    return {
      left: this.groups.shown ? this.controls.legend.getBoundingClientRect().right - view.left : 0,
      top: this.controls.groupsButton.getBoundingClientRect().bottom - view.top,
      bottom: parseFloat(this.containerEl.win.getComputedStyle(this.controls.left).marginBottom) || 0,
    };
  }

  private gestures(): Gestures {
    return pointerGestures({
      camera: this.camera,
      canvas: this.canvas,
      touch: this.touch,
      scene: () => this.scene,
      hoverPath: () => this.hoverPath,
      setHover: (path) => this.setHover(path),
      open: (path, event) => this.plugin.openNote(path, event),
      stopGlide: () => this.motion.stop(),
      redraw: () => this.redraw(),
    });
  }

  // The keys of the page while this page is the active one, whichever control of it has the focus.
  private keyDown(event: KeyboardEvent): void {
    const active = this.app.workspace.activeLeaf === this.leaf;
    if (!keyIsPages(event, this.contentEl, active)) return;
    const used = pageKey(
      {
        camera: this.camera,
        surrounded: () => this.focusPath !== undefined,
        endSurroundings: () => this.endSurroundings(),
        clearChoice: () => this.clearChoice(),
        whole: () => this.glideTo(WHOLE),
        redraw: () => this.redraw(),
      },
      event,
    );
    if (used) event.preventDefault();
  }
}
