import type { App, EventRef, Menu, WorkspaceLeaf } from "obsidian";
import { describe, expect, test, vi } from "vitest";
import { corePlugin, coreOn, loadCoreOptions, makeCoreView, onCoreSwitch, onLeafMenu, type CorePlugin } from "../src/view/core-graph";
import { arrowMode, storedMode } from "../src/view/mode-switch";

// A stand-in for the app with Obsidian's internal graph plugin. Only what core-graph.ts reads is here.
function fakeApp(graph: Partial<CorePlugin> | null): App {
  return {
    internalPlugins: { getPluginById: (id: string) => (id === "graph" ? graph : null) },
  } as unknown as App;
}

function corePluginWith(extra: Partial<CorePlugin> = {}): CorePlugin {
  return {
    enabled: false,
    instance: { options: undefined },
    views: { graph: () => ({ id: "core-graph" }), localgraph: () => ({ id: "core-local" }) },
    loadData: async () => ({ filters: { search: "x" } }),
    ...extra,
  };
}

describe("the mode that opens first", () => {
  test("links when nothing is stored, and for any text that is not topics", () => {
    expect(storedMode(null)).toBe("links");
    expect(storedMode("")).toBe("links");
    expect(storedMode("links")).toBe("links");
    expect(storedMode("<script>")).toBe("links");
  });

  test("topics when topics was used last", () => {
    expect(storedMode("topics")).toBe("topics");
  });
});

describe("arrow keys on the switch", () => {
  test("an arrow takes the other mode", () => {
    expect(arrowMode("links", "ArrowRight")).toBe("topics");
    expect(arrowMode("topics", "ArrowLeft")).toBe("links");
    expect(arrowMode("links", "ArrowDown")).toBe("topics");
  });

  test("other keys choose nothing", () => {
    expect(arrowMode("links", "Enter")).toBeUndefined();
    expect(arrowMode("links", "g")).toBeUndefined();
    expect(arrowMode("topics", " ")).toBeUndefined();
  });
});

describe("Obsidian's graph plugin", () => {
  test("is missing when the app has no internal plugins", () => {
    expect(corePlugin({} as App)).toBeUndefined();
    expect(coreOn({} as App)).toBe(false);
  });

  test("is off unless it is enabled", () => {
    expect(coreOn(fakeApp(corePluginWith({ enabled: true })))).toBe(true);
    expect(coreOn(fakeApp(corePluginWith()))).toBe(false);
  });
});

describe("the options of the core graph", () => {
  test("are read when the core plugin is off and they were never read", async () => {
    const plugin = corePluginWith();
    await loadCoreOptions(fakeApp(plugin), false);
    expect(plugin.instance!.options).toEqual({ filters: { search: "x" } });
  });

  test("are not read again on a normal start when they are there", async () => {
    const loadData = vi.fn(async () => ({ fresh: true }));
    const plugin = corePluginWith({ instance: { options: { kept: true } }, loadData });
    await loadCoreOptions(fakeApp(plugin), false);
    expect(loadData).not.toHaveBeenCalled();
    expect(plugin.instance!.options).toEqual({ kept: true });
  });

  test("are read again when the page is opened, because sync may have brought a newer file", async () => {
    const plugin = corePluginWith({ instance: { options: { old: true } }, loadData: async () => ({ fresh: true }) });
    await loadCoreOptions(fakeApp(plugin), true);
    expect(plugin.instance!.options).toEqual({ fresh: true });
  });

  test("are left to the core plugin while it is on", async () => {
    const loadData = vi.fn(async () => ({ fresh: true }));
    const plugin = corePluginWith({ enabled: true, instance: { options: { core: true } }, loadData });
    await loadCoreOptions(fakeApp(plugin), true);
    expect(loadData).not.toHaveBeenCalled();
    expect(plugin.instance!.options).toEqual({ core: true });
  });

  test("a file that cannot be read leaves what there is, and does not throw", async () => {
    const plugin = corePluginWith({ instance: { options: { old: true } }, loadData: async () => Promise.reject(new Error("gone")) });
    await expect(loadCoreOptions(fakeApp(plugin), true)).resolves.toBeUndefined();
    expect(plugin.instance!.options).toEqual({ old: true });
  });
});

describe("a view of the core graph", () => {
  test("is made by Obsidian and gets our type and title", () => {
    const view = makeCoreView(fakeApp(corePluginWith()), "graph", {} as never, "kindred-links", "Graph", true) as unknown as {
      getViewType(): string;
      getDisplayText(): string;
    };
    expect(view.getViewType()).toBe("kindred-links");
    expect(view.getDisplayText()).toBe("Graph");
  });

  test("draws with light parts, by the rules of the device", () => {
    for (const small of [true, false]) {
      const asked: unknown[] = [];
      const renderer = { initGraphics: () => undefined, destroyGraphics: () => undefined, setData: () => undefined, setRenderOptions: () => undefined };
      const own = { ...renderer };
      const plugin = corePluginWith({ views: { graph: () => ({ renderer }) } });
      makeCoreView(fakeApp(plugin), "graph", {} as never, "kindred-links", "Graph", small);
      expect(renderer.setData).not.toBe(own.setData);
      const canvas = { getContext: (...args: [kind: string, attributes: unknown]) => asked.push(args[1]) };
      (renderer.initGraphics as (canvas: unknown) => void)(canvas);
      canvas.getContext("webgl2", { antialias: true });
      expect(asked).toEqual([small ? { antialias: false, depth: false, stencil: false } : { antialias: true }]);
    }
  });

  test("is not made when Obsidian does not offer it", () => {
    expect(makeCoreView(fakeApp(null), "localgraph", {} as never, "kindred-local-links", "Local graph", true)).toBeUndefined();
  });

  test("is not made when Obsidian's creator throws", () => {
    const plugin = corePluginWith({
      views: {
        graph: () => {
          throw new Error("no options");
        },
      },
    });
    expect(makeCoreView(fakeApp(plugin), "graph", {} as never, "kindred-links", "Graph", true)).toBeUndefined();
  });
});

// A stand-in for a view of the core graph after Obsidian made it: its close, and a renderer with a Pixi app. The app
// is destroyed like Pixi does it (its renderer goes to null). With `frameOnPage` false, the renderer leaves the app
// alone, as Obsidian's graph does on the iOS canvas path and when its frame has already been taken off the page.
function fakeGraphView(calls: string[], options: { frameOnPage?: boolean; fails?: boolean; noRenderer?: boolean } = {}) {
  const app = {
    renderer: { events: { setTargetElement: vi.fn(() => calls.push("events")) } } as { events: unknown } | null,
    destroy: vi.fn<(removeView: boolean, options: object) => void>(() => {
      calls.push("app.destroy");
      app.renderer = null;
    }),
  };
  const renderer: { px: typeof app | null; destroyGraphics: () => void } = {
    px: app,
    destroyGraphics: () => {
      calls.push("destroyGraphics");
      if (options.fails) throw new Error("no frame");
      renderer.px = null;
      if (options.frameOnPage !== false && app.renderer) app.destroy(true, { children: true, texture: true, baseTexture: true });
    },
  };
  // The close of Obsidian's view: the test keeps this spy, because the view's own close is replaced by the wrapper.
  const close = vi.fn(async () => {
    calls.push("close");
  });
  const view = {
    renderer: options.noRenderer ? undefined : renderer,
    getViewType: () => "kindred-links",
    getDisplayText: () => "Graph",
    close,
  };
  return { view, app, renderer, close };
}

describe("the graph of a closed view", () => {
  const graphWith = (view: unknown) => {
    const plugin = corePluginWith({ views: { graph: () => view } });
    return makeCoreView(fakeApp(plugin), "graph", {} as never, "kindred-links", "Graph", true) as unknown as { close(): Promise<void> };
  };

  test("the Pixi app is destroyed before the view's own close takes the element away", async () => {
    const calls: string[] = [];
    const { view, app } = fakeGraphView(calls);
    await graphWith(view).close();
    expect(app.destroy).toHaveBeenCalledTimes(1);
    expect(calls.indexOf("app.destroy")).toBeLessThan(calls.indexOf("close"));
  });

  test("the app is destroyed with its children, textures and base textures, as the graph does it", async () => {
    const calls: string[] = [];
    const { view, app } = fakeGraphView(calls);
    await graphWith(view).close();
    expect(app.destroy).toHaveBeenCalledWith(true, { children: true, texture: true, baseTexture: true });
  });

  test("an app that the graph left alive, with its frame off the page, is destroyed as well", async () => {
    const calls: string[] = [];
    const { view, app } = fakeGraphView(calls, { frameOnPage: false });
    await graphWith(view).close();
    expect(app.destroy).toHaveBeenCalledTimes(1);
    expect(app.renderer).toBeNull();
  });

  test("an app that the graph destroyed already is not destroyed twice", async () => {
    const calls: string[] = [];
    const { view, app } = fakeGraphView(calls, { frameOnPage: true });
    await graphWith(view).close();
    expect(app.destroy).toHaveBeenCalledTimes(1);
  });

  test("the view's own close still runs, and its promise is the one that comes back", async () => {
    const calls: string[] = [];
    const { view, close } = fakeGraphView(calls);
    await graphWith(view).close();
    expect(close).toHaveBeenCalledTimes(1);
    expect(calls[calls.length - 1]).toBe("close");
  });

  test("a view without a renderer closes as before, and nothing throws", async () => {
    const calls: string[] = [];
    const { view } = fakeGraphView(calls, { noRenderer: true });
    await expect(graphWith(view).close()).resolves.toBeUndefined();
    expect(calls).toEqual(["close"]);
  });

  test("a clean-up that fails does not stop the close", async () => {
    const calls: string[] = [];
    const { view } = fakeGraphView(calls, { fails: true });
    await expect(graphWith(view).close()).resolves.toBeUndefined();
    expect(calls).toContain("close");
  });
});

describe("the events of Obsidian that this plugin listens to", () => {
  test("a change of an internal plugin reaches the listener with the plugin", () => {
    const ref = { id: 1 } as unknown as EventRef;
    const on = vi.fn((_name: string, _callback: (plugin: unknown) => void) => ref);
    const listener = vi.fn();
    expect(onCoreSwitch({ internalPlugins: { on } } as unknown as App, listener)).toBe(ref);
    expect(on).toHaveBeenCalledWith("change", listener);
  });

  test("without the internal events there is no subscription, and nothing throws", () => {
    expect(onCoreSwitch({} as App, () => undefined)).toBeUndefined();
    expect(onCoreSwitch({ internalPlugins: {} } as unknown as App, () => undefined)).toBeUndefined();
    const broken = { internalPlugins: {
      on: () => {
        throw new Error("gone");
      },
    } };
    expect(onCoreSwitch(broken as unknown as App, () => undefined)).toBeUndefined();
  });

  test("the menu of a tab comes from the workspace, and is left out when the workspace has no such event", () => {
    const ref = { id: 2 } as unknown as EventRef;
    const on = vi.fn((_name: string, _callback: (menu: Menu, leaf: WorkspaceLeaf) => void) => ref);
    const listener = vi.fn();
    expect(onLeafMenu({ workspace: { on } } as unknown as App, listener)).toBe(ref);
    expect(on).toHaveBeenCalledWith("leaf-menu", listener);
    expect(onLeafMenu({} as App, () => undefined)).toBeUndefined();
    expect(onLeafMenu({ workspace: {} } as unknown as App, () => undefined)).toBeUndefined();
  });
});
