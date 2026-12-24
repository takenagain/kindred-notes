// The colours of the theme, as the canvas needs them. Read again when the theme changes.

export interface Style {
  colours: string[]; // the eight groups
  none: string; // notes without a group
  ground: string; // background: the gap around dots, the hollow of a folder note
  text: string;
  muted: string;
  faint: string; // lines
  accent: string; // links going out of the hovered note
  font: string;
}

// Returns undefined when the plugin's own styles are not there yet.
export function readStyle(canvas: HTMLCanvasElement): Style | undefined {
  const css = canvas.win.getComputedStyle(canvas);
  const value = (name: string): string => css.getPropertyValue(name).trim();
  const colours = Array.from({ length: 8 }, (_, i) => value(`--kindred-${i}`));
  if (colours[0] === "") return undefined;
  return {
    colours,
    none: value("--text-faint"),
    ground: value("--background-primary"),
    text: value("--text-normal"),
    muted: value("--text-muted"),
    faint: value("--background-modifier-border-hover") || value("--text-faint"),
    accent: value("--interactive-accent"),
    font: css.fontFamily || "sans-serif",
  };
}
