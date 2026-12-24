// The filter of the Topics page: the part of Obsidian's search that needs no text of the notes. Never throws, so a query
// that is still being typed shows what it can.

export interface FilterNote {
  path: string;
  title: string;
  tags: string[];
}

type Kind = "word" | "phrase" | "path" | "file" | "tag";
interface Term {
  kind: Kind;
  value: string;
  negate: boolean;
}

// Case and accents do not count.
const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Terms are joined by AND, groups by OR. "OR" with nothing around it makes an empty group, which is dropped.
export function readFilter(text: string): (note: FilterNote) => boolean {
  const groups = parseGroups(text)
    .map((group) => group.filter((term) => searchValue(term) !== "").map(compile))
    .filter((group) => group.length > 0);
  if (groups.length === 0) return () => true;
  return (note) => groups.some((group) => group.every((test) => test(note)));
}

function parseGroups(text: string): Term[][] {
  const groups: Term[][] = [[]];
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (/\s/.test(text[i]!)) {
      i++;
      continue;
    }
    let negate = false;
    if (text[i] === "-") {
      i++;
      if (i >= n || /\s/.test(text[i]!)) continue; // a lone minus is nothing
      negate = true;
    }
    let kind: Kind = "word";
    const operator = /^(path|file|tag):/.exec(text.slice(i));
    if (operator) {
      kind = operator[1] as Kind;
      i += operator[0].length;
    }
    let value: string;
    if (text[i] === '"') {
      // A quote that is never closed takes the rest of the text.
      const end = text.indexOf('"', i + 1);
      value = text.slice(i + 1, end < 0 ? n : end);
      i = end < 0 ? n : end + 1;
      if (kind === "word") kind = "phrase";
    } else {
      let end = i;
      while (end < n && !/\s/.test(text[end]!)) end++;
      value = text.slice(i, end);
      i = end;
      if (kind === "word" && !negate && value === "OR") {
        groups.push([]);
        continue;
      }
    }
    groups[groups.length - 1]!.push({ kind, value, negate });
  }
  return groups;
}

// What a term looks for, folded. Empty when there is nothing to look for, such as "tag:#" while typing: such a term
// is dropped, because it would hide every note.
function searchValue(term: Term): string {
  const value = fold(term.value).trim();
  // Signs are part of the phrase ("C++"), but quotes with nothing else in them have nothing to look for.
  if (term.kind === "phrase") return /[\p{L}\p{N}]/u.test(value) ? value : "";
  return term.kind === "tag" ? value.replace(/^#/, "") : value;
}

function compile(term: Term): (note: FilterNote) => boolean {
  const test = compileTest(term);
  return term.negate ? (note) => !test(note) : test;
}

function compileTest(term: Term): (note: FilterNote) => boolean {
  const value = searchValue(term);
  switch (term.kind) {
    case "word":
      return (note) => fold(note.path).includes(value) || fold(note.title).includes(value);
    // A literal part of the path and the title, so that "C++" is not "c". The newline keeps the two apart.
    case "phrase":
      return (note) => fold(`${note.path}\n${note.title}`).includes(value);
    case "path":
      return (note) => fold(note.path).includes(value);
    case "file":
      return (note) => fold(note.title).includes(value);
    case "tag":
      // A tag finds the notes with that tag and with the tags below it: "project" finds "project/work".
      return (note) =>
        note.tags.some((tag) => {
          const own = fold(tag).replace(/^#/, "");
          return own === value || own.startsWith(`${value}/`);
        });
  }
}
