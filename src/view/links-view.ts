// Obsidian's graph page and its local graph, inside this plugin. The page has the Links / Topics switch.
import { ItemView, Platform, type WorkspaceLeaf } from "obsidian";
import type KindredNotesPlugin from "../main";
import { makeCoreView } from "./core-graph";
import { createModeSwitch } from "./mode-switch";

export const VIEW_LINKS = "kindred-links";
export const VIEW_LOCAL = "kindred-local-links";

const MISSING = "This version of Obsidian does not offer its graph to other plugins. You can switch on the core plugin Graph view.";

// Our types are registered here, at load, so that tabs restored at start find them.
export function registerLinkViews(plugin: KindredNotesPlugin): void {
  plugin.registerView(VIEW_LINKS, (leaf) => makePage(plugin, leaf));
  plugin.registerView(VIEW_LOCAL, (leaf) => makeLocal(plugin, leaf));
}

function makePage(plugin: KindredNotesPlugin, leaf: WorkspaceLeaf): ItemView {
  const view = makeCoreView(plugin.app, "graph", leaf, VIEW_LINKS, "Graph", Platform.isMobile) ?? new MissingView(leaf, VIEW_LINKS, "Graph");
  const bar = view.contentEl.createDiv({ cls: "kindred-mode-bar" });
  createModeSwitch(bar, "links", (mode) => void plugin.showGraph(mode, view.leaf));
  view.register(() => bar.remove());
  return view;
}

function makeLocal(plugin: KindredNotesPlugin, leaf: WorkspaceLeaf): ItemView {
  return makeCoreView(plugin.app, "localgraph", leaf, VIEW_LOCAL, "Local graph", Platform.isMobile) ?? new MissingView(leaf, VIEW_LOCAL, "Local graph");
}

// Shown when Obsidian does not offer its graph. The switch still works, so Topics stays open.
class MissingView extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private readonly type: string,
    private readonly title: string,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return this.type;
  }

  getDisplayText(): string {
    return this.title;
  }

  async onOpen(): Promise<void> {
    this.contentEl.createDiv({ cls: "kindred-graph-message", text: MISSING });
  }
}
