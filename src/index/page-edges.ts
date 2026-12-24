// Links and similar notes for the page. The table is as old as the last work of the computer, so what this device knows
// better takes its place: the links that Obsidian resolved, and the similar notes of notes that are newer than the table.
import { decodeEdges, SIMILAR_PER_NOTE, type GraphEdges } from "./edges";
import type { NoteEntry } from "./format";
import type { NoteIndex } from "./note-index";
import type { IndexStore } from "./store";

type Link = GraphEdges["links"][number];
type Pair = GraphEdges["similar"][number];

export interface PageEdgesParts {
  index: NoteIndex;
  store: IndexStore;
  names(): string[]; // the notes that the page may show
  links(): Link[]; // every link between files, as Obsidian resolved them
  linksVersion(): number | undefined; // another number when they may have changed, undefined until all are known
  isOwn(path: string): boolean; // the entry in the index is newer than the files
  changedAt(path: string): number;
}

const MOST_LIVE = 100; // notes compared with all others here, about a millisecond each
const MOST_COUNT = 255; // of links between two notes, as in the table

interface Made {
  file: ArrayBuffer | undefined;
  names: string[];
  table: GraphEdges | undefined;
  version: number | undefined;
  revision: number;
  edges: GraphEdges;
}

export class PageEdges {
  private made: Made | undefined;

  constructor(private readonly parts: PageEdgesParts) {}

  // A note in a folder that is left out or left off the map is no dot, so the page leaves it out here, and not in the
  // table: a change of the settings then needs no write. The same object for as long as the links and the pairs stay the same.
  current(): GraphEdges {
    const { store, index } = this.parts;
    const file = store.edgeFile;
    const names = this.parts.names();
    const version = this.parts.linksVersion();
    const { revision } = index;
    const old = this.made;
    const sameTable = old !== undefined && old.file === file && sameList(old.names, names, (a, b) => a === b);
    if (sameTable && old.version === version && old.revision === revision) return old.edges;

    const table = sameTable ? old.table : ((file && decodeEdges(file, names)) ?? undefined);
    const shown = new Set(names);
    const links = version === undefined ? (table?.links ?? []) : sameTable && old.version === version ? old.edges.links : this.liveLinks(shown);
    const similar = table && sameTable && old.revision === revision ? old.edges.similar : table ? this.withLive(table.similar, shown) : [];
    const same = old && sameList(old.edges.links, links, sameLink) && sameList(old.edges.similar, similar, samePair);
    this.made = { file, names, table, version, revision, edges: same ? old.edges : { links, similar } };
    return this.made.edges;
  }

  private liveLinks(shown: Set<string>): Link[] {
    return this.parts
      .links()
      .filter(({ from, to }) => from !== to && shown.has(from) && shown.has(to))
      .map(({ from, to, count }) => ({ from, to, count: Math.min(MOST_COUNT, count) }));
  }

  // The pairs of the table, but for notes whose text is newer, and for notes that have none in it, the ones they have now.
  private withLive(pairs: Pair[], shown: Set<string>): Pair[] {
    const { index, isOwn, changedAt } = this.parts;
    const paired = new Set(pairs.flatMap(({ a, b }) => [a, b]));
    const live = new Set(
      index
        .listed()
        .filter(({ path }) => shown.has(path) && (isOwn(path) || !paired.has(path)))
        .sort((a, b) => changedAt(b.path) - changedAt(a.path))
        .slice(0, MOST_LIVE),
    );
    if (live.size === 0) return pairs;
    const replaced = new Set([...live].map((entry) => entry.path));
    const result = pairs.filter(({ a, b }) => !replaced.has(a) && !replaced.has(b));
    const seen = new Set<string>();
    for (const entry of live) {
      for (const pair of this.nearest(entry, shown)) {
        const key = `${pair.a}\n${pair.b}`;
        if (!seen.has(key)) result.push(pair);
        seen.add(key);
      }
    }
    return result;
  }

  private nearest(entry: NoteEntry, shown: Set<string>): Pair[] {
    return this.parts.index
      .relatedTo(entry, SIMILAR_PER_NOTE, (path) => shown.has(path))
      .map(({ path, score }) => (entry.path < path ? { a: entry.path, b: path, score } : { a: path, b: entry.path, score }));
  }
}

const sameLink = (x: Link, y: Link): boolean => x.from === y.from && x.to === y.to && x.count === y.count;
const samePair = (x: Pair, y: Pair): boolean => x.a === y.a && x.b === y.b && x.score === y.score;

function sameList<T>(x: T[], y: T[], same: (a: T, b: T) => boolean): boolean {
  return x === y || (x.length === y.length && x.every((item, i) => same(item, y[i]!)));
}
