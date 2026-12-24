import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function repoFile(path: string): Buffer {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)));
}

export function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}
