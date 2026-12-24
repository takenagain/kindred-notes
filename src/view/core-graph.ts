// Obsidian's own graph page is internal: the internal plugin "graph", its views and its options. Everything
// that touches it is in this file, and what the graph draws with is in lean-graph.ts. Each step checks what is there
// and never throws, so a future Obsidian that moves these parts only takes the Links mode away.
import type { App, EventRef, ItemView, Menu, WorkspaceLeaf } from "obsidian";
import { leanGraph } from "./lean-graph";

export type CoreKind = "graph" | "localgraph";

// The parts of the internal plugin that this plugin uses.
export interface CorePlugin {
  enabled: boolean;
  instance?: { options?: unknown; saveOptions?: () => void };
  views?: Partial<Record<CoreKind, (leaf: WorkspaceLeaf) => unknown>>;
  loadData?: () => Promise<unknown>;
}

// The core plugin's own source for page previews. Obsidian calls it "graph".
const HOVER_SOURCE = "graph";

// What this file needs from the app, without its internal types.
interface Host {
  internalPlugins?: {
    getPluginById?: (id: string) => CorePlugin | null | undefined;
    on?: (name: "change", callback: (plugin: unknown) => void) => EventRef;
  };
  workspace?: {
    registerHoverLinkSource?: (id: string, info: { display: string; defaultMod: boolean }) => void;
    unregisterHoverLinkSource?: (id: string) => void;
    on?: (name: "leaf-menu", callback: (menu: Menu, leaf: WorkspaceLeaf) => void) => EventRef;
  };
}

function host(app: App): Host {
  return app as unknown as Host;
}

export function corePlugin(app: App): CorePlugin | undefined {
  try {
    return host(app).internalPlugins?.getPluginById?.("graph") ?? undefined;
  } catch {
    return undefined;
  }
}

export function coreOn(app: App): boolean {
  return corePlugin(app)?.enabled === true;
}

// The views read their options from the instance. With the core plugin on, it reads graph.json itself. With it off,
// this does, before the first view is made, and again when a page is opened (`always`), because sync may have
// brought a newer file.
export async function loadCoreOptions(app: App, always: boolean): Promise<void> {
  const plugin = corePlugin(app);
  const instance = plugin?.instance;
  if (!plugin || !instance || !plugin.loadData) return;
  const known = instance.options !== undefined;
  if (known && (plugin.enabled || !always)) return;
  try {
    instance.options = (await plugin.loadData()) || {};
  } catch {
    // The views keep the options they have.
  }
}

// The parts of a graph's renderer that its close reaches: the Pixi app it draws with, and Obsidian's clean-up.
interface GraphRenderer {
  px?: { renderer?: unknown; destroy?: (removeView: boolean, options: object) => void } | null;
  destroyGraphics?: () => void;
}

// Obsidian closes a view by taking its element off the page first, and only then runs the view's own close. The graph
// destroys its Pixi app only while its frame is still on the page, and on the iOS canvas path it never does. The app
// then stays in memory, with the renderer, the nodes and the listeners of every graph that was closed. So the page does
// the clean-up before the element goes. What is not there is left alone, and a clean-up that throws does not stop the close.
export function releaseGraphOnClose(view: ItemView): void {
  const host = view as unknown as { close?: () => Promise<void>; renderer?: GraphRenderer };
  const close = host.close;
  if (typeof close !== "function") return;
  host.close = () => {
    const renderer = host.renderer;
    const app = renderer?.px;
    try {
      renderer?.destroyGraphics?.();
      // A destroyed app has no renderer left. The app is destroyed here only when the graph has not done it.
      if (app?.renderer && typeof app.destroy === "function") app.destroy(true, { children: true, texture: true, baseTexture: true });
    } catch {
      // The view still closes.
    }
    return close.call(view);
  };
}

// The view that Obsidian makes for one of its kinds, with our type and title. Undefined when Obsidian does not offer it.
// `small`: a device with little memory.
export function makeCoreView(app: App, kind: CoreKind, leaf: WorkspaceLeaf, type: string, title: string, small: boolean): ItemView | undefined {
  const views = corePlugin(app)?.views;
  try {
    const view = views?.[kind]?.(leaf) as ItemView | undefined;
    if (!view) return undefined;
    view.getViewType = () => type;
    view.getDisplayText = () => title;
    leanGraph((view as unknown as { renderer?: unknown }).renderer, small);
    releaseGraphOnClose(view);
    return view;
  } catch {
    return undefined;
  }
}

// The same as the time-lapse of the core graph. The view must be one that makeCoreView made.
export function startTimelapse(view: unknown): void {
  (view as { dataEngine?: { renderProgression?: () => void } }).dataEngine?.renderProgression?.();
}

// Page previews of the graph need a source when the core plugin is off. With it on, the core plugin registers its own.
// The same as that one: a preview needs Cmd or Ctrl, until the switch in Settings → Page preview says otherwise.
export function setHoverSource(app: App, on: boolean): void {
  const workspace = host(app).workspace;
  if (on) workspace?.registerHoverLinkSource?.(HOVER_SOURCE, { display: "Graph view", defaultMod: true });
  else workspace?.unregisterHoverLinkSource?.(HOVER_SOURCE);
}

// Obsidian's event for a change of an internal plugin, here: the core graph switched on or off. Undefined when Obsidian
// has no such event, so the plugin goes on without it.
export function onCoreSwitch(app: App, listen: (plugin: unknown) => void): EventRef | undefined {
  try {
    const plugins = host(app).internalPlugins;
    return typeof plugins?.on === "function" ? plugins.on("change", listen) : undefined;
  } catch {
    return undefined;
  }
}

// Obsidian's hidden event for the menu of a tab. Undefined when Obsidian has no such event.
export function onLeafMenu(app: App, listen: (menu: Menu, leaf: WorkspaceLeaf) => void): EventRef | undefined {
  try {
    const workspace = host(app).workspace;
    return typeof workspace?.on === "function" ? workspace.on("leaf-menu", listen) : undefined;
  } catch {
    return undefined;
  }
}
