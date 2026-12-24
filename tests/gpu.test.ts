import { beforeAll, describe, expect, test } from "vitest";
import { create, globals } from "webgpu";
import { Encoder } from "../src/engine/encoder";
import { GpuEncoder } from "../src/engine/gpu";
import { dot, repoFile, toArrayBuffer } from "./helpers";

interface Reference {
  text: string;
  vector: string;
}

Object.assign(globalThis, globals);
const gpu = create([]);
const adapter = await gpu.requestAdapter().catch(() => null);

const file = toArrayBuffer(repoFile("model/leaf-ir-256.bin"));
const references = JSON.parse(repoFile("tests/fixtures/reference.json").toString()) as Reference[];
const floats = (base64: string) => new Float32Array(toArrayBuffer(Buffer.from(base64, "base64")));

function unit(bytes: Int8Array, i: number): Float32Array {
  const v = Float32Array.from(bytes.subarray(i * 256, (i + 1) * 256));
  const length = Math.hypot(...v);
  return v.map((x) => x / length);
}

// Without a GPU (most build servers) there is nothing to test here.
describe.skipIf(!adapter).each([[true], [false]])("on the graphics chip, 16-bit storage %s", (half) => {
  let encoder: GpuEncoder;
  beforeAll(async () => {
    encoder = (await GpuEncoder.create(file, gpu, { half }))!;
  });

  test("every vector matches the original model", async () => {
    const bytes = await encoder.embed(references.map((r) => r.text));
    const similarities = references.map((r, i) => dot(unit(bytes, i), floats(r.vector)));
    expect(Math.min(...similarities)).toBeGreaterThan(0.995);
    expect(similarities.reduce((a, b) => a + b, 0) / similarities.length).toBeGreaterThan(0.999);
  });

  test("a text gives the same vector alone, in company and in a batch that needs several rounds", async () => {
    const text = "a note about bread";
    const alone = await encoder.embed([text]);
    const long = "word ".repeat(600);
    const many = await encoder.embed([long, text, ...Array.from({ length: 60 }, (_, i) => `${i} ${long}`), text, ""]);
    expect(many.length).toBe(64 * 256);
    expect(dot(unit(many, 1), unit(alone, 0))).toBeGreaterThan(0.9999);
    expect(dot(unit(many, 62), unit(alone, 0))).toBeGreaterThan(0.9999);
  });

  test("agrees with the engine on the processor", async () => {
    const cpu = await Encoder.create(file);
    const texts = ["Kubernetes on Proxmox", "Rezept für Roggenbrot mit Sauerteig", "x", "人工智能 and other words", "1,234.56 € on 2026-12-24"];
    const bytes = await encoder.embed(texts);
    texts.forEach((t, i) => {
      const same = Int8Array.from(cpu.embed(t), (x) => Math.round(x * 127));
      expect(dot(unit(bytes, i), unit(same, 0))).toBeGreaterThan(0.9999);
      expect(Math.max(...same.map((x, k) => Math.abs(x - bytes[i * 256 + k]!)))).toBeLessThanOrEqual(2);
    });
  });

  test("nothing in, nothing out", async () => {
    expect((await encoder.embed([])).length).toBe(0);
  });
});

test("without a graphics chip there is no such encoder", async () => {
  expect(await GpuEncoder.create(file, undefined)).toBeUndefined();
  expect(await GpuEncoder.create(file, { requestAdapter: () => Promise.resolve(null) } as unknown as GPU)).toBeUndefined();
});
