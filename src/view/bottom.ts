// The list of related notes at the bottom of a note, where Obsidian also puts backlinks.
import { MarkdownView, type HoverParent, type HoverPopover } from "obsidian";
import type KindredNotesPlugin from "../main";
import { NoteList } from "./note-list";

class BottomList implements HoverParent {
  hoverPopover: HoverPopover | null = null;
  readonly el: HTMLElement;
  private readonly list: NoteList;
  private path = "";

  constructor(private readonly plugin: KindredNotesPlugin) {
    this.el = createDiv({ cls: "kindred-bottom" });
    this.el.createDiv({ cls: "kindred-bottom-heading", text: "Related notes" });
    this.list = new NoteList(this.el, plugin, this);
    // The editor must not take clicks and keys that are meant for the list.
    for (const type of ["mousedown", "pointerdown", "keydown"] as const) this.el.addEventListener(type, (event) => event.stopPropagation());
  }

  async show(path: string): Promise<void> {
    if (path !== this.path) this.el.hide();
    this.path = path;
    const { core, settings } = this.plugin;
    await core
      .related(path, settings.count, (hits) => {
        if (path !== this.path) return;
        this.list.show(hits, path);
        this.el.toggle(hits.length > 0);
      })
      .catch((e: unknown) => console.error("Kindred Notes:", e));
  }
}

const TRIES = 10;
const TRY_AGAIN_MS = 200;

export class BottomLists {
  private readonly lists = new Map<MarkdownView, BottomList>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly plugin: KindredNotesPlugin) {}

  // Call it when notes were opened or closed, or when the setting or the index changed.
  update(tries = TRIES): void {
    clearTimeout(this.timer);
    const views = this.plugin.settings.atBottom
      ? this.plugin.app.workspace.getLeavesOfType("markdown").flatMap(({ view }) => (view instanceof MarkdownView ? [view] : []))
      : [];
    for (const [view, list] of this.lists) {
      if (views.includes(view)) continue;
      list.el.remove();
      this.lists.delete(view);
    }
    let missing = false;
    for (const view of views) {
      if (!view.file) continue;
      const place = view.contentEl.querySelector(view.getMode() === "preview" ? ".markdown-preview-view .mod-footer" : ".markdown-source-view .cm-sizer");
      if (!place) {
        missing = true;
        continue;
      }
      let list = this.lists.get(view);
      if (!list) this.lists.set(view, (list = new BottomList(this.plugin)));
      if (list.el.parentElement !== place) place.append(list.el);
      void list.show(view.file.path);
    }
    // In reading mode, Obsidian makes the place a moment after it says that the layout changed.
    if (missing && tries > 0) this.timer = setTimeout(() => this.update(tries - 1), TRY_AGAIN_MS);
  }

  close(): void {
    clearTimeout(this.timer);
    for (const list of this.lists.values()) list.el.remove();
    this.lists.clear();
  }
}
