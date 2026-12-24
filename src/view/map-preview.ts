// Page previews on the Topics page: the page of a note opens when the mouse goes to its dot while Cmd or Ctrl is held, as
// in Obsidian's own graph. Settings → Page preview has a switch for the key.
import type { HoverLinkSource, HoverParent, HoverPopover, Workspace } from "obsidian";

export const PREVIEW_SOURCE = "kindred-topics";

export function registerPreviews(plugin: { registerHoverLinkSource(id: string, info: HoverLinkSource): void }, name: string): void {
  plugin.registerHoverLinkSource(PREVIEW_SOURCE, { display: `${name} graph`, defaultMod: true });
}

// Obsidian's popover has three fields that its typings leave out: whether the mouse is still on the target, a function
// that hides or shows the popover after that, and one that hides it at once.
interface Popover extends HoverPopover {
  onTarget?: boolean;
  transition?: () => void;
  hide?: () => void;
}

// The hover of one note. Obsidian makes the popover after a wait, and gives it to the hover's parent only when it is
// shown. Nobody can call it back before that, so a popover that comes after the mouse has left is hidden here.
class Hover implements HoverParent {
  private popover: Popover | null = null;
  private left = false;

  constructor(readonly path: string) {}

  get hoverPopover(): HoverPopover | null {
    return this.popover;
  }

  set hoverPopover(popover: HoverPopover | null) {
    this.popover = popover;
    // Obsidian is still showing it at this moment, so it is hidden right after.
    if (this.left) queueMicrotask(() => (popover as Popover | null)?.hide?.());
  }

  // The mouse is back on the note. False when there is no popover to keep.
  back(): boolean {
    if (!this.popover || this.popover.state === 3) return false;
    this.left = false;
    this.popover.onTarget = true;
    this.popover.transition?.();
    return true;
  }

  // The mouse left the note: the popover goes away after Obsidian's usual short wait, or stays while the mouse is on it.
  leave(): void {
    this.left = true;
    if (!this.popover) return;
    this.popover.onTarget = false;
    this.popover.transition?.();
  }
}

export class Preview {
  private hover: Hover | undefined;

  constructor(private readonly workspace: Workspace) {}

  // The preview of a note, at the mouse. Moving on to the same note again keeps its popover. There is no target, as in
  // Obsidian's graph: with one, Obsidian waits there for the key, and the whole map would be the target of every note.
  show(event: MouseEvent, path: string): void {
    if (this.hover?.path === path && this.hover.back()) return;
    this.hide();
    this.hover = new Hover(path);
    this.workspace.trigger("hover-link", { event, source: PREVIEW_SOURCE, hoverParent: this.hover, targetEl: null, linktext: path, sourcePath: "" });
  }

  hide(): void {
    this.hover?.leave();
  }
}
