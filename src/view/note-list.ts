// Rows of notes with title, folder and score. A row opens to show the passage that matched.
import { Menu, setIcon, type HoverParent } from "obsidian";
import type { Hit } from "../index/note-index";
import type KindredNotesPlugin from "../main";
import { noteTitle } from "../text/prepare";
import { colourStyle, folderOf, percent } from "./words";

export const HOVER_SOURCE = "kindred-notes";

export class NoteList {
  readonly el: HTMLElement;
  private readonly rows = new Map<string, HTMLElement>();
  private readonly unfolded = new Set<string>();
  private from = "";
  private shown = "";

  constructor(
    parent: HTMLElement,
    private readonly plugin: KindredNotesPlugin,
    private readonly hoverParent: HoverParent,
    private readonly point: (path: string | undefined) => void = () => undefined, // the mouse is on this row
  ) {
    this.el = parent.createDiv({ cls: "kindred-list" });
  }

  // from: what the list belongs to, the path of a note or the text of a search.
  show(hits: Hit[], from: string): void {
    const { core } = this.plugin;
    const key = JSON.stringify([from, hits.map((h) => [h.path, percent(h.score), h.line, core.colourOf(h.path)])]);
    if (key === this.shown) return;
    if (from !== this.from) this.unfolded.clear();
    this.shown = key;
    this.from = from;
    this.rows.clear();
    this.el.empty();
    for (const hit of hits) this.addRow(hit);
  }

  mark(path: string | undefined): void {
    for (const [other, row] of this.rows) row.toggleClass("is-marked", other === path);
  }

  reveal(path: string): void {
    this.rows.get(path)?.scrollIntoView({ block: "nearest" });
  }

  focusFirst(): void {
    this.rows.values().next().value?.focus();
  }

  private addRow(hit: Hit): void {
    const { app, core } = this.plugin;
    const item = this.el.createDiv({ cls: "tree-item kindred-row" });
    const row = item.createDiv({ cls: "tree-item-self is-clickable mod-collapsible", attr: { tabindex: "0", draggable: "true" } });
    this.rows.set(hit.path, row);
    const arrow = row.createDiv({ cls: "tree-item-icon collapse-icon", attr: { "aria-label": "Show the matching passage" } });
    setIcon(arrow, "right-triangle");
    row.createDiv({ cls: "kindred-dot", attr: { style: colourStyle(core.colourOf(hit.path)) } });
    const inner = row.createDiv({ cls: "tree-item-inner" });
    inner.createDiv({ cls: "kindred-title", text: noteTitle(hit.path) });
    const folder = folderOf(hit.path);
    if (folder) inner.createDiv({ cls: "kindred-folder", text: folder });
    row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: percent(hit.score) });

    let passage: HTMLElement | undefined;
    const fold = (open: boolean): void => {
      item.toggleClass("is-collapsed", !open);
      arrow.toggleClass("is-collapsed", !open);
      row.setAttribute("aria-expanded", String(open));
      if (open) this.unfolded.add(hit.path);
      else this.unfolded.delete(hit.path);
      if (open && !passage) passage = this.addPassage(item, hit);
      passage?.toggle(open);
    };
    fold(this.unfolded.has(hit.path));

    arrow.addEventListener("click", (event) => {
      event.stopPropagation();
      fold(!this.unfolded.has(hit.path));
    });
    row.addEventListener("click", (event) => this.plugin.openNote(hit.path, event));
    row.addEventListener("auxclick", (event) => {
      if (event.button === 1) this.plugin.openNote(hit.path, event);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this.plugin.openNote(hit.path, event);
      else if (event.key === "ArrowRight") fold(true);
      else if (event.key === "ArrowLeft") fold(false);
      else if (event.key === "ArrowDown") (item.nextElementSibling?.firstElementChild as HTMLElement | undefined)?.focus();
      else if (event.key === "ArrowUp") (item.previousElementSibling?.firstElementChild as HTMLElement | undefined)?.focus();
      else return;
      event.preventDefault();
    });
    row.addEventListener("mouseenter", () => this.point(hit.path));
    row.addEventListener("mouseleave", () => this.point(undefined));
    row.addEventListener("mouseover", (event) => {
      app.workspace.trigger("hover-link", { event, source: HOVER_SOURCE, hoverParent: this.hoverParent, targetEl: row, linktext: hit.path, sourcePath: "", state: { scroll: hit.line } });
    });
    row.addEventListener("contextmenu", (event) => {
      const file = app.vault.getFileByPath(hit.path);
      if (!file) return;
      event.preventDefault();
      const menu = new Menu();
      app.workspace.handleLinkContextMenu(menu, hit.path, "");
      menu.showAtMouseEvent(event);
    });
    row.addEventListener("dragstart", (event) => {
      const file = app.vault.getFileByPath(hit.path);
      if (file) event.dataTransfer?.setData("text/plain", app.fileManager.generateMarkdownLink(file, app.workspace.getActiveFile()?.path ?? ""));
    });
  }

  private addPassage(item: HTMLElement, hit: Hit): HTMLElement {
    const el = item.createDiv({ cls: "tree-item-children" }).createDiv({ cls: "kindred-passage" });
    void this.plugin.core.passage(hit).then((passage) => {
      if (!passage) {
        el.setText("This note has a title only.");
        return;
      }
      if (passage.heading) el.createDiv({ cls: "kindred-passage-heading", text: passage.heading });
      el.createDiv({ text: passage.text });
      el.addClass("is-clickable");
      el.setAttribute("aria-label", "Go to this passage");
      el.addEventListener("click", (event) => {
        if (el.ownerDocument.getSelection()?.isCollapsed !== false) this.plugin.openNote(hit.path, event, passage.line);
      });
    });
    return el;
  }
}
