import { beforeAll, describe, expect, test } from "vitest";
import { dot, repoFile, toArrayBuffer } from "./helpers";
import { readModelHeader } from "../src/engine/model-file";
import { Tokenizer } from "../src/engine/tokenizer";
import { Encoder } from "../src/engine/encoder";

interface Reference {
  text: string;
  ids: number[];
  vector: string;
}

const file = toArrayBuffer(repoFile("model/leaf-ir-256.bin"));
const references = JSON.parse(repoFile("tests/fixtures/reference.json").toString()) as Reference[];

function floats(base64: string): Float32Array {
  return new Float32Array(toArrayBuffer(Buffer.from(base64, "base64")));
}

describe("tokenizer", () => {
  const tokenizer = Tokenizer.fromModelFile(file);
  test.each(references.map((r, i) => [i, r.text.slice(0, 40), r] as const))("text %i splits like the original: %s", (_i, _t, r) => {
    expect([...tokenizer.encode(r.text)]).toEqual(r.ids);
  });
});

test("a line break separates words like a space", () => {
  const tokenizer = Tokenizer.fromModelFile(file);
  expect([...tokenizer.encode("flour\nand water")]).toEqual([...tokenizer.encode("flour and water")]);
});

describe.each(["plain", "relaxed"] as const)("encoder with the %s kernel", (kind) => {
  let encoder: Encoder;
  beforeAll(async () => {
    encoder = await Encoder.create(file, kind);
  });

  test("every vector matches the original model", () => {
    const similarities = references.map((r) => dot(encoder.embed(r.text), floats(r.vector)));
    expect(Math.min(...similarities)).toBeGreaterThan(0.995);
    expect(similarities.reduce((a, b) => a + b, 0) / similarities.length).toBeGreaterThan(0.999);
  });

  test("vectors have length 1 and do not depend on the text before", () => {
    const first = encoder.embed("a note about bread").slice();
    encoder.embed("x ".repeat(600));
    const again = encoder.embed("a note about bread");
    expect([...again]).toEqual([...first]);
    expect(dot(first, first)).toBeCloseTo(1, 5);
  });

  test("a question goes in with the model's own prompt", () => {
    const header = readModelHeader(file);
    const r = references.find((x) => x.text.startsWith(header.queryPrompt) && x.text.includes("proxy"))!;
    expect(dot(encoder.embed(encoder.asQuestion("proxy 502 error")), floats(r.vector))).toBeGreaterThan(0.995);
  });
});

test("a damaged model file is refused", () => {
  expect(() => readModelHeader(new ArrayBuffer(100))).toThrow(/model/i);
});
