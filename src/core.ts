// Everything behind the views: the index, the open note, search and the map. Does not know Obsidian.
import { decodeEdges, encodeEdges, renameSimilar, similarOf, type GraphEdges } from "./index/edges";
import type { NoteSource } from "./index/indexer";
import { FreshNote } from "./index/fresh-note";
import { hash32, type NoteEntry } from "./index/format";
import { Indexer } from "./index/indexer";
import { NoteIndex, type Hit } from "./index/note-index";
import { IndexStore, type Files } from "./index/store";
import type { Engine } from "./engine/engine";
import { MapMaker, type CurrentMap, type MapNote } from "./map/map-maker";
import type { StoredGroup } from "./map/types";
import { readLines, splitSections, type Section } from "./text/prepare";

export interface Host {
  files: Files;
  folder: string; // where the index is
  vault: NoteSource;
  engine: Pick<Engine, "embed" | "question" | "map" | "near">;
  keepsIndex(): boolean; // one computer does, all other devices read
  onMap(path: string): boolean;
  linksFrom(path: string): string[]; // the notes that a note links to
  allLinks(): { from: string; to: string; count: number }[]; // every link between notes, with its count
  markdownPaths(): string[]; // every Markdown file of the vault, also those left out of the index
  linksReady(): Promise<void>; // resolves when Obsidian has all links, also when that was before this plugin loaded
  pause(): Promise<void>;
}

export interface Status {
  work: "none" | "reading" | "computing" | "map";
  done: number;
  total: number;
  problem: string; // why the last work failed
}

class Signal {
  private readonly listeners = new Set<() => void>();

  // Returns a function that ends it.
  on(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  // Nobody is told anything any more.
  close(): void {
    this.listeners.clear();
  }
}

const QUIET_MS = 30_000; // an edited note is computed when it has been left alone for this long
const AGAIN_MS = 5 * 60_000; // after a failure
const TELL_MS = 500; // after a note was renamed or deleted, so that many at once redraw the views once
const SHOW_EVERY_MS = 5_000; // during the first run, the views get the notes that are done so far

interface Drawn {
  map: CurrentMap | undefined;
  places: Map<string, MapNote>;
}

// Two maps are the same when they have the same groups and the same notes in the same places.
function sameMap(a: CurrentMap | undefined, b: CurrentMap | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.groups === b.groups &&
    a.notes.length === b.notes.length &&
    a.notes.every((n, i) => {
      const m = b.notes[i]!;
      return n.path === m.path && n.x === m.x && n.y === m.y && n.group === m.group && n.subgroup === m.subgroup;
    })
  );
}

export class Core {
  readonly index = new NoteIndex();
  readonly changed = new Signal(); // other notes or another map
  readonly progress = new Signal(); // another status
  status: Status = { work: "none", done: 0, total: 0, problem: "" };

  private readonly store: IndexStore;
  private readonly indexer: Indexer;
  private readonly maps: MapMaker;
  private readonly fresh: FreshNote;
  private readonly edited = new Map<string, number>(); // path and time of the last edit
  private telling: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private again: ReturnType<typeof setTimeout> | undefined;
  private loading: Promise<void> | undefined;
  private last: Promise<void> = Promise.resolve();
  private drawn: Drawn | undefined; // cleared when something changes
  private shown: Drawn | undefined; // what was drawn last, kept while the map and its notes are the same
  private edgeCache: { file: ArrayBuffer | undefined; names: string[]; edges: GraphEdges } | undefined;
  // The similar pairs of the table, as the table holds them: undefined until read, null when there is no usable table.
  private similar: GraphEdges["similar"] | null | undefined;
  private mapRenamed = false; // the map in memory has names that the file does not have yet
  private closed = false;

  constructor(private readonly host: Host) {
    const { files, folder, vault, engine, pause } = host;
    const { index } = this;
    this.store = new IndexStore(files, folder, index);
    this.indexer = new Indexer({ index, store: this.store, model: engine, vault, pause });
    this.maps = new MapMaker({ index, store: this.store, vault, engine, pause, includes: (path) => host.onMap(path) && vault.has(path), links: () => host.allLinks() });
    this.fresh = new FreshNote({ index, store: this.store, model: engine, vault });
    this.changed.on(() => {
      this.drawn = undefined;
    });
    let shown = 0;
    this.indexer.onProgress = ({ state, done, total }) => {
      if (state === "idle") return;
      this.say({ work: state, done, total });
      if (state === "computing" && Date.now() - shown > SHOW_EVERY_MS) {
        shown = Date.now();
        this.changed.emit();
      }
    };
  }

  // Reads the index. Only the first call does it, unless that failed.
  load(): Promise<void> {
    return (this.loading ??= this.refresh().catch((e: unknown) => {
      this.loading = undefined;
      throw e;
    }));
  }

  get isLoaded(): boolean {
    return this.loading !== undefined;
  }

  // Reads what another device wrote since the last time.
  async refresh(): Promise<void> {
    if ((await this.store.refresh()) && !this.closed) this.changed.emit();
  }

  // Compares all notes with the index, computes what is missing, and makes the map when it is out of date.
  update(): Promise<void> {
    return this.work(async () => {
      await this.load();
      await this.indexer.scan();
      await this.writeEdges(await this.makeMapIfOld());
    });
  }

  updateMap(): Promise<void> {
    return this.work(async () => {
      await this.load();
      await this.makeMap();
      await this.writeEdges(true);
    });
  }

  // Links and similar notes for the page: the table, read with the notes that are on the map. A note in a folder that is
  // left out or left off the map is no dot, so the page leaves it out here, and not in the table: a change of the
  // settings then needs no write. The same object for as long as the table and the notes stay the same.
  edges(): GraphEdges {
    const file = this.store.edgeFile;
    const names = this.host.markdownPaths().filter((path) => this.host.onMap(path) && this.host.vault.has(path));
    const kept = this.edgeCache;
    if (!kept || kept.file !== file || kept.names.length !== names.length || kept.names.some((path, i) => path !== names[i])) {
      const edges = (file && decodeEdges(file, names)) || { links: [], similar: [] };
      this.edgeCache = { file, names, edges };
    }
    return this.edgeCache!.edges;
  }

  // Also for new and deleted notes.
  noteEdited(path: string): void {
    if (this.closed || !this.host.keepsIndex()) return;
    this.edited.set(path, Date.now());
    this.wait(QUIET_MS);
    if (!this.host.vault.has(path)) this.tellSoon();
  }

  // The new name counts at once: in the entry, on the map, and in the pairs, which are kept between maps. The files are
  // written by the next task, which also compares the text.
  noteRenamed(from: string, to: string): void {
    if (this.closed || !this.host.keepsIndex()) return;
    this.indexer.rename(from, to);
    if (this.store.renameOnMap(from, to)) this.mapRenamed = true;
    const kept = this.keptSimilar([from]);
    if (kept) this.similar = renameSimilar(kept, from, to);
    this.edited.delete(from);
    this.edited.set(to, Date.now());
    this.wait(QUIET_MS);
    this.tellSoon();
  }

  // Related notes, nearest first. "show" gets the stored answer at once, and a second one if the note was edited since.
  async related(path: string, limit: number, show: (hits: Hit[]) => void, accepted?: (path: string) => boolean): Promise<void> {
    await this.load();
    const accept = this.present(accepted);
    const answer = (entry: NoteEntry): Hit[] =>
      entry.lines.length > 0 ? this.index.relatedTo(entry, limit, accept) : this.index.relatedToAll(this.host.linksFrom(path), path, limit, accept);
    const stored = this.index.get(path);
    if (stored) show(answer(stored));
    const entry = await this.fresh.entry(path);
    if (entry && entry !== stored) show(answer(entry));
    else if (!stored) show([]);
  }

  async search(text: string, limit: number, accepted?: (path: string) => boolean): Promise<Hit[]> {
    await this.load();
    const question = text.trim();
    return question ? this.index.search(await this.host.engine.question(question), question, limit, this.present(accepted)) : [];
  }

  // On a device that only reads, the index may still list notes that were deleted or left out since.
  private present(accepted: (path: string) => boolean = () => true): (path: string) => boolean {
    return (path) => this.host.vault.has(path) && accepted(path);
  }

  // The text that a hit is about. Undefined for a note without text, or one that is gone.
  async passage(hit: Hit): Promise<Section | undefined> {
    const text = await this.host.vault.read(hit.path).catch(() => "");
    const sections = splitSections(readLines(text).lines, (key) => this.store.repeated.has(hash32(key)));
    // By its line, because the note may have changed since. A long line can hold several sections.
    const there = sections[hit.section];
    return there?.line === hit.line ? there : (sections.find((s) => s.line === hit.line) ?? there);
  }

  map(): CurrentMap | undefined {
    return this.draw().map;
  }

  // The large group that a note is in, undefined for a note that is not on the map.
  groupOf(path: string): StoredGroup | undefined {
    const { map, places } = this.draw();
    const note = places.get(path);
    return note && map!.groups[note.group];
  }

  // Place in the palette.
  colourOf(path: string): number | undefined {
    return this.groupOf(path)?.colour;
  }

  get madeOn(): Date | undefined {
    return this.store.map && new Date(this.store.map.made);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.again);
    clearTimeout(this.telling);
    this.changed.close();
    this.progress.close();
  }

  // The same object while the map and the notes it shows are the same: the index changes while it is computed, and the
  // page keeps the group and the card that the user chose.
  private draw(): Drawn {
    if (!this.drawn) {
      const map = this.maps.current();
      if (!this.shown || !sameMap(this.shown.map, map)) this.shown = { map, places: new Map(map?.notes.map((n) => [n.path, n])) };
      this.drawn = this.shown;
    }
    return this.drawn;
  }

  private wait(ms: number): void {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.takeEdits();
    }, ms);
  }

  private tellSoon(): void {
    this.telling ??= setTimeout(() => {
      this.telling = undefined;
      this.changed.emit();
    }, TELL_MS);
  }

  private async takeEdits(): Promise<void> {
    const now = Date.now();
    const quiet = [...this.edited].filter(([, time]) => now - time >= QUIET_MS).map(([path]) => path);
    quiet.forEach((path) => this.edited.delete(path));
    if (this.edited.size > 0) this.wait(QUIET_MS - (now - Math.min(...this.edited.values())));
    if (quiet.length === 0) return;
    await this.work(async () => {
      await this.indexer.apply(quiet);
      await this.writeEdges(await this.makeMapIfOld());
    });
  }

  // The links of the map need every link, so the map waits for Obsidian.
  private async makeMap(): Promise<void> {
    this.say({ work: "map", done: 0, total: 0 });
    await this.host.linksReady();
    await this.maps.build();
    this.mapRenamed = false;
  }

  // Returns true when the map was made.
  private async makeMapIfOld(): Promise<boolean> {
    if (this.maps.isOld()) {
      await this.makeMap();
      return true;
    }
    if (this.mapRenamed) await this.store.saveMap(this.store.map!);
    this.mapRenamed = false;
    return false;
  }

  // Only the computer that keeps the index writes the table, and only when its bytes change. The similar notes are
  // compared all with all only when the map is made, or when there is no usable table: between two maps they keep
  // their scores, and only the notes that were deleted or left off the map go.
  private async writeEdges(mapMade: boolean): Promise<void> {
    await this.host.linksReady();
    const links = this.host.allLinks().filter(({ from, to }) => from.endsWith(".md") && to.endsWith(".md"));
    // The pairs of notes left out or left off the map stay in the table: edges() leaves them out when it reads, so a
    // folder that is taken back in shows its pairs again without a similar pass.
    const shown = (path: string): boolean => this.host.onMap(path) && this.host.vault.has(path);
    let similar = mapMade ? null : this.keptSimilar();
    if (!similar) {
      const { paths, vectors } = this.index.comparable(shown);
      const near = await this.host.engine.near(vectors, paths.length);
      similar = similarOf(paths, near);
    }
    this.similar = similar;
    await this.store.saveEdges(encodeEdges({ links, similar }));
  }

  // The pairs of the table, read from the file the first time. Names that were renamed since the table was written are
  // in `extra`, because the file knows the notes only by hash. Null when there is no table, or it cannot be read.
  private keptSimilar(extra: string[] = []): GraphEdges["similar"] | null {
    if (this.similar === undefined) {
      const file = this.store.edgeFile;
      if (!file) return null; // not remembered: the file may come in later
      const edges = decodeEdges(file, [...this.host.markdownPaths(), ...extra]);
      this.similar = edges ? edges.similar : null;
    }
    return this.similar;
  }

  // One after the other. A task never fails: what went wrong is in the status, and later everything is checked again.
  private work(task: () => Promise<void>): Promise<void> {
    return (this.last = this.last.then(() => this.run(task)));
  }

  private async run(task: () => Promise<void>): Promise<void> {
    if (this.closed || !this.host.keepsIndex()) return;
    let problem = "";
    try {
      await task();
    } catch (e) {
      if (this.closed) return;
      problem = e instanceof Error ? e.message : String(e);
      console.error("Kindred Notes:", e);
      clearTimeout(this.again);
      this.again = setTimeout(() => void this.update(), AGAIN_MS);
    }
    this.say({ work: "none", done: 0, total: 0, problem });
    this.changed.emit();
  }

  private say(status: Partial<Status>): void {
    this.status = { ...this.status, ...status };
    this.progress.emit();
  }
}
