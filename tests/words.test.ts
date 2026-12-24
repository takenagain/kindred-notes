import { expect, test } from "vitest";
import { countWords, packWord, wordHash, words } from "../src/text/words";

test("words are lower case, without accents, endings and filler words", () => {
  expect(words("The Runners were running to Café München in 2026")).toEqual(["runn", "runn", "cafe", "munchen", "2026"]);
});

test("counts are packed as hash and count, sorted by hash", () => {
  const packed = countWords(["bread bread", "water"]);
  expect(packed).toHaveLength(2);
  expect([...packed]).toEqual([...packed].sort((a, b) => a - b));
  expect([...packed]).toContain(packWord(wordHash(words("bread")[0]!), 2));
  expect([...packed]).toContain(packWord(wordHash(words("water")[0]!), 1));
});

test("a count does not run over its 8 bits", () => {
  expect([...countWords(["bread ".repeat(1000)])]).toEqual([packWord(wordHash(words("bread")[0]!), 255)]);
});
