// Runs the model: text in, vector of length 1 out. The arithmetic is in native/kernel.c.
import { KERNEL_PLAIN, KERNEL_RELAXED } from "./kernel-wasm";
import { readModelHeader, type ModelHeader } from "./model-file";
import { Tokenizer } from "./tokenizer";

interface Kernel {
  memory: WebAssembly.Memory;
  heap_base(): number;
  embed(model: number, tokens: number, count: number, out: number): void;
}

const PAGE = 65536;

function decode(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export class Encoder {
  private constructor(
    private readonly kernel: Kernel,
    private readonly tokenizer: Tokenizer,
    private readonly header: ModelHeader,
    private readonly table: number,
    private readonly tokens: number,
    private readonly out: number,
  ) {}

  static async create(file: ArrayBuffer, kind?: "plain" | "relaxed"): Promise<Encoder> {
    const header = readModelHeader(file);
    const tokenizer = Tokenizer.fromModelFile(file);
    const relaxed = decode(KERNEL_RELAXED);
    const useRelaxed = kind ? kind === "relaxed" : WebAssembly.validate(relaxed);
    const { instance } = await WebAssembly.instantiate(useRelaxed ? relaxed : decode(KERNEL_PLAIN), {});
    const kernel = instance.exports as unknown as Kernel;

    // On the heap: the model file as it is, the table with the addresses of its parts, room for tokens and result.
    const model = Math.ceil(kernel.heap_base() / 16) * 16;
    const table = Math.ceil((model + file.byteLength) / 16) * 16;
    const tokens = table + 4096;
    const out = tokens + header.maxTokens * 4;
    const missing = out + header.outputs * 4 - kernel.memory.buffer.byteLength;
    if (missing > 0) kernel.memory.grow(Math.ceil(missing / PAGE));
    new Uint8Array(kernel.memory.buffer).set(new Uint8Array(file), model);

    const at = (name: string): number => model + header.parts[name]![0];
    const matrix = (name: string): number[] => [at(`${name}.weight`), at(`${name}.scale`), at(`${name}.bias`)];
    const norm = (name: string): number[] => [at(`${name}.weight`), at(`${name}.bias`)];
    const addresses = [at("words"), at("words.scale"), at("positions"), ...norm("norm"), ...matrix("out"), header.outputs, header.layers];
    for (let i = 0; i < header.layers; i++) {
      for (const name of ["query", "key", "value", "mix", "up", "down"]) addresses.push(...matrix(`${i}.${name}`));
      addresses.push(...norm(`${i}.norm1`), ...norm(`${i}.norm2`));
    }
    new Uint32Array(kernel.memory.buffer, table, addresses.length).set(addresses);
    return new Encoder(kernel, tokenizer, header, table, tokens, out);
  }

  get outputs(): number {
    return this.header.outputs;
  }

  // The result is a view that the next call overwrites. Copy it to keep it.
  embed(text: string): Float32Array {
    const ids = this.tokenizer.encode(text);
    new Int32Array(this.kernel.memory.buffer, this.tokens, ids.length).set(ids);
    this.kernel.embed(this.table, this.tokens, ids.length, this.out);
    return new Float32Array(this.kernel.memory.buffer, this.out, this.header.outputs);
  }

  // Questions and search words: the model was trained with a short instruction in front of them.
  embedQuery(text: string): Float32Array {
    return this.embed(this.header.queryPrompt + text);
  }
}
