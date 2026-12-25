// WordPiece for uncased BERT models. Splits a text exactly like the tokenizer the model was trained with.
import { readModelHeader } from "./model-file";

const MAX_WORD = 100;
const SPECIAL = /(\[(?:CLS|SEP|MASK|PAD|UNK)\])/;
const PIECES = /[!-/:-@[-`{-~]|\p{P}|(?:(?![!-/:-@[-`{-~]|\p{P})\S)+/gu;
const CJK = /[\u4e00-\u9fff\u3400-\u4dbf\u{20000}-\u{2a6df}\u{2a700}-\u{2b73f}\u{2b740}-\u{2b81f}\u{2b820}-\u{2ceaf}\uf900-\ufaff\u{2f800}-\u{2fa1f}]/gu;
// Control and format characters go, but not tab, line feed and carriage return.
const REMOVED = /[^\P{C}\t\n\r]|\ufffd/gu;

function normalise(text: string): string {
  let out = text.replace(REMOVED, "").replace(/\p{White_Space}/gu, " ").replace(CJK, " $& ");
  // eslint-disable-next-line no-control-regex -- the pattern means every ASCII character, control characters too
  if (/^[\x00-\x7f]*$/.test(out)) return out.toLowerCase();
  out = out.normalize("NFD").replace(/\p{Mn}/gu, "");
  // Letter by letter: JavaScript would turn a capital sigma at the end of a word into the final form.
  return Array.from(out, (c) => c.toLowerCase()).join("");
}

export class Tokenizer {
  private readonly longest: number;

  constructor(
    private readonly vocabulary: Map<string, number>,
    private readonly maxTokens: number,
  ) {
    let longest = 0;
    for (const word of vocabulary.keys()) longest = Math.max(longest, word.length);
    this.longest = longest;
  }

  static fromModelFile(file: ArrayBuffer): Tokenizer {
    const header = readModelHeader(file);
    const [offset, size] = header.parts.vocabulary;
    const words = new TextDecoder().decode(new Uint8Array(file, offset, size)).split("\n");
    if (words[words.length - 1] === "") words.pop();
    return new Tokenizer(new Map(words.map((word, i) => [word, i])), header.maxTokens);
  }

  // Token numbers with the start and end marks, cut at the length the model can read.
  encode(text: string): Int32Array {
    const ids = [this.id("[CLS]")];
    const limit = this.maxTokens - 1;
    for (const part of text.split(SPECIAL)) {
      if (ids.length >= limit) break;
      if (SPECIAL.test(part)) {
        ids.push(this.id(part));
        continue;
      }
      for (const [word] of normalise(part).matchAll(PIECES)) {
        this.splitWord(word, ids);
        if (ids.length >= limit) break;
      }
    }
    ids.length = Math.min(ids.length, limit);
    ids.push(this.id("[SEP]"));
    return Int32Array.from(ids);
  }

  // Longest match first. A word with a part that is not in the vocabulary becomes one unknown token.
  private splitWord(word: string, ids: number[]): void {
    const before = ids.length;
    if (word.length > MAX_WORD && Array.from(word).length > MAX_WORD) {
      ids.push(this.id("[UNK]"));
      return;
    }
    let start = 0;
    while (start < word.length) {
      let end = Math.min(word.length, start + this.longest);
      let id: number | undefined;
      for (; end > start; end--) {
        id = this.vocabulary.get((start > 0 ? "##" : "") + word.slice(start, end));
        if (id !== undefined) break;
      }
      if (id === undefined) {
        ids.length = before;
        ids.push(this.id("[UNK]"));
        return;
      }
      ids.push(id);
      start = end;
    }
  }

  private id(token: string): number {
    return this.vocabulary.get(token)!;
  }
}
