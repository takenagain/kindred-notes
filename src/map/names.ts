// Names for groups of notes: words that many notes of a group share and few others have. The map maker chooses among them by meaning.
import { words } from "../text/words";

const TITLE = 1;
const FOLDER = 0.7; // folders do not decide which notes belong together, but their names are good words for a group
const TEXT = 0.4; // a word in the text says less than one in the title
const WEAKEST = 0.35; // a further word must be worth at least this much of the first one

const DULL = new Set(
  (
    "also and another any are ask asked because been being but can come could das dem den der des die does doing done during each " +
    "ein eine einem einen einer etc even every few first following for from für get give going good got had has have having her " +
    "here herself him himself his http https ich ihr image initially into ist its itself just keep know last later less let like " +
    "main made make making many may mehr mit more most much must myself need never new next nicht now off often old one only other " +
    "others our out over own per please put represents same say see seen set she should sich sie sind some something still such " +
    "sure take than that the their them themselves then there these they thing things this those through too two und under until " +
    "use used using very via von want was way week well went were what when where which while who whose why will with within " +
    "without won't would www yes yet you your yourself zu zum zur january february march april june july august " +
    "september october november december monday tuesday wednesday thursday friday saturday sunday jan feb mar apr jun jul aug sep " +
    "oct nov dec today yesterday tomorrow note notes page example"
  ).split(" "),
);

interface Term {
  key: string; // the same for all forms of a word
  form: string;
}

export interface Word extends Term {
  weight: number; // 1 for the word that tells the group apart best, less for the others
}

// "03-March" and "2026" say when a note was written, not what it is about.
const isDull = (form: string): boolean => {
  const word = form.replace(/^[\d.,:%-]+|[\d.,:%-]+$/g, "");
  return word.length < 2 || /['’]\p{L}+$/u.test(word) || DULL.has(word.toLowerCase()) || (word.length === 2 && word !== word.toUpperCase());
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
  for (const [found] of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’+#-]*|[.,;:!?()|/\n]/gu)) {
    const form = found.replace(/['’]s?$/, "");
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
        if (!forms) this.forms.set(key, (forms = new Map<string, number>()));
        forms.set(form, (forms.get(form) ?? 0) + weight);
      }
    };
    take(termsIn(title, true), TITLE);
    take(termsIn(foldersIn(folder), true), FOLDER);
    take(termsIn(text, false), TEXT);
    this.notes++;
    for (const [key, weight] of found) this.all.set(key, (this.all.get(key) ?? 0) + weight);
    for (const g of groups) {
      this.sizes[g]++;
      for (const [key, weight] of found) this.counts[g].set(key, (this.counts[g].get(key) ?? 0) + weight);
    }
  }

  // The words that tell a group from the notes around it, best first.
  words(group: number, most: number): Word[] {
    const parent = this.parents[group];
    const around = parent >= 0 ? this.counts[parent] : this.all;
    const size = this.sizes[group];
    const others = (parent >= 0 ? this.sizes[parent] : this.notes) - size;
    const score = (key: string, n: number): number => {
      const inside = n / size;
      const outside = ((around.get(key) ?? n) - n + 0.3) / (others + 1);
      return inside * Math.log(inside / outside);
    };
    const enough = Math.min(2, size) * TEXT;
    const found = [...this.counts[group]].flatMap(([key, n]) => (n >= enough ? [{ key, score: score(key, n) }] : [])).filter((w) => w.score > 0);
    // Of words that are equally common, a pair says more than one of its halves.
    const pair = (key: string): number => (key.includes(" ") ? 1 : 0);
    found.sort((a, b) => b.score - a.score || pair(b.key) - pair(a.key) || (a.key < b.key ? -1 : 1));
    return found.slice(0, most).map((w) => ({ key: w.key, form: this.formOf(w.key), weight: w.score / found[0].score }));
  }

  private formOf(key: string): string {
    return [...this.forms.get(key)!].sort((a, b) => b[1] - a[1])[0][0];
  }
}

export interface Choice {
  form: string;
  value: number;
}

// The words that describe a group, best first. fits: how much nearer the meaning of a word is to the notes of the group than to
// the notes around it. alike: whether two words say the same.
export function rankWords(words: Word[], fits: (word: Word) => number, alike: (a: Word, b: Word) => boolean): Choice[] {
  const fit = words.map(fits);
  const best = fit.reduce((most, f) => Math.max(most, f), 0);
  const ranked = words.map((word, i) => ({ word, value: word.weight * (best > 0 ? fit[i] / best : 1) })).filter((w) => w.value > 0);
  ranked.sort((a, b) => b.value - a.value);
  const chosen: typeof ranked = [];
  for (const next of ranked) {
    const parts = next.word.key.split(" ");
    if (!chosen.some(({ word }) => word.key.split(" ").some((part) => parts.includes(part)) || alike(word, next.word))) chosen.push(next);
  }
  return chosen.map(({ word, value }) => ({ form: word.form, value }));
}

// Up to "wanted" words per group. Every group gets another name.
export function toNames(lists: Choice[][], wanted: number): string[] {
  const used = new Set<string>();
  return lists.map((list) => {
    const write = (count: number): string => {
      const text = list.slice(0, count).map((w) => w.form).join(", ") || "Notes";
      return text.charAt(0).toUpperCase() + text.slice(1);
    };
    const good = Math.min(wanted, list.filter((w) => w.value >= list[0].value * WEAKEST).length);
    let name = write(good);
    for (let count = good + 1; used.has(name) && count <= list.length; count++) name = write(count);
    const base = write(good);
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`;
    used.add(name);
    return name;
  });
}
