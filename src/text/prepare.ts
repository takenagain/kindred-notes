// From the text of a note to the sections the model reads.

export interface Line {
  line: number; // in the file, from 0
  level: number; // of a heading, 0 for other lines
  text: string; // without markup, empty when nothing is left
}

export interface NoteText {
  lines: Line[];
  generated: boolean; // nothing but link lists that a script wrote
}

export interface Section {
  line: number;
  heading: string; // "Chapter > Part"
  text: string;
}

const MAX_CHARACTERS = 1000;
const MAX_SECTIONS = 300;
const NEW_SECTION_FROM = 250; // a heading only starts a new section when the one before has this many characters
const SHORT_REST = 80;

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[^\S\n]*(?:\r?\n|$)/;
// Blocks between "%% name:start %%" and "%% name:end %%": lists of links that a script keeps up to date.
const GENERATED = /%%\s*([\w-]+):start\b(?:(?!%%)[\s\S])*%%[\s\S]*?%%\s*\1:end\b(?:(?!%%)[\s\S])*%%/g;
const COMMENT = /%%[\s\S]*?%%/g;
const QUERY = /^(`{3,}|~{3,})[^\S\n]*(?:dataview|dataviewjs|tasks|query|base|button)\b[\s\S]*?^\1/gm;
const DRAWING_TEXT = /^#+ Text Elements[^\S\n]*\n([\s\S]*?)(?=^#+ (?:Embedded Files|Element Links|Drawing)\b|^%%|(?![\s\S]))/m;
const DATE_TITLE = /^[\d\s._:/-]{6,}$|^\d{4}-\d\d-\d\d[\s_,.-]*(?:mon|tues|wednes|thurs|fri|satur|sun)day$/i;
const LEADING_DATE = /^\d{4}-\d\d-\d\d[\s_,.-]+/;
const MONTH = /^(?:January|February|March|April|May|June|July|August|September|October|November|December)$/;

// "https://site.org/2024/how-to-bake-bread-5bcb80de" says "how to bake bread".
function wordsOfAddress(address: string): string {
  const parts = address.replace(/^https?:\/\/[^/]*/, "").replace(/[?#].*/, "").split("/");
  for (const part of parts.reverse()) {
    const found = part
      .replace(/\.\w{2,5}$/, "")
      .split(/[-_+]|%20/)
      .filter((word) => /^(?:\p{L}{2,}|\d{1,4})$/u.test(word));
    if (found.filter((word) => /^\p{L}{2}/u.test(word)).length > 1) return ` ${found.join(" ")} `;
  }
  return " ";
}

function clean(line: string): string {
  const text = line
    // The limits keep a line with thousands of open brackets from taking forever.
    .replace(/!\[\[[^\]]{0,1000}\]\]/g, " ")
    .replace(/!\[[^\]]{0,1000}\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]{0,1000})(?:\|([^\]]{0,1000}))?\]\]/g, (_all, target: string, shown?: string) => shown ?? target.split("/").pop()!.replace(/#/g, " "))
    .replace(/\[([^\]]{0,1000})\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, " $1 ")
    .replace(/<(?:\/?[a-z]|!--)[^>\n]{0,300}>/gi, " ")
    .replace(/\bdata:[\w/+.-]+[;,]\S+/g, " ")
    .replace(/https?:\/\/\S+/g, wordsOfAddress)
    .replace(/\S{60,}/g, " ")
    .replace(/^\s*(?:>\s*)*(?:[-*+]\s+(?:\[.\]\s*)?|\d+[.)]\s+)?/, "")
    .replace(/[*_`~|=]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

const newlines = (text: string): string => text.replace(/[^\n]+/g, "");

export function readLines(markdown: string): NoteText {
  const front = FRONT_MATTER.exec(markdown);
  let skipped = 0;
  let body = markdown;
  if (front) {
    skipped = newlines(front[0]).length;
    body = markdown.slice(front[0].length);
    if (front[1]!.includes("excalidraw-plugin")) {
      const drawing = DRAWING_TEXT.exec(body)?.[1] ?? "";
      const lines = drawing.split("\n").map((l) => ({ line: 0, level: 0, text: clean(l.replace(/ \^\w{8}\s*$/, "")) }));
      return { lines, generated: false };
    }
  }
  const own = body.replace(GENERATED, newlines);
  const lines = own
    .replace(QUERY, newlines)
    .replace(COMMENT, (c) => newlines(c) || " ")
    .split(/\r?\n/)
    .map((raw, i) => {
      const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
      return { line: i + skipped, level: heading ? heading[1]!.length : 0, text: clean(heading ? heading[2]! : raw) };
    });
  return { lines, generated: own.length !== body.length && lines.every((l) => !l.text) };
}

// Lines with the same key count as the same line: "Water: 3 glasses" and "Water: 12 glasses".
export function lineKey(text: string): string {
  return text.toLowerCase().replace(/\d+/g, "#");
}

export function splitSections(lines: Line[], isRepeated: (key: string) => boolean): Section[] {
  const sections: Section[] = [];
  let path: { level: number; text: string }[] = [];
  let parts: string[] = [];
  let size = 0;
  let start = 0;
  let heading = "";
  let headingLine = -1; // the heading right above, when no text came after it yet

  const flush = (): void => {
    if (parts.length > 0) sections.push({ line: start, heading, text: parts.join("\n") });
    parts = [];
    size = 0;
  };
  const begin = (line: number): void => {
    heading = path.map((p) => p.text).join(" > ");
    start = headingLine >= 0 ? headingLine : line;
  };

  for (const { line, level, text } of lines) {
    const drop = !text || isRepeated(lineKey(text));
    if (level > 0) {
      if (size >= NEW_SECTION_FROM) flush();
      path = path.filter((p) => p.level < level);
      if (!drop) path.push({ level, text });
      if (parts.length === 0) headingLine = line;
      else if (!drop) {
        parts.push(`${text}.`);
        size += text.length;
      }
      continue;
    }
    if (drop) continue;
    if (size > 0 && size + text.length > MAX_CHARACTERS) flush();
    if (parts.length === 0) begin(line);
    headingLine = -1;
    let rest = text;
    while (rest.length > MAX_CHARACTERS) {
      const space = rest.lastIndexOf(" ", MAX_CHARACTERS);
      const cut = space > 200 ? space : MAX_CHARACTERS;
      parts.push(rest.slice(0, cut));
      flush();
      rest = rest.slice(cut).trim();
      begin(line);
    }
    if (rest) {
      parts.push(rest);
      size += rest.length + 1;
    }
  }
  flush();
  const last = sections[sections.length - 1];
  const before = sections[sections.length - 2];
  if (last && before && last.text.length < SHORT_REST) {
    before.text += `\n${last.text}`;
    sections.pop();
  }
  return sections.slice(0, MAX_SECTIONS);
}

export function noteTitle(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/(?:\.excalidraw)?\.md$/, "");
}

// What a title says, without its date. Empty for a day in a journal.
export function titleWords(title: string): string {
  return DATE_TITLE.test(title) ? "" : title.replace(LEADING_DATE, "");
}

export function sectionInput(title: string, section: Section): string {
  return [titleWords(title), section.heading, section.text].filter(Boolean).join(". ");
}

// The folder names that say something: no numbers in front, no years, no months.
export function folderText(path: string): string {
  return path
    .split("/")
    .slice(0, -1)
    .map((name) => name.replace(/^\d+[-_ ]*/, ""))
    .filter((name) => /\p{L}{2}/u.test(name) && !MONTH.test(name))
    .join(", ");
}
