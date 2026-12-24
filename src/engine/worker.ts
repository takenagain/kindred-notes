// Runs in a web worker. Holds the model and does everything that takes time.
import { buildMap } from "../map/build";
import type { Request } from "./engine";
import { Encoder } from "./encoder";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ id: number } & Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

let encoder: Encoder | undefined;

async function answer(request: Request): Promise<unknown> {
  if (request.type === "load") {
    encoder = await Encoder.create(request.file);
    return undefined;
  }
  if (request.type === "map") return buildMap(request.input);
  if (!encoder) throw new Error("The model is not loaded.");
  if (request.type === "question") return encoder.embedQuery(request.text).slice();
  const out = new Int8Array(request.texts.length * encoder.outputs);
  request.texts.forEach((text, i) => {
    const vector = encoder!.embed(text);
    for (let k = 0; k < vector.length; k++) out[i * vector.length + k] = Math.round(vector[k]! * 127);
  });
  return out;
}

scope.onmessage = ({ data }) => {
  answer(data).then(
    (result) => scope.postMessage({ id: data.id, result }),
    (error: unknown) => scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) }),
  );
};
