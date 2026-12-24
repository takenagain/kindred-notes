// What a tap, a long press, a right click and a hover do to a note on the Topics page: the card with "Open" and
// "Surroundings", the file menu, and the page preview. The map decides which note; this file says what happens to it.
import { Menu, type App, type HoverParent, type TFile, type Workspace, type WorkspaceLeaf } from "obsidian";
import type { Graph } from "./graph-model";
import { MapCard } from "./map-card";
import { Preview } from "./map-preview";
import { folderOf } from "./words";

export interface TouchActions {
  open(path: string, event: MouseEvent): void;
  surroundings(path: string): void;
}

export class MapTouch {
  private readonly card: MapCard;
  private readonly preview: Preview;
  private shownPath = ""; // the note whose card is shown, "" for none

  constructor(
    el: HTMLElement,
    parent: HoverParent,
    workspace: Workspace,
    private readonly app: App,
    private readonly leaf: WorkspaceLeaf,
    private readonly actions: TouchActions,
  ) {
    this.card = new MapCard(el, actions);
    this.preview = new Preview(parent, workspace);
  }

  // The path of the note whose card is shown, "" for none.
  get cardPath(): string {
    return this.shownPath;
  }

  // The card of a tapped note: its title, its folder and its topic.
  showCard(graph: Graph, node: number): void {
    const path = graph.path[node]!;
    const topic = graph.entries.topic[graph.entryOf.topic[node]!]?.name ?? "";
    const details = [folderOf(path), node < graph.mapCount ? topic : "Not on the map"].filter(Boolean).join(" · ");
    this.shownPath = path;
    this.card.show(path, graph.notes[node]!.title, details);
  }

  hideCard(): void {
    this.shownPath = "";
    this.card.hide();
  }

  // The page preview of a hovered note, at the mouse. Nothing for "".
  hover(event: MouseEvent, path: string, target: HTMLElement): void {
    this.preview.show(event, path, target);
  }

  hidePreview(): void {
    this.preview.hide();
  }

  // Right click, or a long press: the surroundings, then Obsidian's file menu for the note.
  menu(path: string, at: { x: number; y: number }, event?: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("Show surroundings")
        .setIcon("git-fork")
        .onClick(() => this.actions.surroundings(path)),
    );
    const file: TFile | null = this.app.vault.getFileByPath(path);
    if (file) {
      menu.addSeparator();
      this.app.workspace.trigger("file-menu", menu, file, "graph-context-menu", this.leaf);
    }
    if (event) menu.showAtMouseEvent(event);
    else menu.showAtPosition(at);
  }
}
