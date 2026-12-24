// The options panel and the chip of the surroundings, in the controls of the Topics page. The map says what they do;
// this file shows them, remembers whether the panel is open on this device, and keeps the panel's pending filter in check.
import type { App } from "obsidian";
import type { GraphOptions } from "../settings-data";
import { GraphOptionsPanel } from "./graph-options";
import { SurroundChip } from "./map-card";
import type { Controls } from "./map-controls";

export const PANEL_KEY = "kindred-notes-graph-options"; // "open" on this device when the options are shown

export interface PanelActions {
  change(patch: Partial<GraphOptions>): void;
  restore(): void;
  endSurroundings(): void;
}

export class MapPanels {
  private readonly panel: GraphOptionsPanel;
  private readonly chip: SurroundChip;

  constructor(
    private readonly el: HTMLElement,
    private readonly controls: Controls,
    private readonly app: App,
    options: GraphOptions,
    actions: PanelActions,
  ) {
    this.panel = new GraphOptionsPanel(controls.right, options, actions.change, actions.restore);
    this.chip = new SurroundChip(controls.left, actions.endSurroundings, controls.groupsButton);
  }

  get optionsShown(): boolean {
    return this.panel.el.isShown();
  }

  // The options changed somewhere else (sync), or were restored: the panel is made again.
  showValues(options: GraphOptions): void {
    this.panel.show(options);
  }

  // The panel opens or closes. The card moves clear of it. Remembered on this device when the user chose it.
  setOptionsOpen(open: boolean, remember: boolean): void {
    if (!open) this.panel.cancelPending();
    this.panel.el.toggle(open);
    this.el.toggleClass("is-options-open", open);
    this.controls.optionsButton.setAttribute("aria-expanded", String(open));
    if (remember) this.app.saveLocalStorage(PANEL_KEY, open ? "open" : "closed");
  }

  // The panel as it was left on this device.
  restoreOptions(): void {
    this.setOptionsOpen(this.app.loadLocalStorage(PANEL_KEY) === "open", false);
  }

  showChip(title: string): void {
    this.chip.show(title);
  }

  hideChip(): void {
    this.chip.hide();
  }
}
