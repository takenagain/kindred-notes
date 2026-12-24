// The side panel: notes related to the open one, or the results of a search by meaning.
import { debounce, ItemView, Platform, SearchComponent, setIcon, setTooltip, type HoverParent, type HoverPopover, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { Hit } from "../index/note-index";
import type KindredNotesPlugin from "../main";
import { noteTitle } from "../text/prepare";
import { shorten } from "./arrange";
import { NoteList } from "./note-list";
import { SmallGraph } from "./small-graph";
import { colourStyle, folderOf } from "./words";

export const VIEW_RELATED = "kindred-related";

const TYPING_MS = 300;
const EDITING_MS = Platform.isMobile ? 10_000 : 5_000; // after the last keystroke in the open note
const RESULTS = 30;
const MOST_GROUPS = 4;

export class RelatedView extends ItemView implements HoverParent {
  navigation = false;
  hoverPopover: HoverPopover | null = null;
  private pinned: string | undefined;
  private path: string | undefined; // the note that is shown
  private hits: Hit[] = [];
  private question = "";
  private request = 0; // answers of older requests are dropped
  private late = false; // something changed while the panel was hidden

  private head!: { folder: HTMLElement; title: HTMLElement; pin: HTMLElement };
  private search!: SearchComponent;
  private graph!: SmallGraph;
  private groups!: HTMLElement;
  private message!: HTMLElement;
  private list!: NoteList;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: KindredNotesPlugin,
  ) {
    super(leaf);
    this.icon = "waypoints";
  }

  getViewType(): string {
    return VIEW_RELATED;
  }

  getDisplayText(): string {
    return "Related notes";
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), pinned: this.pinned };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const { pinned } = (state ?? {}) as { pinned?: unknown };
    this.pinned = typeof pinned === "string" ? pinned : undefined;
    await super.setState(state, result);
    this.follow();
  }

  async onOpen(): Promise<void> {
    const { app, core } = this.plugin;
    const el = this.contentEl;
    el.addClass("kindred-panel");

    const head = el.createDiv({ cls: "kindred-head" });
    const names = head.createDiv({ cls: "kindred-head-names" });
    const folder = names.createDiv({ cls: "kindred-folder" });
    const title = names.createDiv({ cls: "kindred-head-title" });
    const pin = head.createDiv({ cls: "clickable-icon" });
    pin.addEventListener("click", () => this.togglePin());
    const map = head.createDiv({ cls: "clickable-icon" });
    setIcon(map, "map");
    setTooltip(map, "Show on the map");
    map.addEventListener("click", () => void this.plugin.openMap(this.path));
    this.head = { folder, title, pin };

    this.search = new SearchComponent(el.createDiv({ cls: "kindred-search" })).setPlaceholder("Search by meaning…");
    const ask = debounce(() => this.ask(), TYPING_MS, true);
    this.search.onChange(ask);
    this.search.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || (event.key === "Enter" && !event.isComposing)) {
        event.preventDefault();
        this.list.focusFirst();
      } else if (event.key === "Escape" && this.search.getValue()) {
        event.stopPropagation();
        this.search.setValue("");
        this.ask();
      }
    });

    this.graph = new SmallGraph(el, {
      open: (path, event) => this.plugin.openNote(path, event),
      point: (path) => this.list.mark(path), // without scrolling to its row: that would move the graph away
    });
    this.groups = el.createDiv({ cls: "kindred-groups" });
    this.message = el.createDiv({ cls: "kindred-message" });
    this.list = new NoteList(el, this.plugin, this, (path) => this.graph.mark(path));

    const edited = debounce(() => void this.update(), EDITING_MS, true);
    this.registerEvent(app.workspace.on("file-open", () => this.follow()));
    this.registerEvent(
      app.workspace.on("layout-change", () => {
        // Closing the last note while the search field has the focus fires no file-open, so the layout change is the signal.
        this.followIfChanged();
        this.catchUp();
      }),
    );
    this.registerEvent(
      app.vault.on("modify", (file) => {
        if (file.path === this.path) edited();
      }),
    );
    this.registerEvent(
      app.vault.on("rename", (file, before) => {
        if (before === this.pinned) this.pinned = file.path;
        if (before === this.path) this.follow();
      }),
    );
    this.register(core.changed.on(() => void this.update()));
    this.register(core.progress.on(() => this.tell()));
    this.follow();
    void core.load().catch(() => undefined);
  }

  onResize(): void {
    this.graph?.resize();
    this.catchUp();
  }

  // Puts the cursor into the search field.
  startSearch(): void {
    this.search.inputEl.focus();
    this.search.inputEl.select();
  }

  // Shows the pinned note, or else the one that is open.
  private follow(): void {
    if (!this.list) return;
    const { app } = this.plugin;
    if (this.pinned && !app.vault.getFileByPath(this.pinned)) this.pinned = undefined;
    const path = this.shownPath();
    setIcon(this.head.pin, this.pinned ? "pin-off" : "pin");
    this.head.pin.toggleClass("is-active", this.pinned !== undefined);
    setTooltip(this.head.pin, this.pinned ? "Follow the open note again" : "Stay on this note");
    if (path !== this.path) {
      this.path = path;
      this.hits = [];
    }
    this.head.title.setText(path ? noteTitle(path) : "");
    this.head.folder.setText(path ? folderOf(path) : "");
    void this.update();
  }

  // The note that the panel shows now: the pinned one, or else the open one. Undefined for a note that is not Markdown.
  private shownPath(): string | undefined {
    const { app } = this.plugin;
    const file = this.pinned ? app.vault.getFileByPath(this.pinned) : app.workspace.getActiveFile();
    return file?.extension === "md" ? file.path : undefined;
  }

  // Runs on every layout change, so it calls follow only when the open note is not the one the panel shows.
  private followIfChanged(): void {
    if (this.shownPath() !== this.path) this.follow();
  }

  private togglePin(): void {
    this.pinned = this.pinned ? undefined : this.path;
    this.follow();
    this.app.workspace.requestSaveLayout();
  }

  private catchUp(): void {
    if (this.late && this.contentEl.isShown()) void this.update();
  }

  private ask(): void {
    const question = this.search.getValue().trim();
    if (question === this.question) return;
    this.question = question;
    void this.update();
  }

  private async update(): Promise<void> {
    if (!this.list) return;
    this.late = !this.contentEl.isShown();
    if (this.late) return;
    const request = ++this.request;
    const { core, settings } = this.plugin;
    const show = (hits: Hit[]): void => {
      if (request !== this.request) return;
      this.hits = hits;
      this.render();
    };
    try {
      if (this.question) show(await core.search(this.question, RESULTS));
      else if (this.path) await core.related(this.path, settings.count, show);
      else show([]);
    } catch (e) {
      if (request !== this.request) return;
      console.error("Kindred Notes:", e);
      if (this.question) this.hits = [];
      this.render(e instanceof Error ? e.message : String(e));
    }
  }

  private render(problem = ""): void {
    const { core } = this.plugin;
    const { path, question, hits } = this;
    this.graph.show(path && !question ? { path, hits, likeness: (a, b) => core.index.likeness(a, b), colourOf: (p) => core.colourOf(p) } : undefined);
    this.showGroups(question ? [] : hits);
    this.list.show(hits, question || (path ?? ""));
    this.tell(problem);
  }

  // The names of the groups that the colours stand for, the largest ones first.
  private showGroups(hits: Hit[]): void {
    this.groups.empty();
    const counts = new Map<string, { count: number; colour: number }>();
    for (const hit of hits) {
      const group = this.plugin.core.groupOf(hit.path);
      if (group) counts.set(group.name, { count: (counts.get(group.name)?.count ?? 0) + 1, colour: group.colour });
    }
    const sorted = [...counts].sort((a, b) => b[1].count - a[1].count);
    this.groups.toggle(sorted.length > 0);
    for (const [name, { colour }] of sorted.slice(0, MOST_GROUPS)) {
      const item = this.groups.createDiv({ cls: "kindred-group" });
      item.createDiv({ cls: "kindred-dot", attr: { style: colourStyle(colour) } });
      item.createSpan({ text: shorten(name, 26) });
    }
    if (sorted.length > MOST_GROUPS) this.groups.createDiv({ cls: "kindred-group", text: `and ${sorted.length - MOST_GROUPS} more` });
  }

  private tell(problem = ""): void {
    if (!this.message) return;
    const text = problem || this.plugin.describeWork() || this.describeEmpty();
    this.message.toggle(text !== "");
    this.message.setText(text);
  }

  private describeEmpty(): string {
    if (this.hits.length > 0) return "";
    if (this.plugin.core.index.size === 0) return this.plugin.describeMissing();
    if (this.question) return "Nothing found.";
    if (!this.path) return "Open a note to see related notes.";
    return "No related notes. This note may have no text yet.";
  }
}
