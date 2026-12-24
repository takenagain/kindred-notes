// What the Topics page draws, from the map and the table of links. The graph is made again when the map or the table
// changes; the view when the options change. Both are kept until then, so that moving the mouse costs nothing.
import { getAllTags, type App } from "obsidian";
import type { GraphEdges } from "../index/edges";
import type { CurrentMap } from "../map/map-maker";
import type { GraphOptions } from "../settings-data";
import { noteTitle } from "../text/prepare";
import { buildGraph, viewOf, type Graph, type NoteFact, type View } from "./graph-model";

export class TopicsData {
  graph: Graph | undefined;
  view: View | undefined;
  private map: CurrentMap | undefined;
  private edges: GraphEdges | undefined;
  private optionKey = "";

  constructor(private readonly app: App) {}

  // Returns true when the graph was made again: node numbers then mean other notes.
  sync(map: CurrentMap | undefined, edges: GraphEdges, options: GraphOptions): boolean {
    let remade = false;
    if (!this.graph || map !== this.map || edges !== this.edges) {
      this.graph = buildGraph({ map, edges, fact: (path) => this.fact(path) });
      this.map = map;
      this.edges = edges;
      this.optionKey = "";
      remade = true;
    }
    const key = JSON.stringify(options);
    if (key !== this.optionKey || remade) {
      this.view = viewOf(this.graph, options);
      this.optionKey = key;
    }
    return remade;
  }

  // Title and tags as Obsidian reads them: the tags of the note, with or without the front matter.
  private fact(path: string): NoteFact {
    const file = this.app.vault.getFileByPath(path);
    const cache = file ? this.app.metadataCache.getFileCache(file) : null;
    return { title: noteTitle(path), tags: (cache && getAllTags(cache)) ?? [] };
  }
}
