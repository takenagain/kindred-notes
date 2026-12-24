// The settings that travel with the vault.

export interface Settings {
  count: number; // related notes to show
  atBottom: boolean; // list at the bottom of every note
  leaveOut: string[]; // folders that are never suggested
  leaveOffMap: string[]; // folders that are suggested, but not on the map
  agents: boolean; // tools on the server of "Local Vault MCP"
  graph: GraphOptions; // the Topics page
}

// The options of the Topics page. Checked in mergeSettings like everything else.
export interface GraphOptions {
  filter: string; // words, path:, file:, tag:, see graph-filter.ts
  alone: boolean; // dots without a line
  hubs: boolean; // folder, theme and empty notes: not notes of the map, shown as hollow dots when linked
  links: boolean;
  arrows: boolean;
  similar: boolean;
  least: number; // per cent of similarity, 50 to 95
  colours: "topic" | "part" | "folder";
  titles: number; // -3 to 3: higher, titles come earlier
  dots: number; // size of dots, 0.3 to 3
  lines: number; // width of lines, 0.3 to 3
  steps: number; // steps around a note, 1 to 3
  incoming: boolean;
  outgoing: boolean;
}

export const GRAPH_DEFAULTS: GraphOptions = {
  filter: "",
  alone: true,
  hubs: false,
  links: true,
  arrows: true,
  similar: true,
  least: 75,
  colours: "topic",
  titles: 0,
  dots: 1,
  lines: 1,
  steps: 1,
  incoming: true,
  outgoing: true,
};

export const FEWEST = 5;
export const MOST = 50;

export function mergeSettings(saved: unknown): Settings {
  const s = (saved ?? {}) as Partial<Record<keyof Settings, unknown>>;
  const folders = (x: unknown): string[] => (Array.isArray(x) ? x.filter((f): f is string => typeof f === "string") : []);
  return {
    count: typeof s.count === "number" && Number.isFinite(s.count) ? Math.max(FEWEST, Math.min(MOST, Math.round(s.count))) : 20,
    atBottom: s.atBottom === true,
    leaveOut: folders(s.leaveOut),
    leaveOffMap: folders(s.leaveOffMap),
    agents: s.agents !== false,
    graph: mergeGraph(s.graph),
  };
}

const COLOURING = ["topic", "part", "folder"] as const;

function mergeGraph(saved: unknown): GraphOptions {
  const g = (saved ?? {}) as Partial<Record<keyof GraphOptions, unknown>>;
  const flag = (value: unknown, standard: boolean): boolean => (typeof value === "boolean" ? value : standard);
  // A number out of range is moved to the nearest end; a broken one gets the standard value.
  const range = (value: unknown, standard: number, low: number, high: number, whole: boolean): number => {
    if (typeof value !== "number" || !Number.isFinite(value)) return standard;
    const inside = Math.max(low, Math.min(high, value));
    return whole ? Math.round(inside) : inside;
  };
  const d = GRAPH_DEFAULTS;
  return {
    filter: typeof g.filter === "string" ? g.filter : d.filter,
    alone: flag(g.alone, d.alone),
    hubs: flag(g.hubs, d.hubs),
    links: flag(g.links, d.links),
    arrows: flag(g.arrows, d.arrows),
    similar: flag(g.similar, d.similar),
    least: range(g.least, d.least, 50, 95, true),
    colours: COLOURING.find((c) => c === g.colours) ?? d.colours,
    titles: range(g.titles, d.titles, -3, 3, true),
    dots: range(g.dots, d.dots, 0.3, 3, false),
    lines: range(g.lines, d.lines, 0.3, 3, false),
    steps: range(g.steps, d.steps, 1, 3, true),
    incoming: flag(g.incoming, d.incoming),
    outgoing: flag(g.outgoing, d.outgoing),
  };
}

// One folder per line.
export function foldersFrom(text: string): string[] {
  const folders = text.split("\n").map((line) => line.split("/").map((part) => part.trim()).filter(Boolean).join("/"));
  return [...new Set(folders.filter(Boolean))];
}

export function isInside(path: string, folders: string[]): boolean {
  return folders.some((folder) => path.startsWith(`${folder}/`));
}
