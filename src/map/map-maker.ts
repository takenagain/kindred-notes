// Makes the map (on a computer) and says where every note is on it (everywhere).
import { DIMENSIONS } from "../index/format";
import type { NoteSource } from "../index/indexer";
import type { NoteIndex } from "../index/note-index";
import { prepareNote } from "../index/prepare-note";
import type { IndexStore } from "../index/store";
import { noteTitle, titleWords } from "../text/prepare";
import type { MapInput, MapResult } from "./build";
import { chooseColours, matchGroups } from "./colours";
import { Namer, rankWords, toNames, type Word } from "./names";
import { MAP_FORMAT, type StoredGroup, type StoredMap } from "./types";

export interface MapNote {
  path: string;
  x: number;
  y: number;
  group: number;
  subgroup: number;
}

export interface CurrentMap {
  notes: MapNote[];
  groups: StoredGroup[];
}

interface Parts {
  index: NoteIndex;
  store: IndexStore;
  vault: Pick<NoteSource, "read">;
  engine: { map(input: MapInput): Promise<MapResult>; embed(texts: string[], asQuestions: boolean): Promise<Int8Array> };
  includes: (path: string) => boolean;
  links: () => Iterable<{ from: string; to: string }>; // the links of the vault, as Obsidian resolved them
  pause: () => Promise<void>;
}

const FOLDER_WEIGHT = 0.15; // on the map, folders only decide between places that fit equally well
const WORDS_PER_NAME = 3;
const WORDS_TO_TRY = 20; // per group
const TEXTS_AT_ONCE = 64;
const SAME = 0.8; // words that are closer to each other than this say the same
const MOST_NEW_NOTES = 300; // more than that are not placed one by one: the map is made again

export class MapMaker {
  constructor(private readonly parts: Parts) {}

  // So many notes came or went that the map should be made again.
  isOld(): boolean {
    const { store } = this.parts;
    if (!store.map) return true;
    const now = new Set(this.paths());
    const then = new Set(store.map.notes.map((n) => n[0]));
    let different = 0;
    for (const path of now) if (!then.has(path)) different++;
    for (const path of then) if (!now.has(path)) different++;
    return different > Math.max(10, now.size / 100);
  }

  async build(): Promise<void> {
    const { index, store, vault, engine, pause } = this.parts;
    const { paths, vectors } = index.vectors(this.parts.includes, FOLDER_WEIGHT);
    const old = store.map;
    const before = new Map(old?.notes.map((n) => [n[0], n]));
    const positions = old ? Float32Array.from(paths.flatMap((p) => before.get(p)?.slice(1, 3) as number[] | undefined ?? [NaN, NaN])) : null;
    const made = await engine.map({ count: paths.length, vectors, positions, unit: old?.unit ?? 0, links: linkedPairs(paths, this.parts.links()) });

    const count = made.groups.reduce((m, g) => Math.max(m, g), -1) + 1;
    const parents = new Array<number>(count).fill(-1);
    const place = paths.map((_p, i) => count + made.subgroups[i]!);
    place.forEach((s, i) => (parents[s] = made.groups[i]!));
    const namer = new Namer(parents);
    for (const [i, path] of paths.entries()) {
      const text = await vault.read(path).catch(() => "");
      const note = prepareNote(path, text, store.repeated);
      const title = noteTitle(path);
      const words = titleWords(title);
      namer.add([made.groups[i]!, place[i]!], title, path.slice(0, Math.max(0, path.lastIndexOf("/"))), note.inputs.map((input) => (input.startsWith(words) ? input.slice(words.length) : input)).join("\n"));
      if (i % 40 === 39) await pause();
    }
    const members = parents.map(() => [] as number[]);
    paths.forEach((_p, i) => {
      members[made.groups[i]!]!.push(i);
      members[place[i]!]!.push(i);
    });
    const names = await this.chooseNames(namer, parents, members, vectors);

    const oldGroups = new Map(old?.notes.map((n) => [n[0], n[3]]));
    const colours = chooseColours(made.touching.slice(0, count), matchGroups(paths, made.groups, oldGroups).map((g) => (g === undefined ? undefined : old!.groups[g]!.colour)));
    const middle = (list: number[], axis: number): number => {
      const sorted = list.map((i) => made.positions[i * 2 + axis]!).sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)]!;
    };
    const groups: StoredGroup[] = parents.map((parent, g) => ({
      name: names[g]!,
      parent,
      colour: colours[parent >= 0 ? parent : g]!,
      x: middle(members[g]!, 0),
      y: middle(members[g]!, 1),
      size: members[g]!.length,
    }));
    const map: StoredMap = {
      format: MAP_FORMAT,
      made: new Date().toISOString(),
      unit: made.unit,
      notes: paths.map((p, i) => [p, made.positions[i * 2]!, made.positions[i * 2 + 1]!, made.groups[i]!, place[i]!]),
      groups,
    };
    await store.saveMap(map);
  }

  // The map with the notes of today: deleted ones are gone, new ones lie among the notes they are related to.
  current(): CurrentMap | undefined {
    const { index, store } = this.parts;
    const { map } = store;
    if (!map) return undefined;
    const present = new Set(this.paths());
    const notes = map.notes.filter((n) => present.has(n[0])).map(([path, x, y, group, subgroup]) => ({ path, x, y, group, subgroup }));
    const placed = new Map(notes.map((n) => [n.path, n]));
    const missing = [...present].filter((p) => !placed.has(p));
    if (missing.length <= MOST_NEW_NOTES) {
      for (const path of missing) {
        const near = index.relatedTo(index.get(path)!, 3, (p) => placed.has(p)).map((h) => placed.get(h.path)!);
        if (near.length === 0) continue;
        const mean = (axis: "x" | "y"): number => near.reduce((s, n) => s + n[axis], 0) / near.length;
        notes.push({ path, x: mean("x"), y: mean("y"), group: near[0]!.group, subgroup: near[0]!.subgroup });
      }
    }
    return { notes, groups: map.groups };
  }

  // The model compares words with notes as if the words were a search: the best words find this group and not the notes around it.
  private async chooseNames(namer: Namer, parents: number[], members: number[][], vectors: Float32Array): Promise<string[]> {
    const lists = parents.map((_p, g) => namer.words(g, WORDS_TO_TRY));
    const forms = [...new Set(lists.flat().map((word) => word.form))];
    const parts: Promise<Int8Array>[] = [];
    for (let i = 0; i < forms.length; i += TEXTS_AT_ONCE) parts.push(this.parts.engine.embed(forms.slice(i, i + TEXTS_AT_ONCE), true));
    const found = await Promise.all(parts);
    const meanings = new Map(
      forms.map((form, i) => {
        const start = (i % TEXTS_AT_ONCE) * DIMENSIONS;
        return [form, Float32Array.from(found[Math.floor(i / TEXTS_AT_ONCE)]!.subarray(start, start + DIMENSIONS), (x) => x / 127)];
      }),
    );
    const meaning = (word: Word): Float32Array => meanings.get(word.form)!;

    const sums = members.map((list) => sumOf(vectors, list));
    const everything = sumOf(vectors, [...Array(vectors.length / DIMENSIONS).keys()]);
    const names = toNames(
      lists.map((words, g) => {
        const parent = parents[g]!;
        const [inside, around] = [sums[g]!, parent >= 0 ? sums[parent]! : everything];
        const size = members[g]!.length;
        const others = (parent >= 0 ? members[parent]!.length : vectors.length / DIMENSIONS) - size;
        const direction = inside.map((x, d) => x / size - (others > 0 ? (around[d]! - x) / others : 0));
        return rankWords(words, (word) => dot(meaning(word), direction), (a, b) => dot(meaning(a), meaning(b)) > SAME);
      }),
      WORDS_PER_NAME,
    );
    // A group that is not divided has one part, which is the same thing.
    return names.map((name, g) => (parents[g]! >= 0 && members[parents[g]!]!.length === members[g]!.length ? names[parents[g]!]! : name));
  }

  private paths(): string[] {
    return this.parts.index.listed().map((n) => n.path).filter(this.parts.includes);
  }
}

// Each pair of notes on the map that link to each other, once, by place in the list.
function linkedPairs(paths: string[], links: Iterable<{ from: string; to: string }>): [number, number][] {
  const at = new Map(paths.map((path, i) => [path, i]));
  const seen = new Set<number>();
  const pairs: [number, number][] = [];
  for (const { from, to } of links) {
    const [a, b] = [at.get(from), at.get(to)];
    if (a === undefined || b === undefined || a === b) continue;
    const [low, high] = [Math.min(a, b), Math.max(a, b)];
    const key = low * paths.length + high;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([low, high]);
  }
  return pairs;
}

function sumOf(vectors: Float32Array, notes: number[]): Float32Array {
  const sum = new Float32Array(DIMENSIONS);
  for (const i of notes) for (let d = 0; d < DIMENSIONS; d++) sum[d]! += vectors[i * DIMENSIONS + d]!;
  return sum;
}

const dot = (a: Float32Array, b: Float32Array): number => a.reduce((sum, x, d) => sum + x * b[d]!, 0);
