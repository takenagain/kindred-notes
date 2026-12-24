// Page previews on the Topics page: the page of a note opens when the mouse rests on its dot, as in Obsidian's own graph.
// The source needs no key, so it is registered without one (see main.ts).
import type { HoverParent, HoverPopover, Workspace } from "obsidian";

export const PREVIEW_SOURCE = "kindred-topics";

// Obsidian's popover has two fields that its typings leave out: whether the mouse is still on the target, and a
// function that hides or shows the popover after that.
interface Popover extends HoverPopover {
  onTarget?: boolean;
  transition?: () => void;
}

export class Preview {
  private path = "";

  constructor(
    private readonly parent: HoverParent,
    private readonly workspace: Workspace,
  ) {}

  // The preview of a note, at the mouse. Moving on to the same note again keeps its popover.
  show(event: MouseEvent, path: string, targetEl: HTMLElement): void {
    const popover = this.parent.hoverPopover as Popover | null;
    if (popover && path === this.path && popover.state !== 3) {
      popover.onTarget = true;
      popover.transition?.();
      return;
    }
    this.path = path;
    this.workspace.trigger("hover-link", { event, source: PREVIEW_SOURCE, hoverParent: this.parent, targetEl, linktext: path, sourcePath: "" });
  }

  // The mouse left the note: its preview goes away, after Obsidian's usual short wait.
  hide(): void {
    this.path = "";
    const popover = this.parent.hoverPopover as Popover | null;
    if (!popover) return;
    popover.onTarget = false;
    popover.transition?.();
  }
}
