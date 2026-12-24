// The entry of the open note as it is right now. When the note is new or was edited since the index was written, its
// changed sections are computed in memory. That is all the computing an iPad ever does for a note.
import type { NoteEntry } from "./format";
import type { NoteSource } from "./indexer";
import type { NoteIndex } from "./note-index";
import { complete, prepareNote, sameText, vectorsOf } from "./prepare-note";
import type { IndexStore } from "./store";

export class FreshNote {
  private last: NoteEntry | undefined;

  constructor(
    private readonly parts: {
      index: NoteIndex;
      store: IndexStore;
      model: { embed(texts: string[]): Promise<Int8Array> };
      vault: Pick<NoteSource, "read">;
    },
  ) {}

  async entry(path: string): Promise<NoteEntry | undefined> {
    const { index, store, model, vault } = this.parts;
    let text: string;
    try {
      text = await vault.read(path);
    } catch {
      return undefined;
    }
    const note = prepareNote(path, text, store.repeated);
    const stored = index.get(path);
    if (stored && sameText(stored, note)) return stored;
    const last = this.last?.path === path ? this.last : undefined;
    if (last && sameText(last, note)) return last;
    const [fromIndex, fromLast] = [vectorsOf(stored), vectorsOf(last)];
    this.last = await complete(note, (key) => fromIndex(key) ?? fromLast(key), (texts) => model.embed(texts));
    return this.last;
  }
}
