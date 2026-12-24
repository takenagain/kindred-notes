"""Writes tests/fixtures/reference.json: token numbers and vectors of the original model for a set of made-up texts.

  python reference.py <model folder> <output file>

Needs sentence-transformers. The tests compare the plugin's own tokenizer and kernel with these.
"""
import base64
import json
import sys

import numpy as np
from sentence_transformers import SentenceTransformer

TEXTS = [
    "",
    "a",
    "Sourdough starter",
    "Feed the starter twice a day with equal parts of flour and water, and keep it at room temperature.",
    "Training plan for a half marathon: four runs a week, one of them long and slow.",
    "The quick brown fox jumps over the lazy dog.",
    "Kubernetes ingress returns 502 when the upstream closes idle connections before the proxy does.",
    "for (let i = 0; i < items.length; i++) { total += items[i].price * 1.15; }",
    "Der Zug nach München fährt um 08:45 Uhr von Gleis 7 ab; Straßenbahn 12 hält vor dem Bahnhof.",
    "Crème brûlée, jalapeño, naïve façade, Ångström, Dvořák, smørrebrød",
    "日本語のメモと 한국어 메모 and 中文笔记 in one line",
    "Привет, мир! Γειά σου Κόσμε. שלום עולם",
    "🙂🚀 emoji 👩‍👩‍👧 in the middle of words like foo🙂bar",
    "E = mc², ∑ᵢ xᵢ² ≤ 1, α → β, 50 % ± 2 °C, €19.99, №5, ½ cup",
    "snake_case camelCase kebab-case path/to/file.md https://example.org/a?b=c&d=e#f",
    "tabs\tand\nnew lines\r\nand\u00a0hard spaces\u2003and\u200bzero\u200dwidth\ufeffmarks\u0000\ufffd",
    "“Curly quotes” — dashes – and… dots ‘inside’ ‹angles› «guillemets»",
    "Don't, can't, won't; it's the dog's (or the dogs') bed!",
    "x" * 99 + " " + "y" * 100 + " " + "z" * 101,
    "supercalifragilisticexpialidocious antidisestablishmentarianism floccinaucinihilipilification",
    "[CLS] [SEP] [MASK] [PAD] [UNK] ##ing",
    "1234567890 3.14159 2026-12-24 12:34:56 +27 21 555 0100 v0.7.2-beta.3",
    "Weekly review. What went well? What did not? What will I change next week?",
    "Ⅷ ﬁne ﬂow ｆｕｌｌｗｉｄｔｈ İstanbul ẞ ǅ",
    " ".join(["Garden notes about tomatoes, beans and compost in the raised beds."] * 8),
    " ".join(f"Item {i}: check the battery, the cable and the charger number {i * 7}." for i in range(60)),
    "a b c d e f g h i j k l m n o p q r s t u v w x y z " * 30,
    "\u0301combining at the start, e\u0301 and é should match",
    "……。。、「引用」『二重』（括弧）",
    "¿Dónde está la biblioteca? ¡Aquí!",
]
QUERIES = ["how do I keep a sourdough starter alive", "proxy 502 error", "Zugverbindung München"]


def main() -> None:
    model = SentenceTransformer(sys.argv[1], device="cpu")
    prompt = model.prompts["query"]
    rows = []
    for text in TEXTS + [prompt + q for q in QUERIES]:
        ids = model.tokenizer(text, truncation=True, max_length=512)["input_ids"]
        vector = model.encode([text], prompt="", convert_to_numpy=True)[0][:256].astype(np.float32)
        vector /= np.linalg.norm(vector)
        rows.append({"text": text, "ids": ids, "vector": base64.b64encode(vector.tobytes()).decode()})
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=True, indent=1)
    print(len(rows), "texts, longest", max(len(r["ids"]) for r in rows), "tokens")


main()
