import { ItemView, Keymap, Notice, Platform, Plugin, TFile, type Menu, type TAbstractFile, type UserEvent, type WorkspaceLeaf } from "obsidian";
import workerSource from "worker-source";
import { Core } from "./core";
import { Engine, type WorkerLike } from "./engine/engine";
import { AppDatabase } from "./index/device-record";
import { AgentTools } from "./mcp/agent-tools";
import { finderFor } from "./mcp/finder";
import { type LinkCache, waitForLinks } from "./links-ready";
import { KindredSettingTab } from "./settings";
import { isInside, mergeSettings, type GraphOptions, type Settings } from "./settings-data";
import { BottomLists } from "./view/bottom";
import { coreOn, corePlugin, loadCoreOptions, onCoreSwitch, onLeafMenu, setHoverSource, startTimelapse } from "./view/core-graph";
import { MapView, VIEW_MAP } from "./view/map-view";
import { registerPreviews } from "./view/map-preview";
import { HOVER_SOURCE } from "./view/note-list";
import { RelatedView, VIEW_RELATED } from "./view/panel";
import { registerLinkViews, VIEW_LINKS, VIEW_LOCAL } from "./view/links-view";
import { MODE_KEY, storedMode, type Mode } from "./view/mode-switch";

const MODEL = "leaf-ir-256.bin";
const AGENTS_PLUGIN = "local-vault-mcp";
// In the local storage of this device, because they differ from device to device.
const KEEPS_INDEX = "kindred-notes-keeps-index";
const WORKS_OUT = "kindred-notes-works-out"; // a device that only reads computes the notes that change on it
const UNFINISHED = "kindred-notes-unfinished"; // the mark of the guard, see guard.ts
const PLACED = "kindred-notes-placed";

const START_MS = 2_000; // after the app is ready: first the app, then the index
const LOOK_AGAIN_MS = 60_000;
// A worker with the model takes about 55 MB. On a phone or a tablet it ends sooner; the next search then takes a moment
// longer, because the model is read again.
const IDLE_MS = 60_000;
const IDLE_SMALL_MS = 15_000;
const LARGE_WORK = 50; // notes: less is not worth a message
const GRAPH_SAVE_MS = 500; // options of the Topics page are saved this long after the last change

export default class KindredNotesPlugin extends Plugin {
  settings: Settings = mergeSettings(null);
  core!: Core;
  private engine!: Engine;
  private agents!: AgentTools;
  private bottom!: BottomLists;
  private graphSave: number | undefined;
  private graphCommand = false;
  private linksVersion: number | undefined; // counts when Obsidian resolved links, from the time it has them all

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
    const { vault, workspace } = this.app;
    const folder = this.manifest.dir ?? `${vault.configDir}/plugins/${this.manifest.id}`;
    // All vaults of a device share the storage of the app. The id is not in Obsidian's typings.
    const vaultId = (this.app as unknown as { appId?: string }).appId ?? vault.getName();

    const program = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
    this.register(() => URL.revokeObjectURL(program));
    this.engine = new Engine({
      createWorker: () => new Worker(program, { name: "Kindred Notes" }) as unknown as WorkerLike,
      loadModel: () =>
        vault.adapter.readBinary(`${folder}/${MODEL}`).catch(() => {
          throw new Error(`The file ${MODEL} is missing in the folder of this plugin. If this device got the plugin through sync, sync again.`);
        }),
      maxWorkers: Platform.isMobile ? 1 : 4,
      idleMs: Platform.isMobile ? IDLE_SMALL_MS : IDLE_MS,
      graphics: Platform.isDesktopApp,
    });
    const included = (path: string): boolean => !isInside(path, this.settings.leaveOut);
    this.core = new Core({
      files: vault.adapter,
      folder: `${folder}/index`,
      engine: this.engine,
      vault: {
        paths: () => vault.getMarkdownFiles().map((file) => file.path).filter(included),
        has: (path) => included(path) && vault.getFileByPath(path) !== null,
        read: (path) => {
          const file = vault.getFileByPath(path);
          return file ? vault.cachedRead(file) : Promise.reject(new Error(`${path} does not exist.`));
        },
        changedAt: (path) => vault.getFileByPath(path)?.stat.mtime ?? 0,
      },
      record: new AppDatabase(`${this.manifest.id}-${vaultId}`),
      guard: {
        on: () => this.worksOut(),
        visible: () => document.visibilityState === "visible",
        recall: () => this.app.loadLocalStorage(UNFINISHED) as unknown,
        remember: (value) => this.app.saveLocalStorage(UNFINISHED, value),
      },
      keepsIndex: () => this.keepsIndex(),
      onMap: (path) => !isInside(path, this.settings.leaveOffMap),
      linksFrom: (path) => Object.keys(this.app.metadataCache.resolvedLinks[path] ?? {}),
      allLinks: () => this.allLinks(),
      linksVersion: () => this.linksVersion,
      markdownPaths: () => vault.getMarkdownFiles().map((file) => file.path),
      linksReady: () => this.linksReady(),
      pause,
    });
    this.agents = new AgentTools(finderFor(this.core), (path) => vault.getFileByPath(path));
    this.bottom = new BottomLists(this);

    // Before the views: tabs that are restored at start need the options of the graph.
    await loadCoreOptions(this.app, false);
    this.registerView(VIEW_RELATED, (leaf) => new RelatedView(leaf, this));
    this.registerView(VIEW_MAP, (leaf) => new MapView(leaf, this));
    registerLinkViews(this);
    this.registerHoverLinkSource(HOVER_SOURCE, { display: this.manifest.name, defaultMod: true });
    registerPreviews(this, this.manifest.name);
    if (!coreOn(this.app)) setHoverSource(this.app, true);
    this.addSettingTab(new KindredSettingTab(this.app, this));
    this.addRibbonIcon("git-fork", "Open graph", () => void this.openGraph());
    this.addCommand({ id: "open-related", name: "Open related notes", callback: () => void this.openRelated() });
    // Cmd+G is taken by the core plugin while it is on.
    this.addGraphCommand();
    this.addCommand({ id: "open-links", name: "Open graph of links", callback: () => void this.openGraph("links") });
    this.addCommand({ id: "open-map", name: "Open graph of topics", callback: () => void this.openMap() });
    this.addCommand({ id: "open-local-graph", name: "Open local graph", checkCallback: (checking) => this.localGraphCommand(checking) });
    this.addCommand({ id: "graph-animate", name: "Start graph time-lapse animation", checkCallback: (checking) => this.timelapseCommand(checking) });
    this.addCommand({ id: "search", name: "Search by meaning", callback: () => void this.openRelated().then((view) => view?.startSearch()) });

    this.registerEvent(workspace.on("layout-change", () => this.bottom.update()));
    this.registerEvent(workspace.on("file-open", () => this.bottom.update()));
    this.register(this.core.changed.on(() => this.bottom.update()));
    // Obsidian's internal events: when a future version has none, the plugin goes on without them.
    // The core plugin's graph: its own leaves and page previews, when it is switched on or off while Obsidian runs.
    const switched = onCoreSwitch(this.app, (plugin) => {
      if (plugin === corePlugin(this.app)) this.coreSwitched();
    });
    if (switched) this.registerEvent(switched);
    const menu = onLeafMenu(this.app, (tabMenu, leaf) => this.addLeafMenu(tabMenu, leaf));
    if (menu) this.registerEvent(menu);
    workspace.onLayoutReady(() => {
      if (!coreOn(this.app)) this.takeCoreLeaves();
      void this.begin();
    });
  }

  onunload(): void {
    if (this.graphSave !== undefined) {
      window.clearTimeout(this.graphSave);
      void this.saveData(this.settings);
    }
    this.agents.detach();
    this.bottom.close();
    this.core.close();
    this.engine.close();
    if (!coreOn(this.app)) setHoverSource(this.app, false);
  }

  // Obsidian calls this when sync replaced data.json.
  async onExternalSettingsChange(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
    this.applySettings(true);
  }

  change(settings: Partial<Settings>): void {
    this.settings = { ...this.settings, ...settings };
    void this.saveData(this.settings);
    this.applySettings("leaveOut" in settings || "leaveOffMap" in settings);
  }

  // The options of the Topics page. Written a moment after the last change, not at every one.
  setGraphOptions(graph: GraphOptions): void {
    this.settings = { ...this.settings, graph: { ...graph } };
    // Every open Topics page takes the new options, not only the one that was changed.
    this.core.changed.emit();
    window.clearTimeout(this.graphSave);
    this.graphSave = window.setTimeout(() => {
      this.graphSave = undefined;
      void this.saveData(this.settings);
    }, GRAPH_SAVE_MS);
  }

  keepsIndex(): boolean {
    return Platform.isDesktopApp && this.app.loadLocalStorage(KEEPS_INDEX) !== "no";
  }

  setKeepsIndex(on: boolean): void {
    this.app.saveLocalStorage(KEEPS_INDEX, on ? "yes" : "no");
    this.core.follow();
  }

  worksOut(): boolean {
    return this.app.loadLocalStorage(WORKS_OUT) !== "no";
  }

  setWorksOut(on: boolean): void {
    this.app.saveLocalStorage(WORKS_OUT, on ? "yes" : "no");
    this.core.follow();
  }

  // Cmd+G is taken by the core plugin while it is on. Obsidian takes a hotkey when the command is added, so the command
  // is added again when the core plugin is switched.
  private addGraphCommand(): void {
    if (this.graphCommand) this.removeCommand("open-graph");
    this.graphCommand = true;
    this.addCommand({ id: "open-graph", name: "Open graph", hotkeys: coreOn(this.app) ? [] : [{ modifiers: ["Mod"], key: "G" }], callback: () => void this.openGraph() });
  }

  // Every link between two notes, as Obsidian resolved it.
  private allLinks(): { from: string; to: string; count: number }[] {
    return Object.entries(this.app.metadataCache.resolvedLinks).flatMap(([from, targets]) => Object.entries(targets).map(([to, count]) => ({ from, to, count })));
  }

  // Waits until Obsidian has resolved all links (see links-ready.ts): a task that cannot wait fails and is tried again.
  private linksReady(): Promise<void> {
    return waitForLinks(this.app.metadataCache as unknown as LinkCache);
  }

  openNote(path: string, event: UserEvent, line?: number): void {
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      new Notice("This note does not exist any more.");
      return;
    }
    // Cmd or Ctrl, or the middle button: in a new tab.
    const newTab = Keymap.isModEvent(event) || (event instanceof MouseEvent && event.button === 1);
    void this.app.workspace.getLeaf(newTab).openFile(file, line === undefined ? {} : { eState: { line } });
  }

  // Opens the graph in the mode used last on this device, or in the given mode. Returns the tab that shows it.
  async openGraph(mode?: Mode): Promise<WorkspaceLeaf> {
    const { workspace } = this.app;
    // An empty tab that is active takes the graph, as Obsidian's own graph does; otherwise the graph that is open, or a new tab.
    const active = workspace.activeLeaf;
    const empty = active?.view.getViewType() === "empty" ? active : undefined;
    const leaf = empty ?? [...workspace.getLeavesOfType(VIEW_LINKS), ...workspace.getLeavesOfType(VIEW_MAP)][0] ?? workspace.getLeaf("tab");
    await this.showGraph(mode ?? storedMode(this.app.loadLocalStorage(MODE_KEY) as string | null), leaf);
    await workspace.revealLeaf(leaf);
    return leaf;
  }

  // Shows one of the two graph pages in this tab, and keeps the choice on this device.
  async showGraph(mode: Mode, leaf: WorkspaceLeaf): Promise<void> {
    this.app.saveLocalStorage(MODE_KEY, mode);
    const type = mode === "links" ? VIEW_LINKS : VIEW_MAP;
    if (leaf.view.getViewType() === type) return;
    // The options are read again here, because the page is made now.
    if (mode === "links") await loadCoreOptions(this.app, true);
    await leaf.setViewState({ type, active: true });
  }

  async openRelated(): Promise<RelatedView | undefined> {
    const leaf = await this.app.workspace.ensureSideLeaf(VIEW_RELATED, "right", { active: true, reveal: true });
    await leaf.loadIfDeferred();
    return leaf.view instanceof RelatedView ? leaf.view : undefined;
  }

  // note: the map goes to the graph tab, in the topics mode.
  async openMap(note?: string): Promise<void> {
    const leaf = await this.openGraph("topics");
    if (note && leaf.view instanceof MapView) leaf.view.goTo(note);
  }

  private localGraphCommand(checking: boolean): boolean {
    const { workspace } = this.app;
    const file = workspace.getActiveFile();
    const base = workspace.getMostRecentLeaf();
    if (!file || !base) return false;
    if (!checking) this.openLocal(file, base);
    return true;
  }

  private timelapseCommand(checking: boolean): boolean {
    const view = this.app.workspace.getActiveViewOfType(ItemView);
    if (view?.getViewType() !== VIEW_LINKS) return false;
    if (!checking) startTimelapse(view);
    return true;
  }

  // The local graph of a file, beside the tab that shows it. The graph follows that tab.
  private openLocal(file: TFile, base: WorkspaceLeaf): void {
    void this.app.workspace.createLeafBySplit(base, "vertical").setViewState({ type: VIEW_LOCAL, active: true, group: base, state: { file: file.path } });
  }

  private addLeafMenu(menu: Menu, leaf: WorkspaceLeaf): void {
    const file = (leaf as unknown as { getFileForLinkedViews?: () => TFile | null }).getFileForLinkedViews?.();
    if (coreOn(this.app) || !file || file.extension !== "md") return;
    menu.addItem((item) =>
      item
        .setSection("view.linked")
        .setTitle("Open local graph")
        .setIcon("git-fork")
        .onClick(() => this.openLocal(file, leaf)),
    );
  }

  // The core plugin was switched on or off. Off: its page previews and its tabs are ours to show.
  private coreSwitched(): void {
    this.addGraphCommand();
    // Switched on: nothing to take away. Obsidian's graph registers the same hover id ("graph") when it is enabled, before
    // this event, and that entry replaces ours. Unregistering the id here would take Obsidian's away.
    if (coreOn(this.app)) return;
    setHoverSource(this.app, true);
    this.takeCoreLeaves();
  }

  // Tabs of the core graph that were open when it was switched off: they become our pages, with the same state.
  private takeCoreLeaves(): void {
    const found: WorkspaceLeaf[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      const { type } = leaf.getViewState();
      if (type === "graph" || type === "localgraph") found.push(leaf);
    });
    for (const leaf of found) {
      const { type, state } = leaf.getViewState();
      void leaf.setViewState({ type: type === "graph" ? VIEW_LINKS : VIEW_LOCAL, state });
    }
  }

  // What the views say about work that takes long. Empty when there is nothing to say.
  describeWork(): string {
    const { status, index } = this.core;
    if (status.problem) return `The index could not be updated: ${status.problem}`;
    if (status.work === "computing" && status.total > LARGE_WORK) return `Computing ${status.done.toLocaleString("en")} of ${status.total.toLocaleString("en")} notes…`;
    if (status.work === "reading" && index.size === 0) return "Reading your notes…";
    if (status.work === "map" && !this.core.map()) return "Making the map…";
    return "";
  }

  // Why there is nothing to see yet.
  describeMissing(): string {
    if (this.keepsIndex()) return "The index is not ready yet.";
    const what = this.core.index.size === 0 ? "index" : "map";
    return `There is no ${what} here yet. Open this vault in Obsidian on your computer, wait until its ${what} is ready, then sync both devices.`;
  }

  agentState(): string {
    if (!this.settings.agents) return "";
    if (!this.agentServer()) return "That plugin is not running on this device.";
    return this.agents.attach(this.agentServer()) ? "Connected." : "This version of that plugin does not fit, so nothing was added.";
  }

  private async begin(): Promise<void> {
    const { vault, workspace } = this.app;
    const edited = (file: TAbstractFile): void => {
      if (file instanceof TFile && file.extension === "md") this.core.noteEdited(file.path);
    };
    // Registered now and not earlier: while it starts, Obsidian reports every note as new.
    this.registerEvent(vault.on("create", edited));
    this.registerEvent(vault.on("modify", edited));
    this.registerEvent(vault.on("delete", edited));
    this.registerEvent(
      vault.on("rename", (file, before) => {
        if (!(file instanceof TFile)) return;
        if (file.extension === "md") this.core.noteRenamed(before, file.path);
        else if (before.endsWith(".md")) this.core.noteEdited(before); // no note any more
      }),
    );
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        if (this.linksVersion !== undefined) this.linksVersion++;
      }),
    );
    this.linksReady().then(
      () => {
        this.linksVersion = 1;
        this.core.changed.emit();
      },
      () => undefined, // the page keeps the links of the table
    );
    this.bottom.update();
    this.connectAgents();
    this.registerInterval(window.setInterval(() => this.lookAgain(), LOOK_AGAIN_MS));
    this.registerDomEvent(document, "visibilitychange", () => {
      // iOS ends the apps in the background that take the most memory, and lets no timer run there.
      if (document.visibilityState === "hidden") this.core.away();
      if (Platform.isMobile && document.visibilityState === "hidden") this.engine.rest();
      this.lookAgain();
    });
    this.registerDomEvent(window, "pagehide", () => this.core.away());
    if (this.app.loadLocalStorage(PLACED) !== "yes") {
      await workspace.ensureSideLeaf(VIEW_RELATED, "right", { active: false, reveal: false });
      this.app.saveLocalStorage(PLACED, "yes");
    }
    window.setTimeout(() => void this.core.update(), START_MS);
  }

  // Other plugins come and go, and sync brings new files.
  private lookAgain(): void {
    this.connectAgents();
    if (document.visibilityState === "visible" && this.core.isLoaded && !this.keepsIndex()) void this.core.refresh().catch(() => undefined);
  }

  private agentServer(): unknown {
    return (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins?.[AGENTS_PLUGIN];
  }

  private connectAgents(): void {
    const server = this.settings.agents ? this.agentServer() : undefined;
    if (server) this.agents.attach(server);
    else this.agents.detach();
  }

  private applySettings(otherNotes: boolean): void {
    this.connectAgents();
    this.core.changed.emit();
    if (otherNotes) void this.core.update();
  }
}

// Gives the app time to draw and react. Unlike a timer, this is not slowed down while the window is in the background.
function pause(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });
}
