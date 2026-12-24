import { describe, expect, test } from "vitest";
import { decodeNotes, decodeShared, encodeNotes, encodeShared, FORMAT, shardOf, SHARDS } from "../src/index/format";
import { axis, entry, toBytes } from "./fixtures";

const notes = [
  entry("food/Bröd.md", [axis({ 0: 1 }), axis({ 1: 1 })], { text: "flour water", weights: [300, 20] }),
  entry("x.md", [], { generated: true }),
  entry("a/日本.md", [axis({ 2: 1 })]),
];

describe("files with notes", () => {
  test("come back as they were", () => {
    expect(decodeNotes(encodeNotes(notes))).toEqual([notes[2], notes[0], notes[1]]); // sorted by path
  });

  test("an empty file is a file without notes", () => {
    expect(decodeNotes(encodeNotes([]))).toEqual([]);
  });

  test("a cut, foreign or older file is refused", () => {
    const file = encodeNotes(notes);
    expect(decodeNotes(file.slice(0, file.byteLength - 4))).toBeNull();
    expect(decodeNotes(new ArrayBuffer(0))).toBeNull();
    expect(decodeNotes(new TextEncoder().encode("<html>not found</html>........").buffer as ArrayBuffer)).toBeNull();
    new DataView(file).setUint32(4, FORMAT + 1, true);
    expect(decodeNotes(file)).toBeNull();
  });

  test("equal notes give equal bytes", () => {
    expect(new Uint8Array(encodeNotes(notes))).toEqual(new Uint8Array(encodeNotes([...notes].reverse())));
  });
});

test("shared data comes back as it was", () => {
  const shared = { folders: new Map([["food", toBytes(axis({ 0: 1 }))], ["reading, ai", toBytes(axis({ 5: 1 }))]]), repeated: new Set([5, 4294967295]) };
  expect(decodeShared(encodeShared(shared))).toEqual(shared);
  expect(decodeShared(new ArrayBuffer(12))).toBeNull();
});

test("paths spread over all files", () => {
  const used = new Set(Array.from({ length: 2000 }, (_, i) => shardOf(`folder/note ${i}.md`)));
  expect(used.size).toBe(SHARDS);
  expect(Math.max(...used)).toBeLessThan(SHARDS);
});
