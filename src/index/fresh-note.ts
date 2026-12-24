// The entry of a note on the screen as it is right now. When the note is new or was edited since the index was written, its
// changed sections are computed in memory. That is all the computing an iPad ever does for a note.
import type { NoteEntry } from "./format";
import type { NoteSource } from "./indexer";
import type { NoteIndex } from "./note-index";
import { complete, prepareNote, sameEntry, vectorsOf } from "./prepare-note";
import type { IndexStore } from "./store";

const KEPT = 8; // entries: the side panel and the lists under the open notes ask for different ones in turn

export class FreshNote {
  private readonly made = new Map<string, NoteEntry>(); // the one that was made last is at the end
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly parts: {
      index: NoteIndex;
      store: IndexStore;
      model: { embed(texts: string[]): Promise<Int8Array> };
      vault: Pick<NoteSource, "read">;
    },
  ) {}

  // One after the other, so that views that ask for the same note at the same time do not compute it twice.
  entry(path: string): Promise<NoteEntry | undefined> {
    const answer = this.last.then(() => this.make(path));
    this.last = answer.catch(() => undefined);
    return answer;
  }

  private async make(path: string): Promise<NoteEntry | undefined> {
    const { index, store, model, vault } = this.parts;
    let text: string;
    try {
      text = await vault.read(path);
    } catch {
      return undefined;
    }
    const note = prepareNote(path, text, store.repeated);
    const stored = index.get(path);
    if (stored && sameEntry(stored, note)) return stored;
    const before = this.made.get(path);
    if (before && sameEntry(before, note)) return before;
    const [fromIndex, fromBefore] = [vectorsOf(stored), vectorsOf(before)];
    const entry = await complete(note, (key) => fromIndex(key) ?? fromBefore(key), (texts) => model.embed(texts));
    this.made.delete(path);
    this.made.set(path, entry);
    if (this.made.size > KEPT) this.made.delete(this.made.keys().next().value!);
    return entry;
  }
}
