# Research plan for the next casty experiments

[日本語の実行計画と引き継ぎ文](next.ja.md) · [実験設計](design.ja.md) · [Previous measurements](continue.md) · [Research index](README.md)

This is a plan for the next investigator. Run all eight studies, including both B studies, independently of the outcome of the first PNG trial. Keep adoption and release decisions separate. The Japanese plan and design give the detailed controls, state transitions and handoff instructions.

## Execution order

| Study | Question and control | What would change the recommendation? |
|---|---|---|
| S1 | Compare normal scheduling on unseen material with the original Worker, delayed seed, parallel full decode, detection only, fixed and variable checkpoints. | Fewer slow replies when comparison starts or retries, with consistent output and a benefit over the simplest effective control. |
| A1 | For a quiet prefix, try one extra area check at 75% of compressed input. Include narrow and broad changes below the same prefix. | Savings from early stops exceed the full cost of misses and transitions. |
| S2 | Replay the same source and inputs on ARM64 and Intel x64, including counterexamples. | A common implementation holds up on both. Separate physical hardware, virtual machines and translation. |
| A2 | Compare local PNG, full RGB, detection only and automatic selection. Keep the patch policy fixed initially. | Combined CPU or input response improves despite the added sender work and bytes. Include small videos, HUDs and stationary controls. |
| B1 | Compare no crop retention, two generations and up to four after normal duplicate suppression and backoff. | Enough exact matches survive in unseen scenes to justify memory, copies and misses. |
| B2 | Isolate inline buffer reuse, test interrupted writes, then compare a pseudo-terminal with SSH and SSH inside tmux where available. | Lower input latency or CPU justifies retaining up to 8 MiB without ownership errors. |
| S3 | Compare actual input, final visible output, memory and libuv contention for the baseline, density and remaining candidates. | Correct pixels and input order, no repeated responsiveness or delivery regression. Separate parser replies from visible presentation. |
| A3 | Compare normal PNG, full forwarding, predecoded data, known rectangles and independently decodable crops. | Report observed costs and hypothetical savings separately, including which Chrome and terminal costs were excluded. |

## Handoff and review

Use product revision `b077496` and reproduce the earlier experiments at `4b90b2e`. The research checkout already contains crop retention and inline reuse. Isolate each change against the product baseline. Start with a baseline profile, then collect timing without tracing. Use Node 24.1.0 and 26.15.1 as test conditions. Compare the actual caller and ARM64 code for changed hot loops. Keep tuning inputs separate from unseen evaluation. Record wins, misses, dropped frames, transitions and negative results.

Start from `research/v8-adaptive`. Share a pinned experiment commit through a research branch such as `research/v8-evaluation`. Return Intel results from a child branch to that same experiment branch. Keep the overall PR against `research/v8-adaptive`. The [portable procedure](../../test/README.md#continue-an-inconclusive-png-prefix) is available without a local Chrome capture. Record missing environments explicitly and continue the independent tests.

Finish with a recommendation for each study, reproduction steps and evidence. Compare combinations only after measuring their individual effects. Leave general instruction tuning, per-Node implementations and deeper whole-frame history for a future workload or profile that justifies reopening them.
