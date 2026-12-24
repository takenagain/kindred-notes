// The list of groups of the Topics page (the "Groups" button): one row per colour, with the notes on the screen in each.
// Built again only when its items, the entry that is picked or the colouring change.
import { fillLegend, type Controls } from "./map-controls";
import { legendOf, type Colouring, type Graph, type View } from "./graph-model";

export class GroupList {
  private key = "";

  constructor(private readonly controls: Controls) {}

  get shown(): boolean {
    return this.controls.legend.isShown();
  }

  toggle(open: boolean): void {
    this.controls.legend.toggle(open);
    this.controls.groupsButton.setAttribute("aria-expanded", String(open));
  }

  update(graph: Graph, view: View, colours: Colouring, pick: number, pickEntry: (entry: number) => void): void {
    const items = legendOf(graph, view, colours);
    const key = JSON.stringify([items, pick, colours]);
    if (key === this.key) return;
    this.key = key;
    this.controls.groupsLabel.setText(colours === "folder" ? "Folders" : "Groups");
    fillLegend(this.controls.legend, items, pick, pickEntry);
  }
}
