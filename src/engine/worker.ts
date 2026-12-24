// Runs in a web worker. Holds the model and does everything that takes time.
import { SIMILAR_PER_NOTE } from "../index/edges";
import { buildMap } from "../map/build";
import { neighbours } from "../map/neighbours";
import type { Request } from "./engine";
import { Encoder } from "./encoder";
import { GpuEncoder } from "./gpu";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ id: number } & Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

let encoder: Encoder | undefined;
let graphics: GpuEncoder | undefined;

const toBytes = (vector: Float32Array): Int8Array => Int8Array.from(vector, (x) => Math.round(x * 127));

// The graphics chip counts as usable only if it gives the same vector as the processor.
async function startGraphics(file: ArrayBuffer): Promise<boolean> {
  try {
    const made = await GpuEncoder.create(file, navigator.gpu);
    if (!made) return false;
    const text = "A short text to check whether the graphics chip and the processor agree.";
    const [a, b] = [await made.embed([text]), toBytes(encoder!.embed(text))];
    if (a.every((x, i) => Math.abs(x - b[i]!) <= 4)) graphics = made;
    else made.close();
    return graphics === made;
  } catch {
    return false;
  }
}

async function answer(request: Request): Promise<unknown> {
  if (request.type === "load") {
    encoder ??= await Encoder.create(request.file);
    return request.graphics && (await startGraphics(request.file));
  }
  if (request.type === "map") return buildMap(request.input);
  if (request.type === "near") return neighbours(request.vectors, request.count, SIMILAR_PER_NOTE);
  if (!encoder) throw new Error("The model is not loaded.");
  if (request.type === "question") return encoder.embed(encoder.asQuestion(request.text)).slice();
  const texts = request.asQuestions ? request.texts.map((text) => encoder!.asQuestion(text)) : request.texts;
  if (request.graphics) return graphics!.embed(texts);
  const out = new Int8Array(texts.length * encoder.outputs);
  texts.forEach((text, i) => out.set(toBytes(encoder!.embed(text)), i * encoder!.outputs));
  return out;
}

scope.onmessage = ({ data }) => {
  answer(data).then(
    (result) => scope.postMessage({ id: data.id, result }),
    (error: unknown) => scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) }),
  );
};
