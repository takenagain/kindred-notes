import type { App, HoverParent, Workspace } from "obsidian";
import { describe, expect, it } from "vitest";
import { setHoverSource } from "../src/view/core-graph";
import { Preview, PREVIEW_SOURCE, registerPreviews } from "../src/view/map-preview";

type Info = { display: string; defaultMod: boolean };

describe("page previews of the graph need Cmd or Ctrl, as in Obsidian's own graph", () => {
  it("Links: the source that stands in for the core plugin", () => {
    const sources: Record<string, Info> = {};
    const app = { workspace: { registerHoverLinkSource: (id: string, info: Info) => (sources[id] = info) } } as unknown as App;
    setHoverSource(app, true);
    expect(sources.graph).toEqual({ display: "Graph view", defaultMod: true });
  });

  it("Topics: the source of the plugin", () => {
    const sources: Record<string, Info> = {};
    registerPreviews({ registerHoverLinkSource: (id, info) => void (sources[id] = info) }, "Kindred Notes");
    expect(sources[PREVIEW_SOURCE]).toEqual({ display: "Kindred Notes graph", defaultMod: true });
  });

  // With a target, Obsidian waits for the key on that target. The target would be the whole map: a press of Cmd would
  // then open the previews of all the notes that the mouse has passed.
  it("Topics: a preview has no target, so nothing waits for the key", () => {
    const { calls, preview, event } = page();
    preview.show(event, "a.md");
    preview.show(event, "b.md");
    expect(calls.map((call) => ({ ...call, hoverParent: undefined }))).toEqual(
      ["a.md", "b.md"].map((linktext) => ({ event, source: PREVIEW_SOURCE, hoverParent: undefined, targetEl: null, linktext, sourcePath: "" })),
    );
  });
});

// Obsidian's popover, as far as the previews reach it: it gives itself to its parent when it is shown, 300 ms after the
// hover, and it stays while the mouse is on the target.
class Popover {
  state = 0;
  onTarget = true;
  constructor(readonly parent: HoverParent) {}
  shown(): this {
    this.state = 1;
    (this.parent as { hoverPopover: unknown }).hoverPopover = this;
    return this;
  }
  transition(): void {
    if (this.onTarget && this.state === 2) this.state = 1;
    if (!this.onTarget && this.state === 1) this.state = 2; // it goes away after a short wait
  }
  hide(): void {
    this.state = 3;
  }
}

function page() {
  const calls: { hoverParent: HoverParent; linktext: string }[] = [];
  const workspace = { trigger: (_name: string, data: (typeof calls)[number]) => calls.push(data) } as unknown as Workspace;
  return { calls, preview: new Preview(workspace), event: {} as MouseEvent, popover: (call: number) => new Popover(calls[call]!.hoverParent) };
}

describe("a page preview on the Topics page goes when the mouse goes", () => {
  it("the mouse leaves the note: its preview goes away", () => {
    const { preview, event, popover } = page();
    preview.show(event, "a.md");
    const a = popover(0).shown();
    preview.hide();
    expect(a.state).toBe(2);
  });

  it("the mouse has left before the preview was there: it does not open", async () => {
    const { preview, event, popover } = page();
    preview.show(event, "a.md");
    preview.hide();
    const a = popover(0).shown();
    await Promise.resolve();
    expect(a.state).toBe(3);
  });

  it("the mouse goes on to another note: the first preview goes away, also when the second has none", () => {
    const { preview, event, popover } = page();
    preview.show(event, "a.md");
    const a = popover(0).shown();
    preview.show(event, "b.md"); // the key was released: Obsidian makes no popover
    expect(a.state).toBe(2);
  });

  it("a preview that the mouse passed on the way does not take the place of the one it goes to", async () => {
    const { preview, event, popover } = page();
    preview.show(event, "a.md");
    const a = popover(0).shown();
    preview.show(event, "b.md");
    preview.hide();
    const b = popover(1).shown();
    await Promise.resolve();
    expect(b.state).toBe(3);
    expect(a.state).toBe(2); // Obsidian keeps it when the mouse is on it
  });

  it("back on the same note while its preview goes away: the preview stays, and no second one is made", () => {
    const { calls, preview, event, popover } = page();
    preview.show(event, "a.md");
    const a = popover(0).shown();
    preview.hide();
    preview.show(event, "a.md");
    expect(a.state).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("back on the same note after its preview has gone, or when it had none: a new one", () => {
    const { calls, preview, event, popover } = page();
    preview.show(event, "a.md");
    preview.hide();
    preview.show(event, "a.md");
    expect(calls).toHaveLength(2);
    popover(1).shown().hide();
    preview.show(event, "a.md");
    expect(calls).toHaveLength(3);
  });
});
