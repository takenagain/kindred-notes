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

  // Returns true when the map is another one: the colours and the chosen group then mean other things. A new table
  // only makes the graph again, the map stays and so do its groups.
  sync(map: CurrentMap | undefined, edges: GraphEdges, options: GraphOptions): boolean {
    const remade = map !== this.map;
    if (!this.graph || remade || edges !== this.edges) {
      this.graph = buildGraph({ map, edges, fact: (path) => this.fact(path), empty: (path) => this.empty(path) });
      this.map = map;
      this.edges = edges;
      this.optionKey = "";
    }
    const key = JSON.stringify(options);
    if (key !== this.optionKey) {
      this.view = viewOf(this.graph, options);
      this.optionKey = key;
    }
    return remade;
  }

  // A note without text of its own: Obsidian finds nothing in it but the front matter. Only a note that Obsidian has read
  // counts; one that is not read yet is a note of the map.
  private empty(path: string): boolean {
    const file = this.app.vault.getFileByPath(path);
    const cache = file ? this.app.metadataCache.getFileCache(file) : null;
    return !!cache && (cache.sections ?? []).every((section) => section.type === "yaml");
  }

  // Title and tags as Obsidian reads them: the tags of the note, with or without the front matter.
  private fact(path: string): NoteFact {
    const file = this.app.vault.getFileByPath(path);
    const cache = file ? this.app.metadataCache.getFileCache(file) : null;
    return { title: noteTitle(path), tags: (cache && getAllTags(cache)) ?? [] };
  }
}
