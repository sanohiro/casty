# Checking the M1 results on Intel

[Next eight studies and handoff](next.md) · [Detailed experiment design in Japanese](design.ja.md)

[日本語](plan.ja.md) · [Recommendations](recommendations.md) · [Experiments](README.md) · [Run on another machine](../../test/README.md#portable-arm64-and-x64-comparison)

**Aim for one readable JS implementation that performs well on both ARM64 and Intel x64.** This work uses casty 2.0.1 (`b077496`). Adoption is open. The next question is whether the direction of each M1 result holds with identical code and inputs on Intel. The [follow-up on an Intel Mac VM](x64.md) includes profiles and generated code. Dedicated hardware remains untested.

## Why this order?

My working hypothesis is that **eliminating repeated work** is more likely to pay off across machines. The cost of looking for a match and copying data depends on the input and processor. The kit pairs a change that skips recompression with one that changes the code V8 generates. A CPU that predicts a branch well may save little time when the branch disappears. Both ideas need testing.

| Order | Test | What would change the recommendation? |
|---|---|---|
| 1 | For multiple crops reuse a PNG after matching the width and every byte. Also try waiting for a four-byte match before saving. | Move to paced replay if the stationary benefit survives and copy costs and tail latency stay low with constant motion. Drop the extra probe if it starts saving too late with changes every other frame. |
| 2 | Select byte order at loop entry for 32, 512 and 4096-byte blocks. | If gains on both CPUs justify the extra code, look for a real caller that repeatedly uses the same argument. Hold off on broader use if short paths slow down. |
| 3 | Separately try [local RGB video](receiver.md#input-during-playback) and [inline buffer reuse](README.md#what-if-we-reuse-the-terminal-output-buffer) with real terminals. | For RGB, include small videos, animation and ads to find where sender CPU and payload growth are acceptable. For inline, verify memory and input latency over SSH. Both are outside the portable benchmarks. |

## Evidence so far

- **Earlier Intel measurements.** The original lab README identifies a shared Linux environment reporting Xeon Platinum 8573C, Node 24.24.0. In the [first run](data/cross/intel-first.jsonl) sender CPU per roughly 1 MiB inline frame went from 2.052 to 1.583 ms and p95 from 10.216 to 10.666 ms. With a revised implementation and pinned CPUs, [eight separate pairs](data/linux.jsonl) gave 1.992 to 1.586 ms CPU and 9.945 to 9.168 ms p95. [M1](data/m1.jsonl) gave 2.764 to 2.648 ms CPU. The direction of CPU savings held across different OS, version and test conditions. The first file comes from measurements/final.jsonl in the supplied casty-v8-lab.zip. Do not double-count overlapping Worker records.
- **New M1 runs.** The same [107 files](data/cross/SHA256SUMS) on [24.1.0](data/cross/m1-24/summary.json) and [26.15.1](data/cross/m1-26/summary.json) produced 12/12 faster pairs each for 512-byte dispatch. Skipping recompression won 8/8 on each with a stationary photo and 4/8 and 2/8 with changes every frame. These runs are separate from the [previous measurements](recommendations.md). Forced Worker calls need confirmation in paced replay.
- **Preliminary x64 listings.** The x64 Node builds ran under Rosetta on M1. Moving the choice outside the loop removed four TurboFan `testl / jnz` sites controlling byte swaps. The path that needs swaps retains `bswapl`. Code grew from [1,316](data/cross/rosetta-24/packedFlag.txt) to [2,088 B](data/cross/rosetta-24/packedDispatch.txt) on 24 and from [1,276](data/cross/rosetta-26/packedFlag.txt) to [1,904 B](data/cross/rosetta-26/packedDispatch.txt) on 26. [ARM64](arm64.html#en/3/packedFlag/packedDispatch/26/26/cbnz) showed the same trade-off. CPU features and generated code may differ on native hardware. Translated runs contribute no timings.

## Resume on another machine

GitHub branch `research/v8` holds the common notes and [frozen inputs and code](../../kit/README.md). Work on `research/v8-x64` for Intel or `research/v8-arm64` for Apple Silicon. For the first Intel checkout use native x64 Node 24.1.0. Repeat with 26.15.1, changing both suffixes from 24 to 26. Only Git and Node are needed.

```sh
git clone --branch research/v8-x64 https://github.com/sanohiro/casty.git casty-intel
cd casty-intel
node kit/cross.mjs --native docs/v8/data/cross/intel-24
node kit/cross.mjs --compare docs/v8/data/cross/m1-24 docs/v8/data/cross/intel-24
```

[Return the results](../../test/README.md#portable-arm64-and-x64-comparison) with environment details, counterexamples and interpretation. Push the working branch and open a **PR targeting `research/v8`**. Sync the other architecture branch with the integrated research before repeating. Submit selected production changes separately to `main`.

Keep each result directory intact. Look in `environment.json` for CPU, OS, Node, V8, zlib and the input identifier, `dispatch.jsonl` and `crops.jsonl` for rotations, `base/` and `reuseCrop/` for separate Worker profiles and `packed*.txt` for listings. Compare relative changes and paired wins within each environment. Absolute times across machines have different baselines. Label Intel, AMD, VMs and translation separately.

## Experiment and adoption process

1. Profile representative workloads. Separate Worker, sender and receiver cost. Check [sampling intervals](arm64.md#do-sample-counts-represent-elapsed-time) against elapsed time. Try eliminating work, reducing scans, reusing buffers and lifting invariant branches, changing one factor at a time.
2. Verify pixels and input order. Include moved crops, a single pixel, deletion, scroll and base changes. Use predictions to select a strategy. Require exact equality for reuse. Fall back to a full image when uncertain.
3. Include a duplicate baseline, the current implementation, the candidate always on, detection alone and the combined policy. Count activations, transitions and misses. Replay unseen video, games, articles, feeds and ads.
4. Inspect the real caller and [V8 output](arm64.md) before and after. Distinguish first use, rare branches and steady state. Time without tracing, rotating the order. Restore normal backoff and queuing, then compare frame counts, input lag, p50/p95, CPU at both ends, memory and payload.
5. A gain across CPUs without reproducible regressions elsewhere makes a general candidate. For a conditional change, weigh frequency, savings including detection and cost of misses. Defer results that depend only on the Node version or are indistinguishable from noise. **Decide on adoption at the end.**

Record the hypothesis, revision, input, environment, one change, correctness checks, measurements and counterexamples, interpretation, open questions and commands. Keep earlier evidence and explain why later results change the recommendation.

**Before claiming a limit**, count bytes inflated including [rereads](arm64.md#did-the-worker-savings-survive-replay). Compare predecoded input, [independent crops](receiver.md#what-if-the-sender-received-independently-encoded-crops) and full PNGs. Account for Chrome work and actual presentation before assigning the remaining cost to JS, Node zlib or CDP.

## Compressed input and output lifetime

See [allocation trials](allocation.md) for the two-factor test and
[the measurements](allocation.ja.md) for counterexamples. Keep the
area proof as the reference for further streaming work. Separate the
following questions in future comparisons.

1. Does less allocation reduce process CPU and peak RSS with normal
   cooldown and competing file reads on both architectures?
2. Does a proposed full-transfer shortcut survive local motion on
   textured backgrounds and older references? Count lost crops and
   excess bytes before timing the surviving cases.
3. Do savings on actual eligible comparisons survive in whole-run CPU
   and acknowledgement latency? Include detection, misses and switches.
   Check visible latency separately on a real terminal.

No implementation or version-specific switch is selected by this study.

## Up-filter checkpoints

[Follow-up measurements](up-proof.ja.md) cover a flat color transition,
a pinned toolbar and a checkpoint scheduling counterexample from the
Ryzen review. Keep three decisions separate.

1. A cheap cue may start a more accurate count. Count distinct changed
   cells only. A partial scan can establish a lower bound.
2. If the bound exceeds the limit, send the original frame. Otherwise
   protect any later checkpoint that the existing policy scheduled.
3. Test the complete policy under pacing. Include cases where the cue
   never fires. Measure total CPU and output count alongside sender
   time. Keep the original worker as a control on both architectures.

The normal queue still needs independent terminal measurements before
any product decision. Record the Node distribution and linked zlib
with each result, even if Node and V8 version strings match.
