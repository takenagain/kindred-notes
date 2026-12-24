// The controls around the Topics page: the switch and the legend at the left, the search, the icons and the options at
// the right. Only the layout and the clicks are here; what they do is the map's.
import { debounce, SearchComponent, setIcon, setTooltip } from "obsidian";
import { createModeSwitch, type Mode } from "./mode-switch";
import type { LegendItem } from "./graph-model";
import { colourStyle, plural } from "./words";

export interface Controls {
  left: HTMLElement;
  groupsButton: HTMLElement;
  groupsLabel: HTMLElement;
  legend: HTMLElement;
  search: SearchComponent;
  count: HTMLElement;
  optionsButton: HTMLElement;
  right: HTMLElement;
}

export interface ControlActions {
  mode(mode: Mode): void;
  groups(): void;
  typed(): void; // the search text changed, after a pause
  searchKey(event: KeyboardEvent): void;
  openNote(): void; // the locate icon
  wholeMap(): void;
  options(): void;
}

export const TYPING_MS = 300;

export function buildControls(el: HTMLElement, actions: ControlActions): Controls {
  const left = el.createDiv({ cls: "kindred-map-left" });
  // Above the groups button: the two can never cover each other.
  createModeSwitch(left, "topics", actions.mode);
  const groupsButton = left.createEl("button", { cls: "kindred-map-button" });
  setIcon(groupsButton.createSpan(), "list");
  const groupsLabel = groupsButton.createSpan({ text: "Groups" });
  groupsButton.addEventListener("click", actions.groups);
  const legend = left.createDiv({ cls: "kindred-map-groups" });

  const right = el.createDiv({ cls: "kindred-map-right" });
  const field = right.createDiv({ cls: "kindred-search" });
  const search = new SearchComponent(field).setPlaceholder("Search by meaning…");
  search.onChange(debounce(actions.typed, TYPING_MS, true));
  search.inputEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) search.inputEl.blur(); // closes the keyboard of a phone
    actions.searchKey(event);
  });
  const count = right.createDiv({ cls: "kindred-map-count" });
  const icons = right.createDiv({ cls: "kindred-map-icons" });
  const icon = (name: string, label: string, action: () => void): HTMLElement => {
    const b = icons.createEl("button", { cls: "clickable-icon" });
    setIcon(b, name);
    setTooltip(b, label);
    b.addEventListener("click", action);
    return b;
  };
  icon("locate-fixed", "Go to the open note", actions.openNote);
  icon("maximize", "Show everything", actions.wholeMap);
  const optionsButton = icon("sliders-horizontal", "Options", actions.options);
  optionsButton.setAttribute("aria-expanded", "false");
  return { left, groupsButton, groupsLabel, legend, search, count, optionsButton, right };
}

// The legend: one row per colour, with the number of notes on the screen. Picking a row lights its notes.
export function fillLegend(list: HTMLElement, items: LegendItem[], picked: number, pick: (entry: number) => void): void {
  list.empty();
  for (const item of items) {
    const row = list.createEl("button", { cls: "kindred-map-group", attr: { "data-group": String(item.entry) } });
    row.toggleClass("is-active", item.entry === picked);
    row.setAttribute("aria-pressed", String(item.entry === picked));
    row.createDiv({ cls: "kindred-dot", attr: { style: colourStyle(item.colour) } });
    row.createSpan({ cls: "kindred-map-group-name", text: item.name });
    row.createSpan({ cls: "kindred-map-group-size", text: item.count.toLocaleString("en") });
    row.addEventListener("click", () => pick(item.entry));
  }
  if (items.length === 0) list.createDiv({ cls: "kindred-map-count", text: plural(0, "note", "notes") });
}
