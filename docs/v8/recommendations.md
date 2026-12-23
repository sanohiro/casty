# What to try next in casty and what worked in Node.js

[日本語](recommendations.ja.md) · [Experiment notes](README.md) · [Reproduction steps](../../test/README.md#replaying-the-v8-experiments) · [Intel follow-up and decision criteria](plan.md)

**No new change to casty has shown a benefit across all scenes.** Some individual operations did improve with the same JS on Node 24.1.0 and 26.15.1. Before shipping, check how many correct frames arrive, then compare median and p95 latency, combined CPU time and payload size including the cost of making the decision. The priorities below are for experiments. Most measurements used an Apple M1 and local kitty. Latency runs from enqueue to parser completion and excludes GPU presentation.

## Priorities for casty

| Rank | Condition and prototype | Benefit and trade-off |
|---|---|---|
| 1 | [Skip recompression when one of several crops stays still](receiver.md#when-only-one-ad-stops) | Combined CPU fell by roughly 10–13% on both versions for a stationary photo. The benefit disappeared with constant motion. The p95 results varied. See the table below. |
| 2 | [Send large photographic frames as RGB to local kitty](receiver.md#sending-through-the-queue) | At 720p and 24 Hz over file transfer on Node 24, both delivered 24 frames. Median latency fell from 30.27 to 14.88 ms and combined CPU from 786 to 438 ms. Sender CPU rose from 63 to 373 ms and payload grew 2.63×. Automatic selection needs testing. This experiment excludes SSH. |
| 3 | [Reuse large inline output buffers](README.md#what-if-we-reuse-the-terminal-output-buffer) | Sender CPU per roughly 1 MiB fell 20% on Linux x64 and 4% on M1. Reuse requires all synchronous writes to succeed. We tested a pseudo-terminal. The effect on SSH latency remains unknown. |

**Hold partial PNG inflation.** [Forced comparisons and paced replay](arm64.md#did-the-worker-savings-survive-replay) led to different conclusions. Waiting for a previous area rejection triggered zero partial inflations in eight scenes. Reading 80% from the first candidate reduced complete inflations from 90 to 81, yet 14 partial inflations brought the volume to 91.87 frames. Both versions delivered 192 frames. Track calls, actual bytes inflated and replay time separately.

## How much of the recompression saving survived replay?

A moving marker makes every full PNG different. For multiple crops, `reuseCrop` retains up to three crops of 16–256 KiB each before compression. After reconstructing the first row, it reuses the PNG only if the width and all filtered bytes match. **The measurement includes comparison and storage. Input inflation and crop transmission continue.**

Baseline → `reuseCrop`. 720p, 30 Hz, shared memory, 24 inputs per scene. Values in ms are medians of six rotations with varying execution order. CPU is the sender and parser total for each scene. Latencies are per-rotation percentiles.

| Photo changes | Node 24 CPU | p50 | p95 | Node 26 CPU | p50 | p95 |
|---|---:|---:|---:|---:|---:|---:|
| Once | 332→288 | 12.48→11.29 | 16.39→16.10 | 313→281 | 12.73→11.99 | 15.81→15.77 |
| Every sixth frame | 324→304 | 12.29→11.99 | 16.28→16.68 | 316→298 | 12.66→12.87 | 15.98→15.56 |
| Every second frame | 346→345 | 11.67→11.59 | 17.59→16.73 | 337→328 | 12.68→12.37 | 15.31→15.51 |
| Every frame | 349→349 | 9.88→10.26 | 15.63→14.46 | 334→337 | 10.99→11.01 | 16.13→16.04 |

- With the stationary photo, both methods delivered 24 frames every time on [24](data/kitty/cadence-paced.jsonl) and [26](data/kitty/cadence-paced26.jsonl). CPU fell in 5/6 rotations on each version. The p95 fell in 3/6 and 2/6. On 26, with constant motion, one baseline run delivered 21 frames and one prototype run delivered 20. With changes every sixth frame, the prototype delivered 22 once. Separate pixel checks passed for all 24 frames per scene and method on [24](data/kitty/cadence-check.jsonl) and [26](data/kitty/cadence-check26.jsonl).
- In the isolated Worker trials on [24](data/kitty/crop-worker24.jsonl) and [26](data/kitty/crop-worker26.jsonl), all 48 pairs improved across the three slower cadences, eight rotations and two versions. With changes every second frame, `probeCrop` waited for a four-byte match before saving. The image changed immediately after the save, costing almost the entire gain. Even a cheap test can lose opportunities.
- [Skipping transmission as well](data/kitty/slots-paced.jsonl) reduced stationary traffic from 1,691 to 523 KiB in a separate test. With changes every sixth frame, p95 rose from 17.30 to 22.32 ms. Evaluate the two changes independently.

## Techniques to try in other Node.js code

Each row measures one operation. Compare the two implementations within each Node version.

| Question | Experiment | Node 24 | Node 26 |
|---|---|---:|---:|
| Are we searching the same region repeatedly? | [Batch 64 searches and skip positions based on the last two bytes](arm64.md#batching-64-searches--when-to-read-the-assembly) | 327→52 µs | 332→54 µs |
| Does a setting stay fixed during the loop? | [Choose byte order once and use constants inside the loop](arm64.html#en/3/packedFlag/packedDispatch/26/26/cbnz) | 43.34→34.43 ms | 36.01→30.75 ms |
| Are we reading the same position repeatedly? | [Keep the cursor local and reuse each 32-bit load](receiver.md#reading-more-from-each-32-bit-word) when indexing a film frame | 17.42→11.43 ms | 21.58→11.00 ms |
| Can we reuse the destination? | [Decode Base64 into an existing Buffer](receiver.md#how-much-time-does-base64-take-on-the-input-thread) with enough capacity and no outstanding readers | 0.353→0.298 ms | 0.403→0.341 ms |

Run the [standalone example](../../scripts/v8/arm-demo.mjs) with `node scripts/v8/arm-demo.mjs 512`. Byte order alternates between calls and stays fixed for 512 bytes. Four branches disappeared from the ARM64 inner loop. Each measurement covered about 64 MiB. All 72 pairs improved across [24](data/arm64/demo/demo24.jsonl) and [26](data/arm64/demo/demo26.jsonl), block sizes of 32, 512 and 4096 bytes, and 12 rotations. Generated code grew, so start with a frequently executed loop.

**Use Node versions as a test matrix.** Within Node 26, two byte loads and `DataView.getUint16` took 582 vs 832 µs with a [Maglev ceiling](arm64.html#en/5/MaglevView/TurboFanView/26/26/blr) and 335 vs 300 µs with a TurboFan ceiling. Measure [the first trip down a different path](arm64.html#en/8/firstHit1/firstHit2/26/26/ldrb) as well as steady state, using realistic call counts. The results give little support for branching on the Node version.
