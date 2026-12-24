// The settings that travel with the vault.

export interface Settings {
  count: number; // related notes to show
  atBottom: boolean; // list at the bottom of every note
  leaveOut: string[]; // folders that are never suggested
  leaveOffMap: string[]; // folders that are suggested, but not on the map
  agents: boolean; // tools on the server of "Local Vault MCP"
}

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
