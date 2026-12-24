// The model file: "KNM1", the length of the header, a JSON header, then the parts. tools/model/build_model.py writes it.

export interface ModelHeader {
  name: string;
  layers: number;
  heads: number;
  hidden: number;
  inner: number;
  outputs: number;
  maxTokens: number;
  queryPrompt: string;
  parts: Record<string, [offset: number, bytes: number]>;
}

export function readModelHeader(file: ArrayBuffer): ModelHeader {
  const bytes = new Uint8Array(file);
  const length = file.byteLength >= 8 ? new DataView(file).getUint32(4, true) : 0;
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== "KNM1" || 8 + length > file.byteLength) {
    throw new Error("The model file is damaged or incomplete.");
  }
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as ModelHeader;
  for (const [offset, size] of Object.values(header.parts)) {
    if (offset + size > file.byteLength) throw new Error("The model file is damaged or incomplete.");
  }
  return header;
}
