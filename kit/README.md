# casty CPU comparison

[計画と判断基準](../docs/v8/plan.ja.md) · [Plan](../docs/v8/plan.md) · [Run and return results](../test/README.md#portable-arm64-and-x64-comparison)

This is a frozen snapshot for the ARM64 and x64 research branches.
Use a native Node build at the repository root. The two initial tests
need no npm install, Chrome, external assets or downloads after checkout.

The 96 canvas PNGs contain a still from the [MDN CC0 flower video](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm)
and moving markers. The baseline is casty b077496. The other two Workers
were generated with [crop_cache.py](../scripts/v8/crop_cache.py).
[SHA256SUMS](SHA256SUMS) fixes the scripts, Worker sources and inputs
used for the [M1 reference measurements](../docs/v8/data/cross/).

Keep this snapshot unchanged to compare with the existing reference.
Develop new experiments under scripts/v8 and record their own inputs.
