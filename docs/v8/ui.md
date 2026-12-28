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

Run the commands below in one shell from a checkout with full Git history and the normal dependencies installed. Extract only the application files into a fresh directory in the checkout so all revisions use the same dependencies. Repeat with each Node executable on PATH.

For CLI timings and browser tests, set `CASTY_TEST_HEADLESS_SHELL` to the absolute path of an installed Chrome Headless Shell or let the command below find a managed installation. Without an executable, the browser tests skip and the CLI benchmark cannot run.

```sh
CASTY_TEST_HEADLESS_SHELL=$(node --input-type=module -e "import { findChrome } from './lib/chrome.js'; console.log(findChrome(process.env.CASTY_TEST_HEADLESS_SHELL) || '')")
export CASTY_TEST_HEADLESS_SHELL
mkdir -p work
d=$(mktemp -d work/ui.XXXXXXXX)
for rev in f699713 9a82cdd f842c77 5bc15ab; do
  mkdir "$d/$rev"
  git archive "$rev" lib bin package.json | tar -xf - -C "$d/$rev"
done
base="$d/f699713"
first="$d/9a82cdd"
second="$d/f842c77"
third="$d/5bc15ab"

# Compare the first 24 workloads, then all changes against the original.
ui='^(tabs|arrows|insert|dialog)/'
node scripts/v8/compare-ui.mjs "$base" "$first" 8 "$ui" > "$d/first.json"
node scripts/v8/compare-ui.mjs "$base" . 8 > "$d/cumulative.json"
CASTY_BENCH_REPEAT=16 node scripts/v8/compare-ui.mjs "$base" "$first" 8 '^dialog/short$'
node --test test/v8-ui.test.js test/urlbar.test.js test/tabs.test.js test/bookmarks.test.js test/save-upload.test.js
for root in "$base" "$first"; do
  node --cpu-prof --cpu-prof-dir="$d" scripts/v8/ui.mjs "$root" "$ui" >/dev/null
  node --trace-opt --trace-deopt --print-opt-code scripts/v8/ui.mjs "$root" "$ui" > "$root.trace"
done
```

The current comparison driver first replays each workload in separate untimed processes. It compares SHA-256 digests of the ordered operations, including the type, length and contents of each terminal write and paste. Timed runs alternate process order and still check operation counts, byte totals and write counts. `us` and `cpu` are elapsed and process CPU time per operation, `rate` is the reciprocal of elapsed time, and `ratio` is the median of paired time ratios. Paired summaries list the baseline first.

The CLI uses temporary profiles and reports µs from the key write through receipt of the complete address row.

```sh
node scripts/v8/cli.mjs "$base" "$first" arrows 5
```

The commands here and below cover the three timing tables and the cursor measurements. The separate CDP, PNG and prototype investigations are historical observations. Browser tests check behavior without collecting those timings.

The final optimized listings for `layoutTabs`, `_editLine` and `handleInput` used TurboFan on all three versions for arm64 and x64. On Node 24, `_editLine` went from 3,984 to 3,072 instruction bytes on arm64 and 4,416 to 3,432 on x64. Rosetta was used only for x64 code inspection and output comparisons. No native x64 timing is available.

## Follow-up on the same machine

The baseline for this pass already contains the changes above, including the first hint reply reduction. Do not add the two passes' time savings. The Node 24 CPU profiles showed 167 samples in `characterCount` out of 835 on command edits, 53 in the paste body regex out of 684 on terminal input, and 66 in `windowTitle` out of 528 on tab updates. With the changes below, the counts were 53/685, 0/480 and 10/373 respectively. Timings exclude profiling.

| Operation | Node 22 | Node 24 | Node 26 | Node 24 CPU | Bytes/op |
|---|---:|---:|---:|---:|---:|
| Left/right at the end of `/b 次のページ`, µs/key | 14.21 → 7.70 | 15.36 → 8.17 | 8.61 → 5.20 | 16.14 → 9.29 | 117 |
| Decode a bracketed 16 KiB ASCII paste, µs/paste | 7.70 → 1.22 | 7.40 → 1.14 | 7.39 → 1.15 | 7.17 → 1.15 | 0 |
| Same paste through address editing, µs/paste | 89.36 → 76.74 | 77.28 → 70.20 | 73.47 → 68.39 | 62.19 → 57.90 | 112 |
| Match 12 of 3,072 real files with `*.js`, ms/request | 4.07 → 3.19 | 4.10 → 3.30 | 4.59 → 3.83 | 4.04 → 3.38 | — |

- All command names and zoom completions are ASCII. Reject other prefixes before counting graphemes and reuse the list of names. Revisit this condition if a non-ASCII command is added. The full CLI with Chrome 159 and `/b ` plus 1,024 CJK characters improved in all 15 pairs. On Node 24 p50 fell from 506 to 391 µs and p95 from 846 to 719 µs. Short URLs, zoom and short pastes varied across runs. A mixed Unicode paste through editing took 211 → 225 µs on Node 24, with four wins in eight pairs.
- Scan a live paste up to the next ESC. Keep escape sequences, timeout and control handling on their existing paths. Input events matched for 3,155 partitions and cancellation cases per architecture and version. The decoder rose from 135,121 to 878,194 pastes/s on Node 24. This rate excludes editing and the physical terminal.
- Test the fixed ends of a normalized upload pattern once per filename, retaining the original matcher for multiple stars. Each Node version won 12/12 pairs including directory access, file checks and sorting. No consistent gains from changing path unquoting.
- Return hint label/type pairs in target order. Preserve original indices across invalid rows. Reuse labels and style references on the overlay. At 300 targets the first CDP exchange fell from 22,233 to 12,215 B. Start time went from 4.153 to 3.986 ms on Chrome 145 and 4.018 to 3.834 ms on 159. All 37 paired screenshots per browser matched. One target cost 40 B more and took 356 → 371 µs on 145. Checking opacity before each write did not help.
- Cache each tab's sanitized window title until a title change or navigation. Skip metadata-only redraws for hidden tabs. Dialogs still affect the arrows. With 30 long Japanese titles, isolated switches improved in 24/24 pairs (Node 24 median 29.55 → 10.61 µs). Short titles regressed in a mixed run under load. Alternating 36 batches in two warm processes gave paired time ratios of 1.01, 0.99 and 0.96. Do not infer a win for short titles. All 1,500 layout, hit and output comparisons per version matched. A Chrome tab test saw no same-turn merge among 15 metadata notifications.
- Keep the current input queue and PNG Worker. Removing from the queue ends slowed some mixed mouse streams. Comparing crops before compression won 23/24 pairs on a static photo and 7/24 on a flat repeat. Restricting reuse to one crop, copying full-width rows and skipping zero spans also failed to generalize. A simulated inline stall displaced three frames in 85 ms while the last candidate waited just 5 ms. Measure both intervals separately.

The optimized `_commands`, `read` and `layoutTabs` listings used TurboFan for all six Node/CPU combinations. On Node 24 `_commands` shrank from 12,624 to 11,528 instruction bytes on arm64 and 14,784 to 13,528 on x64. The arm64 `read` grew from 10,752 to 10,832. No x64 timing was used.

Use the [first pass](https://github.com/sanohiro/casty/commit/9a82cddb543295aa2bfef3fbf2cab3a3ebeb72a7) and [second pass](https://github.com/sanohiro/casty/commit/f842c77737d75e7d44ddeb9a76287af4f3e71e08) extracted [above](#reproduction). `paste/edit` includes input dispatch and the next event-loop turn. The glob benchmark creates 3,072 temporary files and alternates batches of six lookups between two warm processes. It checks every list of matching paths and reports milliseconds per lookup.

```sh
node scripts/v8/compare-ui.mjs "$first" "$second" 8 '^(command|paste)/'
node scripts/v8/glob.mjs "$first" "$second" 12
node scripts/v8/cli.mjs "$first" "$second" arrows 5
node --test test/input-transitions.test.js test/headless.test.js test/windows.test.js test/tabs.test.js test/urlbar.test.js test/save-upload.test.js
```

## File completion, deletion and browser notifications

This pass starts with both preceding sets of changes applied to f699713. Timings use the same M1 and arm64 Node versions. A separate Node 24 CPU profile including setup and narrow layouts attributed 366 of 1,554 samples to `dialogPageStarts` and 208 to `textWidth`. After the changes those counts were 121 and 74 out of 1,320. The timing runs had no profiler.

| Operation through the CLI | Node 22 | Node 24 | Node 26 |
|---|---:|---:|---:|
| First Tab with 1,024 matching filenames at 80 columns, ms | 41.073 → 2.068 | 10.717 → 1.937 | 9.530 → 1.540 |
| Backspace at the end of 2,048 ASCII characters, µs | 40.19 → 25.27 | 38.68 → 23.23 | 33.50 → 16.16 |
| Backspace in a short URL, µs | 17.41 → 17.47 | 21.23 → 20.06 | 18.85 → 14.24 |

Chrome 159 ran a local page. We measured stdin write to complete address row on a pipe. Tab used five pairs of fresh CLIs per version with 35 timed operations per side. Backspace used 18 alternating pairs in two warm CLIs with 80 operations per side. Values are medians of p50s. Tab improved in all 15 pairs and long deletion in 53/54. The warning cell can blink during slower runs. Only that color was normalized for comparisons. Short input varied. On Node 26 emoji deletion p95 rose from 69.31 to 73.60 µs. Physical display latency and FPS remain unmeasured.

- Prompts need only the leading text and action labels. Bound page count by UTF-16 length and skip pagination when the full controls must fit. Keep all completion candidates. With alternating composed and decomposed é filenames on Node 24, direct handling took 10.61 → 1.94 ms and 10.79 → 2.02 ms CPU, or 94 → 515 operations/s at 176 B each. At 22 columns the existing layout still runs. A separate 30-pair comparison showed no improvement there.
- Slice ASCII directly and stop Unicode segmentation at the edit boundary. In 10 pairs on Node 24, Backspace in the middle of 2,048 characters took 15.88 → 2.42 µs, CPU 16.22 → 2.43 µs at 112 B. Each Node/architecture combination matched on 3,245 dialog cases, 2,448 edits and 63 completion checks. The last observed `handleInput` and `_editView` listings used TurboFan on all six combinations. Node 24 `handleInput` grew from 7,816 to 9,032 instruction bytes on arm64 and from 8,400 to 9,752 on x64 under Rosetta. No physical x64 timing was available.
- Stop hint enumeration as soon as the 300th valid point is stored. With 30,000 trailing non-targets, Chrome 159 and Node 24 took 9.25 → 7.47 ms. At 299 and 301 buttons the difference was negligible. Each browser matched on 46 PNG pairs.
- For title-only notifications omit an unchanged nonempty icon URL from the reply. The request still carries it. With a 65,536-character data URL, replies shrank from 65,621 to 75 B. A pending watch on Node 24 and Chrome 159 took 710 → 258 µs. At 38 characters it took 167 → 168 µs. Reuse the last line start while counting textarea line breaks and skip the newline search for single-line inputs. At 65,536 characters caret measurement took 475 → 434 µs on Chrome 159. All 885 coordinate and text cases matched on each browser.
- Keep the PNG Worker unchanged. On 92 recorded updates, stopping failed splits early helped only 8 of 404 checks per transport. Elapsed time varied from −1.13% to +0.10% by sequence. Early size rejection skipped none of 236 PNG assemblies.

The full Chrome 159 suite passed on each Node version with 425 passes and 13 skips on macOS. Chrome 145 timed out waiting for input while another tab loaded, including on the preceding revision. Compare the second pass with the [third pass](https://github.com/sanohiro/casty/commit/5bc15ab71d70c79597eb2831cedcd933a5c3ffdf) using the paths and browser setting from [Reproduction](#reproduction). The CLI commands measure actual file completion and Backspace at the end of the input. The UI command isolates prompt rendering and deletion within the text.

```sh
node scripts/v8/cli.mjs "$second" "$third" tab 5
node scripts/v8/cli.mjs "$second" "$third" edit 18
node scripts/v8/compare-ui.mjs "$second" "$third" 8 '^(erase|prompt)/'
node --test test/urlbar.test.js test/headless.test.js test/tabs.test.js test/ime.test.js
```
