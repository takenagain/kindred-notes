// The options of the Topics page: a panel in the look of Obsidian's graph controls (its own classes, so both pages match).
import { debounce, Setting, setIcon, SearchComponent } from "obsidian";
import type { GraphOptions } from "../settings-data";

const FILTER_MS = 300; // the filter is applied once typing pauses

type Change = (patch: Partial<GraphOptions>) => void;

export class GraphOptionsPanel {
  readonly el: HTMLElement;

  // change: called with the options that changed. restore: the standard options are wanted.
  constructor(
    parent: HTMLElement,
    private options: GraphOptions,
    private readonly change: Change,
    private readonly restore: () => void,
  ) {
    this.el = parent.createDiv({ cls: "graph-controls kindred-graph-options" });
    this.el.addEventListener("keydown", (event) => event.stopPropagation()); // arrow keys move the fields, not the map
    this.build();
  }

  // The options changed somewhere else (sync): show them.
  show(options: GraphOptions): void {
    this.options = options;
    this.el.empty();
    this.build();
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
    search.onChange(debounce((value: string) => this.change({ filter: value.trim() }), FILTER_MS, true));
  }

  private colours(body: HTMLElement): void {
    new Setting(body).setName("Colour by").addDropdown((d) =>
      d
        .addOptions({ topic: "Topic", part: "Part of a topic", folder: "Folder" })
        .setValue(this.options.colours)
        .onChange((value) => this.change({ colours: value as GraphOptions["colours"] })),
    );
  }

  private lines(body: HTMLElement): void {
    const o = this.options;
    this.toggle(body, "Links", o.links, (links) => ({ links }));
    this.toggle(body, "Arrows", o.arrows, (arrows) => ({ arrows }));
    this.toggle(body, "Similar notes", o.similar, (similar) => ({ similar }));
    this.slider(body, "Least similar (%)", [50, 95, 1], o.least, (least) => ({ least }));
    this.slider(body, "Line thickness", [0.3, 3, 0.1], o.lines, (lines) => ({ lines }));
  }

  private display(body: HTMLElement): void {
    const o = this.options;
    this.toggle(body, "Notes without lines", o.alone, (alone) => ({ alone }));
    this.toggle(body, "Folder and theme notes", o.hubs, (hubs) => ({ hubs }));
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
    new Setting(body).setName(name).addToggle((t) => t.setValue(value).onChange((v) => this.change(patch(v))));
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
        .onChange((v) => this.change(patch(v))),
    );
  }
}
