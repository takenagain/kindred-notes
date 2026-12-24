// The search by meaning on the Topics page: the question, the notes that answer it, and the count beside the field.
// What the map does with the notes that were found (light them, bring them into view) is the page's.
import type { Hit } from "../index/note-index";
import type { Area } from "./camera";
import type { Controls } from "./map-controls";
import { plural } from "./words";

export const FOUND = 40; // most results to light up

export interface SearchHost {
  search(question: string, accepted: (path: string) => boolean): Promise<Hit[]>;
  shown(path: string): boolean; // on the map now, and not hidden by the filter
  light(paths: string[]): number; // the page lights these notes; returns how many of them are on the map
  bringIntoView(paths: string[]): void;
  apply(): void; // the page draws again, without a result
  areaOf(entry: number): Area | undefined; // the area of a legend entry, undefined without a map
  glide(area: Area): void;
}

export class MapSearch {
  private question = "";
  private request = 0;
  private hits: string[] | undefined; // paths of the results, undefined without a search
  // The legend entry that a choice in the legend lit, -1 for none. A choice and a search clear each other.
  pick = -1;
  private groups: unknown; // the groups of the map when the choice was made: another map has other groups

  constructor(
    private readonly controls: Controls,
    private readonly host: SearchHost,
  ) {}

  // The paths of the results, undefined when there is no search.
  get found(): string[] | undefined {
    return this.hits;
  }

  // The question that was searched last, trimmed. Empty when there is none.
  get text(): string {
    return this.question;
  }

  // Ends the search: the field is empty and no result is lit. A search that is still running does not show its result.
  clear(): void {
    this.request++;
    this.question = "";
    this.hits = undefined;
    this.controls.search.setValue("");
    this.controls.count.setText("");
  }

  // A choice stays while the map has the same groups, and is dropped when another map has other ones.
  keepChoice(groups: unknown): void {
    if (groups === this.groups) return;
    this.groups = groups;
    this.pick = -1;
  }

  // Lights up one legend entry and lets the others step back. -1: none.
  pickEntry(entry: number): void {
    this.clear();
    this.pick = entry;
    this.host.apply();
    if (entry < 0) return;
    const area = this.host.areaOf(entry);
    if (area) this.host.glide(area);
  }

  clearChoice(): void {
    this.clear();
    this.pick = -1;
    this.host.apply();
  }

  // Runs the question in the field when it changed. A question that is emptied only takes the results away.
  async ask(): Promise<void> {
    const question = this.controls.search.getValue().trim();
    if (question === this.question) return;
    this.question = question;
    const request = ++this.request;
    this.controls.count.setText("");
    if (!question) {
      this.hits = undefined;
      return this.host.apply();
    }
    try {
      const found = await this.host.search(question, (path) => this.host.shown(path));
      if (request !== this.request) return;
      // Only the hits that are nearly as close as the best one.
      this.hits = found.filter((h) => h.score >= found[0]!.score * 0.8).map((h) => h.path);
      const shown = this.host.light(this.hits);
      this.controls.count.setText(plural(shown, "note", "notes"));
      this.host.bringIntoView(this.hits);
    } catch (e) {
      if (request === this.request) this.controls.count.setText(e instanceof Error ? e.message : String(e));
    }
  }
}
