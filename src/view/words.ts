// Small pieces of text and style that several views share.
export const percent = (score: number): string => `${Math.round(score * 100)}%`;

export const folderOf = (path: string): string => path.split("/").slice(0, -1).join(" / ");

// styles.css has the colours, with their own values for the light and the dark theme. Notes that are not on the map are grey.
export const colourStyle = (colour: number | undefined): string => (colour === undefined ? "" : `--kindred-colour: var(--kindred-${colour})`);

export const plural = (count: number, one: string, many: string): string => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
