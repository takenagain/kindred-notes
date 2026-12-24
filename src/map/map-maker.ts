// Makes the map (on a computer) and says where every note is on it (everywhere).
import type { NoteSource } from "../index/indexer";
import type { NoteIndex } from "../index/note-index";
import { prepareNote } from "../index/prepare-note";
import type { IndexStore } from "../index/store";
import { noteTitle } from "../text/prepare";
import type { MapInput, MapResult } from "./build";
import { chooseColours, matchGroups } from "./colours";
import { Namer } from "./names";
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
  engine: { map(input: MapInput): Promise<MapResult> };
  includes: (path: string) => boolean;
  pause: () => Promise<void>;
}

const FOLDER_WEIGHT = 0.15; // on the map, folders only decide between places that fit equally well
const WORDS_PER_NAME = 3;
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
    const made = await engine.map({ count: paths.length, vectors, positions, unit: old?.unit ?? 0 });

    const count = made.groups.reduce((m, g) => Math.max(m, g), -1) + 1;
    const parents = new Array<number>(count).fill(-1);
    const place = paths.map((_p, i) => count + made.subgroups[i]!);
    place.forEach((s, i) => (parents[s] = made.groups[i]!));
    const namer = new Namer(parents);
    for (const [i, path] of paths.entries()) {
      const text = await vault.read(path).catch(() => "");
      const note = prepareNote(path, text, store.repeated);
      const title = noteTitle(path);
      namer.add([made.groups[i]!, place[i]!], title, path.slice(0, Math.max(0, path.lastIndexOf("/"))), note.inputs.map((input) => (input.startsWith(title) ? input.slice(title.length) : input)).join("\n"));
      if (i % 40 === 39) await pause();
    }
    const names = namer.names(WORDS_PER_NAME);

    const oldGroups = new Map(old?.notes.map((n) => [n[0], n[3]]));
    const colours = chooseColours(made.touching.slice(0, count), matchGroups(paths, made.groups, oldGroups).map((g) => (g === undefined ? undefined : old!.groups[g]!.colour)));
    const members = parents.map(() => [] as number[]);
    paths.forEach((_p, i) => {
      members[made.groups[i]!]!.push(i);
      members[place[i]!]!.push(i);
    });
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

  private paths(): string[] {
    return this.parts.index.listed().map((n) => n.path).filter(this.parts.includes);
  }
}
