// The Topics page: the map of all notes, with links, similar notes, a filter, options, hover, previews and surroundings.
// This file holds the state of the page and what it draws; the taps and the panels are in map-touch and map-panels.
import { ItemView, Keymap, Notice, type UserEvent, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type KindredNotesPlugin from "../main";
import { GRAPH_DEFAULTS, type GraphOptions } from "../settings-data";
import { Camera, type Area, type Covered } from "./camera";
import { firstRoom, roomOf } from "./map-room";
import { nodeOf } from "./graph-model";
import { buildControls, type Controls } from "./map-controls";
import { TopicsData } from "./map-data";
import { attachGestures, type Gestures } from "./map-input";
import { GroupList } from "./map-legend";
import { MapPanels } from "./map-panels";
import { FOUND, MapSearch } from "./map-search";
import { pageKeyDown, pointerGestures } from "./map-pointer";
import { Motion } from "./map-motion";
import { MapPicture, type Scene } from "./map-picture";
import { MapTouch } from "./map-touch";
import { NARROW } from "./names";
import { areaOf, entryMask, entryViewArea, FAR_AWAY, lightHover, listOf, maskOf, sceneOf, surroundMask, WHOLE } from "./map-scene";
import { pageMessage } from "./page-message";
import { Surroundings } from "./map-surround";
import { pageStateOf, type PageState } from "./map-state";

export const VIEW_MAP = "kindred-map";

const CANVAS_LABEL = "Map of notes. Click a dot to open its note. Arrow keys move the map; plus and minus zoom it.";
const NAMED = 12; // results that get their title

export class MapView extends ItemView {
  navigation = false;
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
  private search!: MapSearch;
  private wanted: string | undefined; // note to go to once the map is there
  private readonly motion: Motion;
  private readonly surroundings: Surroundings;
  private started = false; // the first view is fitted
  private sized = false; // the camera has its size
  private styled = false;
  private saved: PageState | undefined; // the state that Obsidian gave back, until the first view is there

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: KindredNotesPlugin,
  ) {
    super(leaf);
    this.icon = "map";
    this.data = new TopicsData(this.app);
    this.surroundings = new Surroundings({
      area: (path) => this.surroundArea(path),
      hideCard: () => this.touch.hideCard(),
      showChip: (title) => this.panels.showChip(title),
      hideChip: () => this.panels.hideChip(),
      apply: () => this.apply(),
      glide: (area) => this.glideTo(area),
    });
    this.motion = new Motion(
      this.containerEl.win,
      this.camera,
      () => this.room(),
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
    // Obsidian looks for this too: without it a swipe opens a side bar.
    this.canvas.style.touchAction = "none";
    this.picture = new MapPicture(this.canvas);
    this.addControls(el);
    this.message = el.createDiv({ cls: "kindred-map-message" });
    attachGestures(this.canvas, this.gestures());
    this.registerDomEvent(el.win.document, "keydown", (event) => this.keyDown(event));

    this.registerEvent(app.workspace.on("file-open", () => this.apply()));
    this.registerEvent(app.workspace.on("css-change", () => this.restyle()));
    this.register(core.changed.on(() => this.reload()));
    this.register(core.progress.on(() => this.tell()));
    this.register(() => {
      this.motion.cancel();
      // An empty canvas gives its memory back now, and not at some later time.
      this.canvas.width = this.canvas.height = 0;
    });
    this.register(() => this.touch.hidePreview());
    this.restyle();
    this.reload();
    await core.load().catch(() => undefined);
    this.tell();
  }

  onResize(): void {
    this.resize();
    this.reload();
  }

  // A click opens the note in the tab of this page, as Obsidian's own graph does. Cmd or the middle button: a new tab.
  private openNote(path: string, event: UserEvent): void {
    const file = this.app.vault.getFileByPath(path);
    const newTab = Keymap.isModEvent(event) || (event instanceof MouseEvent && event.button === 1);
    if (newTab || !file) this.plugin.openNote(path, event);
    else void this.leaf.openFile(file);
  }

  // Goes to a note and marks it.
  goTo(path: string): void {
    if (!this.scene) {
      this.wanted = path;
      return;
    }
    const { graph, view } = this.scene;
    const node = nodeOf(graph, path);
    if (node === undefined || !graph.onMap[node]) {
      new Notice("This note is not on the map.");
      return;
    }
    if (!view.shown[node]) {
      new Notice("This note is hidden by the filter.");
      return;
    }
    if (this.scene.lit && !this.scene.lit[node]) this.search.clearChoice();
    this.setHover(path);
    this.glideTo(areaOf(view, [node]));
  }

  private addControls(el: HTMLElement): void {
    this.controls = buildControls(el, {
      mode: (mode) => void this.plugin.showGraph(mode, this.leaf),
      groups: () => this.openLegend(!this.controls.legend.isShown()),
      typed: () => void this.search.ask(),
      searchKey: (event) => {
        if (event.key !== "Escape" || !this.controls.search.getValue()) return;
        event.stopPropagation();
        this.search.clear();
        this.apply();
      },
      openNote: () => {
        const file = this.app.workspace.getActiveFile();
        if (file) this.goTo(file.path);
      },
      wholeMap: () => {
        this.surroundings.end();
        if (!this.search.text) this.search.pickEntry(-1);
        this.glideTo(WHOLE);
      },
      options: () => this.toggleOptions(),
    });
    this.groups = new GroupList(this.controls);
    this.search = new MapSearch(this.controls, {
      areaOf: (entry) => this.entryArea(entry),
      glide: (area) => this.glideTo(area),
      search: (question, accepted) => this.plugin.core.search(question, FOUND, accepted),
      shown: (path) => this.scene !== undefined && this.scene.view.shown[nodeOf(this.scene.graph, path) ?? -1] === 1,
      light: (paths) => {
        this.setHover("");
        this.touch.hideCard();
        this.search.pick = -1;
        this.apply();
        return this.nodesOf(paths).length;
      },
      bringIntoView: (paths) => this.bringIntoView(paths),
      apply: () => this.apply(),
    });
    this.openLegend(false);
    this.panels = new MapPanels(el, this.controls, this.app, this.options, {
      change: (patch) => this.change(patch),
      restore: () => this.restoreDefaults(),
      endSurroundings: () => this.surroundings.end(),
    });
    this.panels.restoreOptions();
    this.touch = new MapTouch(el, this.app.workspace, this.app, this.leaf, {
      open: (path, event) => this.openNote(path, event),
      surroundings: (path) => this.surroundings.start(path),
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
    this.search.keepChoice(map?.groups);
    if (map) this.data.sync(map, edges, this.options);
    this.scene = map && this.data.graph && this.data.view ? sceneOf(map, this.data.graph, this.data.view, this.options) : undefined;
    this.keepCard();
    this.apply();
    this.tell();
    if (this.wanted) this.goTo(this.wanted);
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
    scene.pick = this.options.colours === "folder" ? -1 : this.search.pick;

    lightHover(scene, this.hoverPath ? nodeOf(graph, this.hoverPath) : undefined);

    const open = this.app.workspace.getActiveFile()?.path;
    scene.open = open !== undefined ? (nodeOf(graph, open) ?? -1) : -1;
    const found = this.search.found ? this.nodesOf(this.search.found) : undefined;
    scene.named = found?.slice(0, NAMED) ?? [];
    scene.lit = found ? maskOf(graph.count, found) : this.search.pick >= 0 ? entryMask(graph, view, this.options.colours, this.search.pick) : undefined;
    scene.focus = this.surroundings.path !== undefined ? this.surroundMask(this.surroundings.path) : undefined;
    this.fitFirst();
    this.groups.update(graph, view, this.options.colours, this.search.pick, (entry) => this.search.pickEntry(this.search.pick === entry ? -1 : entry));
    this.redraw();
  }

  // The area of the notes around a note. Undefined when there is no such note on the map, or none of them is shown.
  private surroundArea(path: string): Area | undefined {
    if (!this.scene) return undefined;
    const mask = this.surroundMask(path);
    if (!mask) return undefined;
    const nodes = listOf(mask);
    if (nodes.length === 0) {
      new Notice("This note is hidden by the filter.");
      return undefined;
    }
    return areaOf(this.scene.view, nodes);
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

  // The area that a legend entry covers, the whole map when none of its notes is shown. Undefined without a map.
  private entryArea(entry: number): Area | undefined {
    if (!this.scene) return undefined;
    const { graph, view } = this.scene;
    return entryViewArea(graph, view, this.options.colours, entry);
  }

  // Moves the map when none of the notes that were found is on the screen.
  private bringIntoView(paths: string[]): void {
    if (!this.scene) return;
    const { view } = this.scene;
    const found = this.nodesOf(paths);
    const { left, top, right, bottom } = this.camera.visible();
    if (found.some((n) => view.x[n] < left || view.x[n] > right || view.y[n] < top || view.y[n] > bottom)) this.glideTo(areaOf(view, found));
  }

  // The hovered or tapped note. Its lines and neighbours stay; the others step back.
  private setHover(path: string): void {
    if (path === this.hoverPath) return;
    this.hoverPath = path;
    this.apply();
  }

  private toggleOptions(): void {
    const open = !this.panels.optionsShown;
    if (open && this.narrow()) this.openLegend(false);
    this.panels.setOptionsOpen(open, true);
  }

  // An option was changed on the page. It is saved in data.json a moment later.
  private change(patch: Partial<GraphOptions>): void {
    if ("colours" in patch) this.search.pick = -1;
    this.options = { ...this.options, ...patch };
    this.plugin.setGraphOptions(this.options); // every Topics page, this one too, is made again
  }

  private restoreDefaults(): void {
    this.options = { ...GRAPH_DEFAULTS };
    this.search.pick = -1;
    this.plugin.setGraphOptions(this.options);
    this.panels.showValues(this.options);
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
  // A page that comes back keeps its place instead.
  private fitFirst(): void {
    if (this.started || !this.sized || !this.scene) return;
    this.closeLegendOnPhone();
    if (!this.saved?.camera) this.camera.fit(areaOf(this.scene.view, this.scene.view.dots, FAR_AWAY), firstRoom(this.room()));
    this.started = true;
    this.applySaved();
  }

  // What the tab keeps: where the map is, the note of the surroundings and the question of the search.
  getState(): PageState {
    const question = this.controls?.search.getValue().trim() ?? "";
    return { camera: this.started ? { ...this.camera.view } : undefined, surround: this.surroundings.path, question: question || undefined };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    this.saved = pageStateOf(state);
    this.applySaved();
  }

  // Puts back what was saved, once the map is there. The search runs after the surroundings; its moving of the map is
  // undone by the saved place, which is where the page was left.
  private applySaved(): void {
    const saved = this.saved;
    if (!saved || !this.started || !this.scene) return;
    this.saved = undefined;
    if (saved.surround) this.surroundings.restore(saved.surround);
    const place = () => {
      if (!saved.camera) return;
      this.camera.view = saved.camera;
      this.redraw();
    };
    place();
    if (saved.question) {
      this.controls.search.setValue(saved.question);
      void this.search.ask().then(place);
    }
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
    this.closeLegendOnPhone();
    this.touch.hidePreview();
    this.motion.glideTo(area);
  }

  // On a phone the list of groups would hide almost everything the map shows, so it closes before the map moves.
  private closeLegendOnPhone(): void {
    if (this.narrow()) this.openLegend(false);
  }

  // What the controls and the bar of a phone hide. Only read here: the list of groups is closed where the map moves.
  private room(): Covered {
    return roomOf(this.contentEl, this.controls, this.groups.shown, this.containerEl.win);
  }

  private gestures(): Gestures {
    return pointerGestures({
      camera: this.camera,
      canvas: this.canvas,
      touch: this.touch,
      scene: () => this.scene,
      hoverPath: () => this.hoverPath,
      setHover: (path) => this.setHover(path),
      open: (path, event) => this.openNote(path, event),
      stopGlide: () => this.motion.stop(),
      redraw: () => this.redraw(),
    });
  }

  // The keys of the page while this page is the active one, whichever control of it has the focus.
  private keyDown(event: KeyboardEvent): void {
    pageKeyDown(event, this.contentEl, this.app.workspace.activeLeaf === this.leaf, {
      camera: this.camera,
      surrounded: () => this.surroundings.path !== undefined,
      endSurroundings: () => this.surroundings.end(),
      clearChoice: () => this.search.clearChoice(),
      whole: () => this.glideTo(WHOLE),
      redraw: () => this.redraw(),
    });
  }
}
