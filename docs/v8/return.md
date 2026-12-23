# Replaying the x64 candidates on M1

[日本語](return.ja.md) · [Field notes](README.md) · [x64 report](https://github.com/sanohiro/casty/blob/84a750260002b21faedb576f0b9c5845ed565007/docs/v8/x64.md) · [Reproduction](../../test/README.md#replaying-the-x64-candidates-on-m1)

[PR #101](https://github.com/sanohiro/casty/pull/101) used the same kit on a Core i7-8700B macOS VM, Ryzen 9 5950X under WSL2 and EPYC 7763 Linux VM. The ARM64 runs used a native M1. Compare median paired changes within each machine. Node 26 uses different zlib builds on M1 and Intel.

Choosing byte order before the loop removed four choices inside it. For 512 B, the fixed kit saved 20.6/16.1% on M1, 34.6/29.5% on Intel, 20.2/15.6% on Ryzen and 21.4/17.2% on EPYC for Node 24/26. With 32, 512 and 4096 B, all 24 conditions improved at the median and 286/288 individual pairs improved. For an already known setting, pass the constant directly. This isolated example suggests checking where repeated choices occur in a real caller.

| New M1 trials, negative means faster | Node 24.1.0 | Node 26.15.1 |
|---|---:|---:|
| Change the high-lane sum in a four-way loop, 512 B | −4.7% | −5.4% |
| Same arithmetic in Worker, new photo every frame | +0.7% | +0.4% |
| Signed reads, first six replies in a new Worker | −5.8% | −7.1% |
| Same reads at steady state, new photo every frame | +1.9% | −0.4% |
| One saved crop to predictive second entry, A→B→A | −22.3% | −27.7% |
| Same policy, A→B→C→A | 0.0% | −1.2% |
| Same policy, new photo every frame | +1.4% | +1.2% |

- Computing the high sum by subtraction reduced TurboFan code size from 1,312 to 1,288 B on [24](data/cross/m1-block-24/carryFour.txt) and 1,120 to 1,096 B on [26](data/cross/m1-block-26/carryFour.txt). Each won 11/12 isolated pairs, then 3/8 and 4/8 Worker pairs. Hold this change.
- Reading masked words with getInt32 won 11/12 pairs on both [24](data/cross/m1-cold-24/cold.jsonl) and [26](data/cross/m1-cold-26/cold.jsonl), from seed submission to reply six after module loading. Separate traces recorded three Maglev overflow exits for each implementation and version. Their count alone cannot explain the initial difference. Preserve the semantics of signed fields.
- A moving marker changes every frame. A four-byte sample predicts when to keep a second crop. Reuse requires exact width and byte equality. Alternation won 8/8 on both [24](data/cross/m1-predict-24/predict.jsonl) and [26](data/cross/m1-predict-26/predict.jsonl). Against always keeping two, prediction reduced mean extra retained raw and PNG data from 212,536 to 38,808 B with continuous misses. On alternation hits fell from 21 to 20 with the same 220,517 B peak.

## A 96-input replay through kitty

Four repetitions of 24 images at 30 Hz through shared memory and the kitty 0.45.0 parser. Baseline to always retaining two entries. This is separate from predictive retention. Each column is the median across six rotations in ms. CPU covers the sequence and latency is per frame.

| Node | Minimum outputs | Sender CPU | Receiver CPU | Total CPU | p50 | p95 |
|---|---:|---:|---:|---:|---:|---:|
| [24](data/cross/m1-long-24/long.jsonl) | 95→91 | 991→865 | 267→412 | 1258→1273 | 12.60→12.64 | 19.84→16.29 |
| [26](data/cross/m1-long-26/long.jsonl) | 92→92 | 913→745 | 286→416 | 1202→1161 | 12.35→12.17 | 19.72→16.31 |

Full p95 improved in 4/6 and 5/6 runs. A post hoc look at the first 24 inputs gave 3/6 and 2/6. Four pairs per version delivered every frame on both paths. In that subset sender CPU fell in 8/8 pairs and receiver CPU rose in 8/8. Total CPU improved in 1/4 on 24 and 3/4 on 26. On 26 all four p50 values worsened. Selection of complete pairs can itself introduce bias.

**Hold adoption.** M1 did not replicate the consistent Ryzen total CPU and p50 savings. The receiver effect needs a parser-only control with identical payload and timing and a duplicate baseline. Real-page recurrence, input-to-display time, RSS and SSH are still open.
