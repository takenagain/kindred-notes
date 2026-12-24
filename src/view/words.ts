// Small pieces of text and style that several views share.
export const percent = (score: number): string => `${Math.round(score * 100)}%`;

// The last two names say the most, and long paths do not fit.
export function folderOf(path: string): string {
  const names = path.split("/").slice(0, -1);
  return [...(names.length > 2 ? ["…"] : []), ...names.slice(-2)].join(" / ");
}

// styles.css has the colours, with their own values for the light and the dark theme. Notes that are not on the map are grey.
export const colourStyle = (colour: number | undefined): string => (colour === undefined ? "" : `--kindred-colour: var(--kindred-${colour})`);

export const plural = (count: number, one: string, many: string): string => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
