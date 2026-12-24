# The model

`leaf-ir-256.bin` is made from [mdbr-leaf-ir](https://huggingface.co/MongoDB/mdbr-leaf-ir) by MongoDB, which is
published under the Apache License 2.0 (see `LICENSE` in this folder). The model turns a text into numbers that stand
for its meaning. It knows English.

Changes to the original: the weights are stored as 8-bit integers, the last layer keeps the first 256 of its 768
outputs, and everything is in one file with an own layout. `tools/model/build_model.py` makes the file.
