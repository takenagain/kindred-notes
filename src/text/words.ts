// Words for the word score: which words a note holds and how often, as 32-bit numbers (24 bits hash, 8 bits count).

const FILLERS = new Set(
  ("the a an of to in and or for is are was were do does did how what which why when i my me it its this that with on from " +
    "by as at be can should would have has had not no than into about").split(" "),
);
const ENDINGS = ["ing", "ers", "er", "ed", "es", "s"];

function stem(word: string): string {
  const ending = ENDINGS.find((e) => word.endsWith(e) && word.length - e.length >= 3);
  return ending ? word.slice(0, -ending.length) : word;
}

export function words(text: string): string[] {
  const plain = text.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "");
  return (plain.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !FILLERS.has(w)).map(stem);
}

// FNV-1a over the UTF-16 units, folded to 24 bits.
export function wordHash(word: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193);
  return ((h >>> 24) ^ h) & 0xffffff;
}

export function packWord(hash: number, count: number): number {
  return hash * 256 + Math.min(count, 255);
}

export function countWords(texts: string[]): Uint32Array {
  const counts = new Map<number, number>();
  for (const text of texts) {
    for (const word of words(text)) {
      const hash = wordHash(word);
      counts.set(hash, (counts.get(hash) ?? 0) + 1);
    }
  }
  return Uint32Array.from(counts, ([hash, count]) => packWord(hash, count)).sort();
}
