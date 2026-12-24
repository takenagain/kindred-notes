// The card of a note that was tapped, and the chip that names the notes around a note (surroundings).
import { setIcon } from "obsidian";

export class MapCard {
  private readonly el: HTMLElement;
  private path = "";

  constructor(
    parent: HTMLElement,
    private readonly actions: { open(path: string, event: MouseEvent): void; surroundings(path: string): void },
  ) {
    this.el = parent.createDiv({ cls: "kindred-card" });
    this.el.hide();
  }

  get shown(): boolean {
    return this.el.isShown();
  }

  show(path: string, title: string, details: string): void {
    this.path = path;
    this.el.empty();
    const text = this.el.createDiv({ cls: "kindred-card-text" });
    text.createDiv({ cls: "kindred-title", text: title });
    if (details) text.createDiv({ cls: "kindred-folder", text: details });
    const buttons = this.el.createDiv({ cls: "kindred-card-buttons" });
    buttons.createEl("button", { cls: "mod-cta", text: "Open" }).addEventListener("click", (event) => this.actions.open(path, event));
    buttons.createEl("button", { text: "Surroundings" }).addEventListener("click", () => this.actions.surroundings(path));
    this.el.show();
  }

  hide(): void {
    this.path = "";
    this.el.hide();
  }

  get note(): string {
    return this.path;
  }
}

export class SurroundChip {
  private readonly el: HTMLElement;

  constructor(
    parent: HTMLElement,
    private readonly end: () => void,
    before?: HTMLElement, // the chip goes in front of this element of the parent
  ) {
    this.el = parent.createDiv({ cls: "kindred-chip" });
    before?.before(this.el);
    this.el.hide();
  }

  show(title: string): void {
    this.el.empty();
    this.el.createSpan({ cls: "kindred-chip-title", text: `Around ${title}` });
    const close = this.el.createEl("button", { cls: "clickable-icon kindred-chip-close", attr: { "aria-label": "Show everything" } });
    setIcon(close, "x");
    close.addEventListener("click", () => this.end());
    this.el.show();
  }

  hide(): void {
    this.el.hide();
  }
}
