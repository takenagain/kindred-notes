// Small pieces of text and style that several views share.
export const percent = (score: number): string => `${Math.round(score * 100)}%`;

// The last two names say the most, and long paths do not fit.
export function folderOf(path: string): string {
  const names = path.split("/").slice(0, -1);
  return [...(names.length > 2 ? ["…"] : []), ...names.slice(-2)].join(" / ");
}

// styles.css has the colours, with their own values for the light and the dark theme. Notes that are not on the map are grey.
export const colourStyle = (colour: number | undefined): string => (colour === undefined ? "" : `--kindred-colour: var(--kindred-${colour})`);

const WHY_WAITING = {
  "": "",
  off: "",
  time: "This device has worked for three minutes and pauses for the rest of the hour. Your computer may do it sooner.",
  memory: "Obsidian ended while it worked on notes, so this device leaves them to your computer for a day. To try again now, switch this off and on.",
  many: "That is more than this device works out by itself. Your computer does it.",
};

// What a device that only reads the index did by itself, for its settings page. Empty when there is nothing to say.
export function describeOwn(done: number, waiting: number, reason: keyof typeof WHY_WAITING): string {
  if (reason === "off") return "";
  const own = done > 0 && `${plural(done, "note is", "notes are")} newer here than in the index of your computer.`;
  const left = waiting > 0 && `${plural(waiting, "note is", "notes are")} still to be looked at.`;
  return [own, left, waiting > 0 && WHY_WAITING[reason]].filter(Boolean).join(" ");
}

export const plural = (count: number, one: string, many: string): string => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
