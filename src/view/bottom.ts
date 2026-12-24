// The list of related notes at the bottom of a note, where Obsidian also puts backlinks.
import { MarkdownView, type HoverParent, type HoverPopover } from "obsidian";
import type KindredNotesPlugin from "../main";
import { NoteList } from "./note-list";

class BottomList implements HoverParent {
  hoverPopover: HoverPopover | null = null;
  readonly el: HTMLElement;
  private readonly list: NoteList;
  path = "";

  constructor(private readonly plugin: KindredNotesPlugin) {
    this.el = createDiv({ cls: "kindred-bottom" });
    this.el.createDiv({ cls: "kindred-bottom-heading", text: "Related notes" });
    this.list = new NoteList(this.el, plugin, this);
    // The editor must not take clicks and keys that are meant for the list.
    for (const type of ["mousedown", "pointerdown", "keydown"] as const) this.el.addEventListener(type, (event) => event.stopPropagation());
  }

  // resized: called after the list got its rows.
  async show(path: string, resized: () => void): Promise<void> {
    if (path !== this.path) this.el.hide();
    this.path = path;
    const { core, settings } = this.plugin;
    await core
      .related(path, settings.count, (hits) => {
        if (path !== this.path) return;
        this.list.show(hits, path);
        this.el.toggle(hits.length > 0);
        resized();
      })
      .catch((e: unknown) => console.error("Kindred Notes:", e));
  }
}

// Obsidian's renderer of the reading mode. It takes parts of a long note off the page while they are out of sight, and the
// place below the text too, so that place cannot be looked up on the page. These two are not in the official interface.
interface Reader {
  footer?: { el: HTMLElement } | null;
  updateFooter?(): void; // measure it again
}

function readerOf(view: MarkdownView): Reader {
  return (view.previewMode as unknown as { renderer?: Reader }).renderer ?? {};
}

export class BottomLists {
  private readonly lists = new Map<MarkdownView, BottomList>();

  constructor(private readonly plugin: KindredNotesPlugin) {}

  // Call it when notes were opened or closed, or when the setting or the index changed.
  update(): void {
    const views = this.plugin.settings.atBottom
      ? this.plugin.app.workspace.getLeavesOfType("markdown").flatMap(({ view }) => (view instanceof MarkdownView ? [view] : []))
      : [];
    for (const [view, list] of this.lists) {
      if (views.includes(view)) continue;
      list.el.remove();
      this.lists.delete(view);
    }
    for (const view of views) {
      if (!view.file) continue;
      if (this.lists.get(view)?.path === view.file.path && !view.contentEl.isShown()) continue; // renewed when the tab is opened
      const place = view.getMode() === "preview" ? readerOf(view).footer?.el : view.contentEl.querySelector(".markdown-source-view .cm-sizer");
      if (!place) continue;
      let list = this.lists.get(view);
      if (!list) this.lists.set(view, (list = new BottomList(this.plugin)));
      if (list.el.parentElement !== place) place.append(list.el);
      void list.show(view.file.path, () => readerOf(view).updateFooter?.());
    }
  }

  close(): void {
    for (const list of this.lists.values()) list.el.remove();
    this.lists.clear();
  }
}
