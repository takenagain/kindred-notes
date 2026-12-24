// Names for groups of notes: the words that many notes of a group share and few others have.
import { words } from "../text/words";

const TITLE = 1;
const FOLDER = 0.7; // folders do not decide which notes belong together, but their names are good words for a group
const TEXT = 0.4; // a word in the text says less than one in the title
const WEAKEST = 0.35; // a further word must say at least this much of what the first one says
const PAIR = 0.6; // two words are taken for one of them if they say at least this much of what that one says

const DULL = new Set(
  (
    "also and any are because been being but can come could das dem den der des die does doing done during each ein eine einem " +
    "einen einer etc even every few first for from für get give going good got had has have having her here him his http https " +
    "ich ihr image into ist its just keep know last later less let like made make making many may mehr mit more most much must " +
    "need never new next nicht now off often old one only other our out over own per please put same say see seen set she should " +
    "sich sie sind some something still such sure take than that the their them then there these they thing things this those " +
    "through too two und under until use used using very via von want was way week well went were what when where which while who " +
    "whose why will with within without won't would www yes yet you your zu zum zur january february march april june july august " +
    "september october november december monday tuesday wednesday thursday friday saturday sunday jan feb mar apr jun jul aug sep " +
    "oct nov dec today yesterday tomorrow note notes page example"
  ).split(" "),
);

interface Term {
  key: string;
  form: string;
}

// "03-March" and "2026" say when a note was written, not what it is about.
const isDull = (form: string): boolean => {
  const word = form.replace(/^[\d.,:%-]+|[\d.,:%-]+$/g, "");
  return word.length < 2 || DULL.has(word.toLowerCase()) || (word.length === 2 && word !== word.toUpperCase());
};

// The names of the two folders closest to the note that say something: "work/2026/meal-prep" gives "work" and "meal prep".
const foldersIn = (folder: string): string =>
  folder
    .split("/")
    .map((name) => name.replace(/[-_]+/g, " "))
    .filter((name) => termsIn(name, false).length > 0)
    .slice(-2)
    .join("\n");

function termsIn(text: string, pairs: boolean): Term[] {
  const out: Term[] = [];
  let before: Term | undefined;
  for (const [form] of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’+#-]*|[.,;:!?()|/\n]/gu)) {
    const key = /[\p{L}\p{N}]/u.test(form) && !isDull(form) ? words(form).join(" ") : "";
    if (!key) {
      before = undefined;
      continue;
    }
    const term = { key, form };
    out.push(term);
    if (pairs && before && before.key !== key) out.push({ key: `${before.key} ${key}`, form: `${before.form} ${form}` });
    before = term;
  }
  return out;
}

export class Namer {
  private readonly sizes: number[];
  private readonly counts: Map<string, number>[];
  private readonly all = new Map<string, number>();
  private readonly forms = new Map<string, Map<string, number>>();
  private notes = 0;

  // parents[g]: the larger group that group g is part of, -1 for none. A part is compared with the rest of its group.
  constructor(private readonly parents: number[]) {
    this.sizes = parents.map(() => 0);
    this.counts = parents.map(() => new Map<string, number>());
  }

  // One note and the groups it is in.
  add(groups: number[], title: string, folder: string, text: string): void {
    const found = new Map<string, number>();
    const take = (terms: Term[], weight: number): void => {
      const seen = new Set<string>();
      for (const { key, form } of terms) {
        if (seen.has(key)) continue;
        seen.add(key);
        found.set(key, Math.max(found.get(key) ?? 0, weight));
        let forms = this.forms.get(key);
        if (!forms) this.forms.set(key, (forms = new Map()));
        forms.set(form, (forms.get(form) ?? 0) + weight);
      }
    };
    take(termsIn(title, true), TITLE);
    take(termsIn(foldersIn(folder), true), FOLDER);
    take(termsIn(text, false), TEXT);
    this.notes++;
    for (const [key, weight] of found) this.all.set(key, (this.all.get(key) ?? 0) + weight);
    for (const g of groups) {
      this.sizes[g]!++;
      for (const [key, weight] of found) this.counts[g]!.set(key, (this.counts[g]!.get(key) ?? 0) + weight);
    }
  }

  names(wordsPerName: number): string[] {
    const used = new Set<string>();
    return this.parents.map((_p, g) => {
      const best = this.best(g, wordsPerName);
      let name = best.join(", ") || "Notes";
      name = name.charAt(0).toUpperCase() + name.slice(1);
      for (let n = 2; used.has(name); n++) name = `${name.replace(/ \d+$/, "")} ${n}`;
      used.add(name);
      return name;
    });
  }

  // The most telling terms of a group, best first.
  best(group: number, wanted: number): string[] {
    const parent = this.parents[group]!;
    const around = parent >= 0 ? this.counts[parent]! : this.all;
    const size = this.sizes[group]!;
    const others = (parent >= 0 ? this.sizes[parent]! : this.notes) - size;
    const score = ([key, n]: [string, number]): number => {
      const inside = n / size;
      const outside = ((around.get(key) ?? n) - n + 0.3) / (others + 1);
      return inside * Math.log(inside / outside);
    };
    const enough = Math.min(2, size) * TEXT;
    const ranked = [...this.counts[group]!].filter(([, n]) => n >= enough).map((e) => [e[0], score(e)] as const).filter(([, s]) => s > 0);
    ranked.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const chosen: string[] = [];
    const parts = new Set<string>();
    for (const [word, s] of ranked) {
      if (chosen.length === wanted || s < ranked[0]![1] * WEAKEST) break;
      // "meal prep" says more than "meal", even when a few more notes have only the one word.
      const key = ranked.find(([k, other]) => k.includes(" ") && k.split(" ").includes(word) && other >= s * PAIR)?.[0] ?? word;
      const own = key.split(" ");
      if (own.some((w) => parts.has(w))) continue;
      own.forEach((w) => parts.add(w));
      chosen.push(key);
    }
    return chosen.map((key) => [...this.forms.get(key)!].sort((a, b) => b[1] - a[1])[0]![0]);
  }
}
