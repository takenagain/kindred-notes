// The switch between the two graph pages, Links and Topics. It is on both pages, at the top left.
export type Mode = "links" | "topics";

// In the local storage of this device: the mode that was used last.
export const MODE_KEY = "kindred-notes-graph-mode";

const MODES: Mode[] = ["links", "topics"];
const NAMES: Record<Mode, string> = { links: "Links", topics: "Topics" };

// The mode to open when there is no choice yet, or the stored text is not a mode.
export function storedMode(text: string | null): Mode {
  return text === "topics" ? "topics" : "links";
}

// An arrow key chooses the other mode. Other keys choose nothing.
export function arrowMode(current: Mode, key: string): Mode | undefined {
  return key.startsWith("Arrow") ? MODES.find((mode) => mode !== current) : undefined;
}

// Set when an arrow key moved to the other mode: the switch of that page takes the focus, so that the keyboard stays there.
// The next switch that is made takes it and clears it, so it cannot wait for a later page.
let focusNext: Mode | undefined;

// The switch with the mode of the page at its place. `choose` changes the page.
export function createModeSwitch(parent: HTMLElement, current: Mode, choose: (mode: Mode) => void): HTMLElement {
  // No aria-label on the group: Obsidian would show it as a tooltip over the groups button.
  const group = parent.createDiv({ cls: "kindred-mode-switch", attr: { role: "radiogroup" } });
  let focus: HTMLElement | undefined;
  const takeFocus = focusNext === current;
  focusNext = undefined;
  for (const mode of MODES) {
    const active = mode === current;
    const option = group.createEl("button", {
      cls: active ? "kindred-mode-option is-active" : "kindred-mode-option",
      text: NAMES[mode],
      attr: { role: "radio", "aria-checked": String(active), tabindex: active ? "0" : "-1" },
    });
    if (active && takeFocus) focus = option;
    option.addEventListener("click", () => {
      if (!active) choose(mode);
    });
    option.addEventListener("keydown", (event) => {
      const next = arrowMode(current, event.key);
      if (!next) return;
      event.preventDefault();
      focusNext = next;
      choose(next);
    });
  }
  if (focus) {
    // The page is attached only after this returns.
    group.win.setTimeout(() => focus?.focus(), 0);
  }
  return group;
}
