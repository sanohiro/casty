# Adaptive crop retention on Intel x64

[Full Japanese report](adaptive-x64.ja.md) · [Original M1 trial](adaptive-trial.md) · [Reproduction](../../test/README.md#adaptive-crop-trial)

The [Intel job](https://github.com/sanohiro/casty/actions/runs/51387115331/job/158771767279)
reported a Core i7-8700B in a four-vCPU macOS VM. The Worker from 7a2dcd1
ran alongside the b077496 baseline and a one-entry cache. Each invocation
checked all patch bytes and coordinates across two warmups and eight rotations.
Each percentage is the median of eight paired changes relative to the baseline.
The two Intel runs used fresh processes on the same guest.

| Photo | M1 24 | [Intel 24](data/adaptive-trial/intel/worker24/worker.jsonl) | [Repeat](data/adaptive-trial/intel/repeat24/worker.jsonl) | M1 26 | [Intel 26](data/adaptive-trial/intel/worker26/worker.jsonl) | [Repeat](data/adaptive-trial/intel/repeat26/worker.jsonl) |
|---|---:|---:|---:|---:|---:|---:|
| Still | −24.0% | −23.8% | −20.3% | −30.7% | −29.2% | −25.1% |
| Two states | −21.7% | −21.5% | −22.0% | −26.5% | −7.4% | −21.5% |
| Three states | +1.1% | −3.1% | −3.1% | −0.6% | +4.3% | −0.7% |
| Four states | −3.4% | −2.5% | +12.5% | −2.9% | −0.2% | −1.6% |
| Two to three | −12.3% | −10.8% | −14.0% | −15.4% | −10.2% | −10.5% |
| Every frame | −0.5% | −17.1% | +0.1% | +0.7% | +2.2% | +1.3% |

The still, alternating and switching scenes improved on both architectures.
For alternation, the first Intel Node 26 run won only 5/8 pairs, the repeat
8/8. The apparent improvement on every-frame updates on Node 24 disappeared
on repetition. No outliers were removed. Guest load and build differences
limit conclusions about hardware.

Separate Worker profiles show deflate samples falling from 185 to 19 on
Node 24 and 266 to 50 on Node 26 for a still photo. Inflation continued.
Median sample intervals ranged from 0.86 to 1.12 ms despite a 0.25 ms
request. Use the untraced runs for timing.

The [Linux ARM64 run](https://github.com/sanohiro/casty/actions/runs/51387770052)
used Neoverse-V3 for code inspection. The M1 timing columns above come from
PR #103. Instrumented decisions on Ryzen and Neoverse matched exactly.
Of 23 candidates, the photo hit 22 times when still and 20 times with two
states. With three or four states, only the marker produced hits.

At normal thresholds TurboFan emitted `crop` without listing `lookupCrop`
as inlined or producing a separate TurboFan listing for it. With early
compilation, both builds inlined `readUInt32LE` and `equals` into the helper.
[Intel 26](data/adaptive-trial/intel/worker26/code/early-lookupCrop.txt)
used four byte loads, three shifts and three adds to assemble the probe.
[ARM64 26](data/adaptive-trial/neoverse/code26/early-lookupCrop.txt)
used four byte loads and three adds with shifted operands.
The early listings do not establish how often these instructions ran at
normal thresholds. This study measures forced Worker calls. It leaves
receiver CPU, normal scheduling, inline throughput and adoption open.
