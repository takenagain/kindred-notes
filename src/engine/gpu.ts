// Runs the model on the graphics chip through WebGPU, which is Metal on a Mac. For large amounts of text only: a single
// question is faster on the processor (encoder.ts).
import { readModelHeader } from "./model-file";
import { ROWS, shaders } from "./shaders";
import { Tokenizer } from "./tokenizer";

const TOKENS = 8192; // per round
const TEXTS = 1024;
const HIDDEN = 384;
const SLOT = 256; // uniform buffers start at multiples of this

interface Step {
  pipeline: GPUComputePipeline;
  group: GPUBindGroup;
  across: (tokens: number, texts: number) => [x: number, y: number];
}

export class GpuEncoder {
  private constructor(
    private readonly device: GPUDevice,
    private readonly tokenizer: Tokenizer,
    private readonly outputs: number,
    private readonly rounds: Step[][], // each part is handed over on its own, so that the screen stays fluid
    private readonly buffers: { tokens: GPUBuffer; sizes: GPUBuffer; result: GPUBuffer; read: GPUBuffer },
  ) {}

  // Undefined if there is no graphics chip that can do this.
  static async create(file: ArrayBuffer, gpu: GPU | undefined, options: { half?: boolean } = {}): Promise<GpuEncoder | undefined> {
    const adapter = await gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return undefined;
    const half = options.half ?? adapter.features.has("shader-f16");
    const device = await adapter.requestDevice({ requiredFeatures: half ? ["shader-f16"] : [] });
    device.pushErrorScope("out-of-memory");
    device.pushErrorScope("validation");
    const made = await build(device, file, half);
    const problem = (await device.popErrorScope()) ?? (await device.popErrorScope());
    if (problem) {
      device.destroy();
      throw new Error(problem.message);
    }
    return new GpuEncoder(device, Tokenizer.fromModelFile(file), made.outputs, made.rounds, made.buffers);
  }

  // One vector per text, as numbers from -127 to 127.
  async embed(texts: string[]): Promise<Int8Array> {
    const out = new Int8Array(texts.length * this.outputs);
    const tokens = new Uint32Array(TOKENS * 4);
    const places = new Uint32Array(TEXTS * 4);
    let used = 0;
    let first = 0; // text of this round
    for (let i = 0; i <= texts.length; i++) {
      const ids = i < texts.length ? this.tokenizer.encode(texts[i]!) : undefined;
      if (i > first && (!ids || used + ids.length > TOKENS || i - first === TEXTS)) {
        out.set(await this.round(tokens.subarray(0, used * 4), places.subarray(0, (i - first) * 4)), first * this.outputs);
        used = 0;
        first = i;
      }
      if (!ids) break;
      places.set([0, 0, used, ids.length], (i - first) * 4);
      ids.forEach((id, place) => tokens.set([id, place, used, ids.length], (used + place) * 4));
      used += ids.length;
    }
    return out;
  }

  close(): void {
    this.device.destroy();
  }

  private async round(tokens: Uint32Array<ArrayBuffer>, places: Uint32Array<ArrayBuffer>): Promise<Int8Array> {
    const { device, buffers } = this;
    const [count, texts] = [tokens.length / 4, places.length / 4];
    device.queue.writeBuffer(buffers.tokens, 0, tokens);
    device.queue.writeBuffer(buffers.tokens, TOKENS * 16, places);
    device.queue.writeBuffer(buffers.sizes, 0, Uint32Array.of(count));
    device.queue.writeBuffer(buffers.sizes, SLOT, Uint32Array.of(texts));
    for (const steps of this.rounds) {
      const commands = device.createCommandEncoder();
      const pass = commands.beginComputePass();
      for (const { pipeline, group, across } of steps) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(...across(count, texts));
      }
      pass.end();
      device.queue.submit([commands.finish()]);
    }
    const bytes = texts * this.outputs;
    const commands = device.createCommandEncoder();
    commands.copyBufferToBuffer(buffers.result, 0, buffers.read, 0, bytes);
    device.queue.submit([commands.finish()]);
    await buffers.read.mapAsync(GPUMapMode.READ, 0, bytes);
    const result = new Int8Array(buffers.read.getMappedRange(0, bytes)).slice();
    buffers.read.unmap();
    return result;
  }
}

async function build(device: GPUDevice, file: ArrayBuffer, half: boolean) {
  const header = readModelHeader(file);
  const { STORAGE, UNIFORM, COPY_DST, COPY_SRC, MAP_READ } = GPUBufferUsage;
  const vector = half ? 8 : 16; // bytes of four numbers
  const make = (size: number, usage: number): GPUBuffer => device.createBuffer({ size, usage });

  const model = make(Math.ceil(file.byteLength / 16) * 16, STORAGE | COPY_DST);
  device.queue.writeBuffer(model, 0, file, 0, Math.floor(file.byteLength / 4) * 4);
  const tokens = make((TOKENS + TEXTS) * 16, STORAGE | COPY_DST);
  const sizes = make(SLOT * 2, UNIFORM | COPY_DST);
  const jobs = make(SLOT * 64, UNIFORM | COPY_DST);
  const state = make(TOKENS * 96 * vector, STORAGE);
  const change = make(TOKENS * 96 * vector, STORAGE);
  const mixed = make(TOKENS * 96 * vector, STORAGE);
  const wide = make(TOKENS * (header.inner / 4) * vector, STORAGE);
  const result = make(TEXTS * header.outputs, STORAGE | COPY_SRC);
  const read = make(TEXTS * header.outputs, MAP_READ | COPY_DST);

  const module = device.createShaderModule({ code: shaders(half) });
  const names = ["look_up", "add_and_norm", "multiply", "attend", "gather", "finish"] as const;
  const pipelines = Object.fromEntries(
    await Promise.all(names.map(async (entryPoint) => [entryPoint, await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } })] as const)),
  ) as Record<(typeof names)[number], GPUComputePipeline>;

  const at = (name: string): number => {
    const [offset] = header.parts[name]!;
    if (offset % 16 !== 0) throw new Error("The model file has an unknown layout.");
    return offset / 16;
  };
  let slot = 0;
  const step = (
    name: (typeof names)[number],
    job: { weight?: number; scale?: number; bias?: number; positions?: number; inputs?: number; outputs?: number; offset?: number; curve?: number },
    bindings: Record<number, GPUBuffer>,
    across: Step["across"],
    perText = false,
  ): Step => {
    const offset = SLOT * slot++;
    const { weight = 0, scale = 0, bias = 0, positions = 0, inputs = 0, outputs = 0, offset: start = 0, curve = 0 } = job;
    device.queue.writeBuffer(jobs, offset, Uint32Array.of(weight, scale, bias, positions, inputs, outputs, start, curve));
    const entries: GPUBindGroupEntry[] = Object.entries(bindings).map(([binding, buffer]) => ({ binding: Number(binding), resource: { buffer } }));
    if (name !== "gather") entries.push({ binding: 0, resource: { buffer: sizes, offset: perText ? SLOT : 0, size: 16 } });
    if (name !== "attend") entries.push({ binding: 1, resource: { buffer: jobs, offset, size: 32 } });
    const pipeline = pipelines[name];
    return { pipeline, across, group: device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }) };
  };
  const perToken: Step["across"] = (n) => [Math.ceil(n / 32), 1];
  const product = (name: string, inputs: number, outputs: number, from: GPUBuffer, to: GPUBuffer, more: { stride?: number; offset?: number; curve?: number; perText?: boolean } = {}): Step =>
    step(
      "multiply",
      { weight: at(`${name}.weight`), scale: at(`${name}.scale`), bias: at(`${name}.bias`), inputs: inputs / 4, outputs: (more.stride ?? outputs) / 4, offset: (more.offset ?? 0) / 4, curve: more.curve ?? 0 },
      { 2: model, 4: from, 5: to },
      (n, texts) => [Math.ceil((more.perText ? texts : n) / (32 * ROWS)), outputs / 16],
      more.perText,
    );
  const norm = (name: string): Step => step("add_and_norm", { weight: at(`${name}.weight`), bias: at(`${name}.bias`) }, { 2: model, 4: change, 5: state }, perToken);

  const rounds: Step[][] = [
    [step("look_up", { weight: at("norm.weight"), bias: at("norm.bias"), scale: at("words.scale"), positions: at("positions"), inputs: at("words") }, { 2: model, 3: tokens, 5: state }, perToken)],
  ];
  for (let l = 0; l < header.layers; l++) {
    rounds.push([
      ...["query", "key", "value"].map((name, i) => product(`${l}.${name}`, HIDDEN, HIDDEN, state, wide, { stride: 3 * HIDDEN, offset: i * HIDDEN })),
      step("attend", {}, { 3: tokens, 4: wide, 5: mixed }, (n) => [Math.ceil(n / 32), header.heads]),
      product(`${l}.mix`, HIDDEN, HIDDEN, mixed, change),
      norm(`${l}.norm1`),
      product(`${l}.up`, HIDDEN, header.inner, state, wide, { curve: 1 }),
      product(`${l}.down`, header.inner, HIDDEN, wide, change),
      norm(`${l}.norm2`),
    ]);
  }
  rounds.push([
    step("gather", { positions: TOKENS }, { 3: tokens, 4: state, 5: mixed }, (_n, texts) => [texts, 1]),
    product("out", HIDDEN, header.outputs, mixed, change, { perText: true }),
    step("finish", { inputs: header.outputs / 4 }, { 4: change, 6: result }, (_n, texts) => [Math.ceil(texts / 32), 1], true),
  ]);
  return { outputs: header.outputs, rounds, buffers: { tokens, sizes, result, read } };
}
