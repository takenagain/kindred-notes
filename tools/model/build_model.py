"""Builds model/leaf-ir-256.bin, the file the plugin loads, from the published model.

  python build_model.py <folder with model.safetensors, vocab.txt and 2_Dense/> <output file>

Needs numpy and safetensors. Weights become 8-bit integers with one scale per output row. Dense matrices are stored in
the order the kernel reads them: panels of 16 outputs, input by input. The last layer keeps its first 256 outputs.

File: "KNM1", u32 length of the header, header as JSON, then the parts at the offsets the header names (from the start
of the file, each on a 16-byte boundary).
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file

PANEL = 16
OUTPUTS = 256


def quantise(rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    scale = np.abs(rows).max(axis=1) / 127
    scale[scale == 0] = 1
    return np.clip(np.rint(rows / scale[:, None]), -127, 127).astype(np.int8), scale.astype(np.float32)


def panels(rows: np.ndarray) -> np.ndarray:
    outputs, inputs = rows.shape
    assert outputs % PANEL == 0
    return rows.reshape(outputs // PANEL, PANEL, inputs).transpose(0, 2, 1).copy()


def main() -> None:
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    weights = load_file(source / "model.safetensors")
    dense = load_file(source / "2_Dense" / "model.safetensors")
    config = json.loads((source / "config.json").read_text())
    parts: list[tuple[str, bytes]] = []

    def add(name: str, array: np.ndarray) -> None:
        parts.append((name, array.tobytes()))

    def matrix(name: str, weight: np.ndarray, bias: np.ndarray) -> None:
        values, scale = quantise(weight)
        add(f"{name}.weight", panels(values))
        add(f"{name}.scale", scale)
        add(f"{name}.bias", bias.astype(np.float32))

    def norm(name: str, key: str) -> None:
        add(f"{name}.weight", weights[f"{key}.weight"].astype(np.float32))
        add(f"{name}.bias", weights[f"{key}.bias"].astype(np.float32))

    words, word_scale = quantise(weights["embeddings.word_embeddings.weight"])
    add("words", words)
    add("words.scale", word_scale)
    # Only one text goes in at a time, so its token type is always 0 and can be added to the positions once.
    add("positions", (weights["embeddings.position_embeddings.weight"] + weights["embeddings.token_type_embeddings.weight"][0]).astype(np.float32))
    norm("norm", "embeddings.LayerNorm")
    for i in range(config["num_hidden_layers"]):
        key = f"encoder.layer.{i}"
        for name, sub in (
            ("query", "attention.self.query"),
            ("key", "attention.self.key"),
            ("value", "attention.self.value"),
            ("mix", "attention.output.dense"),
            ("up", "intermediate.dense"),
            ("down", "output.dense"),
        ):
            matrix(f"{i}.{name}", weights[f"{key}.{sub}.weight"], weights[f"{key}.{sub}.bias"])
        norm(f"{i}.norm1", f"{key}.attention.output.LayerNorm")
        norm(f"{i}.norm2", f"{key}.output.LayerNorm")
    matrix("out", dense["linear.weight"][:OUTPUTS], dense["linear.bias"][:OUTPUTS])
    parts.append(("vocabulary", (source / "vocab.txt").read_bytes()))

    header = {
        "name": "mdbr-leaf-ir",
        "source": "https://huggingface.co/MongoDB/mdbr-leaf-ir",
        "licence": "Apache-2.0",
        "layers": config["num_hidden_layers"],
        "heads": config["num_attention_heads"],
        "hidden": config["hidden_size"],
        "inner": config["intermediate_size"],
        "outputs": OUTPUTS,
        "maxTokens": config["max_position_embeddings"],
        "queryPrompt": "Represent this sentence for searching relevant passages: ",
        "parts": {},
    }
    # The offsets are part of the header, so its length must not depend on them: numbers get a fixed width.
    start = 0
    for _ in range(3):
        offset = start
        for name, data in parts:
            offset = (offset + 15) // 16 * 16
            header["parts"][name] = [offset, len(data)]
            offset += len(data)
        text = json.dumps(header, separators=(",", ":")).encode()
        start = 8 + len(text)
    out = bytearray(b"KNM1" + struct.pack("<I", len(text)) + text)
    for name, data in parts:
        where = header["parts"][name][0]
        assert where >= len(out)
        out.extend(b"\0" * (where - len(out)))
        out.extend(data)
    target.write_bytes(out)
    print(target, len(out), "bytes,", len(parts), "parts")


main()
