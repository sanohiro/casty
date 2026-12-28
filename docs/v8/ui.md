# Address bar, tabs and hint mode

[日本語](ui.ja.md) · [V8 experiments](README.md)

Compared the application with [f699713](https://github.com/sanohiro/casty/commit/f699713fe24f53257b07e0f11d138c41aa42e1ef) on an Apple M1 with macOS 27.2.1 and arm64 Node 22.22.0, 24.1.0 and 26.15.1. All three use the same JavaScript. Rendering thresholds, input timing, PNG handling and dependencies stayed fixed.

## Where time went

In a separate Node 24 CPU profile of the 24 UI workloads, `characters`, `textWidth` and `padEndByWidth` accounted for 197, 115 and 69 of 947 samples. They accounted for 53, 7 and 22 of 574 after the changes. The timings below use separate processes without profiling. Each cell gives the median of eight per-process means in µs per operation. The byte counter replaces stdout and includes the ANSI and Kitty commands. The runs agreed on byte counts and writes.

| Operation | Node 22 | Node 24 | Node 26 | Node 24 CPU | Bytes/op |
|---|---:|---:|---:|---:|---:|
| Change 30 long Japanese titles, draw visible tabs at 80 columns | 489.27 → 56.83 | 219.96 → 49.04 | 177.73 → 38.10 | 220.77 → 72.14 | 640 |
| Move the cursor within 1,024 CJK characters | 778.57 → 508.48 | 407.69 → 326.86 | 287.21 → 210.73 | 408.28 → 327.55 | 150 |
| Insert one character into 2,048 ASCII characters | 19.90 → 3.45 | 19.08 → 3.44 | 19.82 → 3.41 | 19.19 → 3.46 | 112 |
| Show a 2,048-character ASCII dialog | 43.93 → 26.50 | 39.51 → 20.37 | 40.41 → 21.35 | 41.06 → 22.15 | 177 |

On Node 24 the title workload went from 4,546 to 20,392 draws/s in this harness. A separate CLI run launched Chrome Headless Shell 159.0.8154.112 and alternated left and right arrows. From the parent's stdin write to the complete address row on the output pipe, p50 for 1,024 CJK characters fell from 404 to 321 µs and p95 from 497 to 402 µs. A short ASCII URL stayed near 19 µs. Each value is the median of five runs of 480 keys after warm-up. Physical display latency and browsing FPS remain unmeasured.

## Decisions and counterexamples

- Pass the grapheme count through one edit render. Slice ASCII directly. For mixed text, leave a printable neighbor at each boundary for combining marks, keycaps and Unicode prepend characters. Preserve segmentation for the interior and for cursor movement.
- Stop at the first overflowing grapheme. Cache one fitted URL or Unicode label per tab, keyed by source, URL interpretation, width and dialog indicator. Caching every title slowed changing ASCII titles on Node 22. Reusing the strip colors and bypassing that cache reduced the four-title case from 2.38 to 2.19 µs. A separate 160,000-operation run found no repeatable gain on a short ASCII dialog.
- Stop at the first valid bookmark match for `/b`. A 1,000-entry first hit including file I/O and JSON parsing fell from 334 to 177 µs on Node 24. A 64-entry miss on Node 22 used more CPU over 200 operations after 100 warm-ups (40.6 → 70.3 µs) but less over 2,000 operations after 1,000 warm-ups (39.0 → 32.0 µs). Compute the common upload prefix from the lexical extremes after normalization, which can reorder names. For 2,048 names with a long shared prefix, directory read through Tab rendering fell from 3.57 to 2.13 ms. With the same UI on both sides, completion alone saved about 11% on that workload but cost about 1 µs extra for 16 matches among 64 entries.
- Keep initial hint coordinates in Chrome. With 300 targets, the CDP request and reply fell from 36,517 to 22,233 bytes. Start time fell from 3.88 to 3.59 ms on Chrome 145 and 3.94 to 3.61 ms on 159. Up to eight targets showed no consistent gain. All 37 paired PNGs per browser matched byte for byte, and selection still resolved moving targets.
- Leave crop retention unchanged. Keeping small visible crops independently reduced file payloads by 56% on four recorded sequences, with no inline savings. File-only p95 on a static background rose from 6.92 to 7.67 ms on Node 24. Avoid cursor-only repainting because a different tab can overwrite the row.

## Reproduction

Run from the candidate checkout with its normal dependencies. Use a fresh directory under the repository so both versions resolve the same dependencies. Repeat with each Node executable on PATH.

```sh
mkdir -p work
d=$(mktemp -d work/ui.XXXXXXXX)
git archive f699713fe24f53257b07e0f11d138c41aa42e1ef lib bin package.json | tar -xf - -C "$d"
node scripts/v8/compare-ui.mjs "$d" . 8 > "$d/results.json"
CASTY_BENCH_REPEAT=16 node scripts/v8/compare-ui.mjs "$d" . 8 '^dialog/short$'
node --test test/urlbar.test.js test/tabs.test.js test/bookmarks.test.js test/save-upload.test.js
for root in "$d" .; do
  node --cpu-prof --cpu-prof-dir="$d" scripts/v8/ui.mjs "$root" >/dev/null
  node --trace-opt --trace-deopt --print-opt-code scripts/v8/ui.mjs "$root" > "$d/$(basename "$root").trace"
done
```

The comparison alternates order and includes changed titles, switches, resizes, emoji, paste and narrow edits. `us` and `cpu` are elapsed and process CPU time per operation, `rate` is the reciprocal of elapsed time, and `ratio` is the median of paired time ratios. The final optimized listings for `layoutTabs`, `_editLine` and `handleInput` used TurboFan on all three versions for arm64 and x64. On Node 24, `_editLine` went from 3,984 to 3,072 instruction bytes on arm64 and 4,416 to 3,432 on x64. Rosetta was used only for x64 code inspection and output comparisons. No native x64 timing is available.
