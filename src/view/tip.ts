// A small label at a point of the graph or the map: the title of a note and a line about it.
export class Tip {
  private readonly el: HTMLElement;

  constructor(private readonly parent: HTMLElement) {
    this.el = parent.createDiv({ cls: "kindred-tip" });
    this.el.hide();
  }

  // x and y: in the parent. The label goes above that point, or below it when there is no room.
  show(x: number, y: number, title: string, details: string): void {
    this.el.empty();
    this.el.createDiv({ cls: "kindred-tip-title", text: title });
    if (details) this.el.createDiv({ cls: "kindred-tip-details", text: details });
    this.el.show();
    const { offsetWidth: width, offsetHeight: height } = this.el;
    const left = Math.max(4, Math.min(this.parent.clientWidth - width - 4, x - width / 2));
    const above = y - height - 12;
    this.el.setCssStyles({ left: `${left}px`, top: `${above >= 4 ? above : y + 14}px` });
  }

  hide(): void {
    this.el.hide();
  }
}
