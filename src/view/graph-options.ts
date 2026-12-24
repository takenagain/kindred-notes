// The options of the Topics page: a panel in the look of Obsidian's graph controls (its own classes, so both pages match).
import { Setting, setIcon, SearchComponent } from "obsidian";
import type { GraphOptions } from "../settings-data";
import { Later } from "./later";
import { HEAD_HALF_WIDTH, headSize, LINK_ALPHA, LINK_WIDTH, SIMILAR_WIDTH } from "./map-lines";
import { lineWidth } from "./map-scale";

const FILTER_MS = 300; // the filter is applied once typing pauses
const KEY_STROKE = "var(--graph-line, var(--text-faint))"; // the colour of the lines on the map
// The sample of the key is stronger than the similar lines on the map: at the map's colour and alpha it is lost on the
// light theme (the line is thin). Its own colour and alpha are for the panel only; the width is the map's.
const KEY_SIMILAR_STROKE = "var(--text-muted)";
const KEY_SIMILAR_ALPHA = 0.9;

type Change = (patch: Partial<GraphOptions>) => void;

export class GraphOptionsPanel {
  readonly el: HTMLElement;
  private readonly later: Later;
  private keyBox: HTMLElement | undefined; // the lines key, drawn again when the thickness changes

  // change: called with the options that changed. restore: the standard options are wanted.
  constructor(
    parent: HTMLElement,
    private options: GraphOptions,
    private readonly change: Change,
    private readonly restore: () => void,
  ) {
    this.el = parent.createDiv({ cls: "graph-controls kindred-graph-options" });
    this.el.addEventListener("keydown", (event) => event.stopPropagation()); // arrow keys move the fields, not the map
    this.later = new Later(this.el.win);
    this.build();
  }

  // The options changed somewhere else (sync), or were restored: show them. A filter typed a moment ago is dropped, so it
  // cannot undo the new values.
  show(options: GraphOptions): void {
    this.later.cancel();
    this.options = options;
    this.el.empty();
    this.keyBox = undefined;
    this.build();
  }

  // Called when the panel closes: the filter typed a moment ago is not applied.
  cancelPending(): void {
    this.later.cancel();
  }

  private build(): void {
    const { el } = this;
    const sections: [string, string, (body: HTMLElement) => void, boolean][] = [
      ["filter", "Filters", (body) => this.filters(body), true],
      ["color-groups", "Colours", (body) => this.colours(body), true],
      ["lines", "Lines", (body) => this.lines(body), true],
      ["display", "Display", (body) => this.display(body), true],
      ["surroundings", "Surroundings", (body) => this.surroundings(body), false],
    ];
    for (const [kind, title, fill, open] of sections) {
      const section = el.createDiv({ cls: `tree-item graph-control-section mod-${kind}${open ? "" : " is-collapsed"}` });
      const head = section.createDiv({ cls: "tree-item-self graph-control-section-header is-clickable", attr: { tabindex: "0", role: "button", "aria-expanded": String(open) } });
      const chevron = head.createDiv({ cls: "tree-item-icon collapse-icon" + (open ? "" : " is-collapsed") });
      setIcon(chevron, "right-triangle");
      head.createDiv({ cls: "tree-item-inner", text: title });
      const body = section.createDiv({ cls: "tree-item-children" });
      fill(body);
      const toggle = (): void => {
        const collapsed = !section.hasClass("is-collapsed");
        section.toggleClass("is-collapsed", collapsed);
        chevron.toggleClass("is-collapsed", collapsed);
        head.setAttribute("aria-expanded", String(!collapsed));
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggle();
        }
      });
    }
    const foot = el.createDiv({ cls: "kindred-graph-options-foot" });
    foot.createEl("button", { text: "Restore defaults" }).addEventListener("click", () => this.restore());
  }

  private filters(body: HTMLElement): void {
    const field = body.createDiv({ cls: "setting-item mod-search-setting" });
    const holder = field.createDiv({ cls: "kindred-graph-search" });
    const search = new SearchComponent(holder).setPlaceholder("Words, path:, file:, tag:");
    search.setValue(this.options.filter);
    search.onChange((value: string) => this.later.schedule(() => this.edit({ filter: value.trim() }), FILTER_MS));
  }

  private colours(body: HTMLElement): void {
    new Setting(body).setName("Colour by").addDropdown((d) =>
      d
        .addOptions({ topic: "Topic", part: "Part of a topic", folder: "Folder" })
        .setValue(this.options.colours)
        .onChange((value) => this.edit({ colours: value as GraphOptions["colours"] })),
    );
  }

  private lines(body: HTMLElement): void {
    const o = this.options;
    this.toggle(body, "Links", o.links, (links) => ({ links }));
    this.toggle(body, "Arrows", o.arrows, (arrows) => ({ arrows }));
    this.toggle(body, "Similar notes", o.similar, (similar) => ({ similar }));
    this.slider(body, "Similar at least (%)", [50, 95, 1], o.least, (least) => ({ least }));
    this.slider(body, "Line thickness", [0.3, 3, 0.1], o.lines, (lines) => ({ lines }));
    this.lineKey(body);
  }

  // What the kinds of lines look like: the same colour, width and transparency as on the map, at zoom 1.
  private lineKey(body: HTMLElement): void {
    this.keyBox = body.createDiv({ cls: "kindred-line-key" });
    this.drawKey();
  }

  private drawKey(): void {
    const key = this.keyBox!;
    key.empty();
    key.createDiv({ cls: "kindred-line-key-note", text: "The arrow points from the note with the link to the linked note." });
    this.keyRow(key, "Link", "link");
    this.keyRow(key, "Linked both ways", "both");
    this.keyRow(key, "Similar notes", "similar");
  }

  private keyRow(parent: HTMLElement, name: string, kind: "link" | "both" | "similar"): void {
    const row = parent.createDiv({ cls: "kindred-line-key-row" });
    const svg = row.createSvg("svg", { cls: "kindred-line-key-sample", attr: { width: "40", height: "12", viewBox: "0 0 40 12", "aria-hidden": "true" } });
    const similar = kind === "similar";
    const style = `stroke: ${similar ? KEY_SIMILAR_STROKE : KEY_STROKE}; stroke-opacity: ${similar ? KEY_SIMILAR_ALPHA : LINK_ALPHA}; stroke-width: ${lineWidth(similar ? SIMILAR_WIDTH : LINK_WIDTH, this.options.lines, 1)}`;
    svg.createSvg("line", { attr: { x1: "3", y1: "6", x2: "37", y2: "6", style } });
    // Similar notes have no direction, so no heads. A head sits where the link ends, and both ends for "both".
    if (!similar) {
      const size = headSize(this.options.lines);
      const half = size * HEAD_HALF_WIDTH;
      const head = (tip: number, way: number): string => `${tip},6 ${tip - way * size},${6 - half} ${tip - way * size},${6 + half}`;
      const fill = `fill: ${KEY_STROKE}; fill-opacity: ${LINK_ALPHA}`;
      svg.createSvg("polygon", { attr: { points: head(37, 1), style: fill } });
      if (kind === "both") svg.createSvg("polygon", { attr: { points: head(3, -1), style: fill } });
    }
    row.createSpan({ text: name });
  }

  private display(body: HTMLElement): void {
    const o = this.options;
    this.toggle(body, "Notes without lines", o.alone, (alone) => ({ alone }));
    this.toggle(body, "Folder, theme and empty notes", o.hubs, (hubs) => ({ hubs }));
    this.slider(body, "Titles", [-3, 3, 1], o.titles, (titles) => ({ titles }));
    this.slider(body, "Dot size", [0.3, 3, 0.1], o.dots, (dots) => ({ dots }));
  }

  private surroundings(body: HTMLElement): void {
    const o = this.options;
    this.slider(body, "Steps", [1, 3, 1], o.steps, (steps) => ({ steps }));
    this.toggle(body, "Incoming links", o.incoming, (incoming) => ({ incoming }));
    this.toggle(body, "Outgoing links", o.outgoing, (outgoing) => ({ outgoing }));
  }

  // A switch. The value of the options is set by `patch`.
  private toggle(body: HTMLElement, name: string, value: boolean, patch: (v: boolean) => Partial<GraphOptions>): void {
    new Setting(body).setName(name).addToggle((t) => t.setValue(value).onChange((v) => this.edit(patch(v))));
  }

  // An option was changed here: the page is told, and the key of the lines is drawn with the new thickness.
  private edit(patch: Partial<GraphOptions>): void {
    this.options = { ...this.options, ...patch };
    this.change(patch);
    if ("lines" in patch && this.keyBox) this.drawKey();
  }

  // A slider from [low, high, step]. Obsidian hides the name of the last row of a section unless the row has its class.
  private slider(body: HTMLElement, name: string, [low, high, step]: [number, number, number], value: number, patch: (v: number) => Partial<GraphOptions>): void {
    const row = new Setting(body).setName(name);
    row.settingEl.addClass("mod-slider");
    row.addSlider((s) =>
      s
        .setLimits(low, high, step)
        .setValue(value)
        .setDynamicTooltip()
        .onChange((v) => this.edit(patch(v))),
    );
  }
}
