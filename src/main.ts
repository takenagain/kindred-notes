import { Keymap, Notice, Platform, Plugin, TFile, type Events, type TAbstractFile, type UserEvent } from "obsidian";
import workerSource from "worker-source";
import { Core } from "./core";
import { Engine, type WorkerLike } from "./engine/engine";
import { AgentTools } from "./mcp/agent-tools";
import { finderFor } from "./mcp/finder";
import { KindredSettingTab } from "./settings";
import { isInside, mergeSettings, type Settings } from "./settings-data";
import { BottomLists } from "./view/bottom";
import { MapView, VIEW_MAP } from "./view/map-view";
import { HOVER_SOURCE } from "./view/note-list";
import { RelatedView, VIEW_RELATED } from "./view/panel";

const MODEL = "leaf-ir-256.bin";
const AGENTS_PLUGIN = "local-vault-mcp";
// In the local storage of this device, because they differ from device to device.
const KEEPS_INDEX = "kindred-notes-keeps-index";
const PLACED = "kindred-notes-placed";

// What Obsidian keeps for its links. Not in its typings: used the way Obsidian uses it itself.
interface LinkCache extends Events {
  initialized?: boolean; // the cache of the whole vault has been built
  onCleanCache?: (done: () => void) => void; // runs done at once when no link work is left, and after that when it is
}

const START_MS = 2_000; // after the app is ready: first the app, then the index
const LOOK_AGAIN_MS = 60_000;
const IDLE_MS = 60_000;
const LARGE_WORK = 50; // notes: less is not worth a message

export default class KindredNotesPlugin extends Plugin {
  settings: Settings = mergeSettings(null);
  core!: Core;
  private engine!: Engine;
  private agents!: AgentTools;
  private bottom!: BottomLists;

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
    const { vault, workspace } = this.app;
    const folder = this.manifest.dir ?? `${vault.configDir}/plugins/${this.manifest.id}`;

    const program = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
    this.register(() => URL.revokeObjectURL(program));
    this.engine = new Engine({
      createWorker: () => new Worker(program, { name: "Kindred Notes" }) as unknown as WorkerLike,
      loadModel: () =>
        vault.adapter.readBinary(`${folder}/${MODEL}`).catch(() => {
          throw new Error(`The file ${MODEL} is missing in the folder of this plugin. If this device got the plugin through sync, sync again.`);
        }),
      maxWorkers: Platform.isMobile ? 1 : 4,
      idleMs: IDLE_MS,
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
      },
      keepsIndex: () => this.keepsIndex(),
      onMap: (path) => !isInside(path, this.settings.leaveOffMap),
      linksFrom: (path) => Object.keys(this.app.metadataCache.resolvedLinks[path] ?? {}),
      allLinks: () => this.allLinks(),
      markdownPaths: () => vault.getMarkdownFiles().map((file) => file.path),
      linksReady: () => this.linksReady(),
      pause,
    });
    this.agents = new AgentTools(finderFor(this.core), (path) => vault.getFileByPath(path));
    this.bottom = new BottomLists(this);

    this.registerView(VIEW_RELATED, (leaf) => new RelatedView(leaf, this));
    this.registerView(VIEW_MAP, (leaf) => new MapView(leaf, this));
    this.registerHoverLinkSource(HOVER_SOURCE, { display: this.manifest.name, defaultMod: true });
    this.addSettingTab(new KindredSettingTab(this.app, this));
    this.addRibbonIcon("map", "Open map of notes", () => void this.openMap());
    this.addCommand({ id: "open-related", name: "Open related notes", callback: () => void this.openRelated() });
    this.addCommand({ id: "open-map", name: "Open map of notes", callback: () => void this.openMap() });
    this.addCommand({ id: "search", name: "Search by meaning", callback: () => void this.openRelated().then((view) => view?.startSearch()) });

    this.registerEvent(workspace.on("layout-change", () => this.bottom.update()));
    this.registerEvent(workspace.on("file-open", () => this.bottom.update()));
    this.register(this.core.changed.on(() => this.bottom.update()));
    workspace.onLayoutReady(() => void this.begin());
  }

  onunload(): void {
    this.agents.detach();
    this.bottom.close();
    this.core.close();
    this.engine.close();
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

  keepsIndex(): boolean {
    return Platform.isDesktopApp && this.app.loadLocalStorage(KEEPS_INDEX) !== "no";
  }

  setKeepsIndex(on: boolean): void {
    this.app.saveLocalStorage(KEEPS_INDEX, on ? "yes" : "no");
    if (on) void this.core.update();
  }

  // Every link between two notes, as Obsidian resolved it.
  private allLinks(): { from: string; to: string; count: number }[] {
    return Object.entries(this.app.metadataCache.resolvedLinks).flatMap(([from, targets]) => Object.entries(targets).map(([to, count]) => ({ from, to, count })));
  }

  // Waits until Obsidian has resolved all links. Obsidian may have finished before this plugin loaded, then this is at
  // once. Without Obsidian's wait (a future version), the task fails and is tried again later: nothing is written from
  // incomplete links, and the index keeps being updated.
  private linksReady(): Promise<void> {
    const { metadataCache } = this.app;
    const cache = metadataCache as unknown as LinkCache;
    if (!cache.onCleanCache) return Promise.reject(new Error("This version of Obsidian does not say when its links are complete."));
    return new Promise<void>((resolve) => {
      const ask = (): boolean => {
        if (!cache.initialized) return false;
        cache.onCleanCache?.(resolve);
        return true;
      };
      if (ask()) return;
      const ref = cache.on("finished", () => {
        if (ask()) cache.offref(ref);
      });
    });
  }

  openNote(path: string, event: UserEvent, line?: number): void {
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      new Notice("This note does not exist any more.");
      return;
    }
    void this.app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(file, line === undefined ? {} : { eState: { line } });
  }

  async openRelated(): Promise<RelatedView | undefined> {
    const leaf = await this.app.workspace.ensureSideLeaf(VIEW_RELATED, "right", { active: true, reveal: true });
    await leaf.loadIfDeferred();
    return leaf.view instanceof RelatedView ? leaf.view : undefined;
  }

  // note: the map goes to this one.
  async openMap(note?: string): Promise<void> {
    const { workspace } = this.app;
    const leaf = workspace.getLeavesOfType(VIEW_MAP)[0] ?? workspace.getLeaf("tab");
    if (leaf.view.getViewType() !== VIEW_MAP) await leaf.setViewState({ type: VIEW_MAP, active: true });
    await workspace.revealLeaf(leaf);
    if (note && leaf.view instanceof MapView) leaf.view.goTo(note);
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
        if (file instanceof TFile && file.extension === "md") this.core.noteRenamed(before, file.path);
      }),
    );
    this.bottom.update();
    this.connectAgents();
    this.registerInterval(window.setInterval(() => this.lookAgain(), LOOK_AGAIN_MS));
    this.registerDomEvent(document, "visibilitychange", () => this.lookAgain());
    if (this.app.loadLocalStorage(PLACED) !== "yes") {
      await workspace.ensureSideLeaf(VIEW_RELATED, "right", { active: false, reveal: false });
      this.app.saveLocalStorage(PLACED, "yes");
    }
    if (this.keepsIndex()) window.setTimeout(() => void this.core.update(), START_MS);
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
    if (otherNotes && this.keepsIndex()) void this.core.update();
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
