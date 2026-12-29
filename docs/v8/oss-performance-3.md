# Further profiles from the OSS index

Continue from [the second pass](oss-performance-2.md), revision
`468d5b6`. Run this checkout's harness against both trees. The host was
a Ryzen 9 5950X on Linux x64 under WSL 2 with Node 22.24.0, 24.18.0
and 26.15.1. Use QEMU with ARM64 Node for generated code and correctness
only. Chrome measurements use Headless Shell 159.0.8154.59. Other
processes can change wall times considerably on this machine.

| Area | Measurements and decisions |
|---|---|
| Receiving and sending frames | [String comparisons](#comparing-decoded-frames-at-receipt-and-output), [Linux shm and tmux](#linux-shared-memory-and-tmux-replies), [PNG trials](#png-differences-and-compression) |
| Terminal and editor | [Japanese edits](#single-unit-japanese-labels-and-address-edits), [mouse input](#sgr-input-in-the-tab-queue), [keys](#page-key-decoding-deferred), [clipboard](#osc-52-output) |
| File operations | [PDF export](#streamed-pdf-export), [names](#page-export-names), [uploads](#upload-validation-and-completion) |
| Bookmarks | [Disk writes](#saving-bookmark-edits), [filtering](#bookmark-filtering-and-confirmation-in-chrome), [refresh after saving](#bookmark-rows-after-a-save), [validation](#bookmark-name-validation) |
| Startup | [Locale fallback](#locale-fallback-during-startup) |

Run these Bash commands at the project root with the pinned dependencies
installed. Change the example shell path before running Chrome workloads.

```sh
casty_bench_tree() {
  local tree
  tree=$(mktemp -d) || return
  git archive "$1" lib bin package.json | tar -xf - -C "$tree" || return
  ln -s "$PWD/node_modules" "$tree/node_modules" || return
  printf '%s\n' "$tree"
}
base=$(casty_bench_tree 468d5b6)
# Chrome harnesses use a fresh HOME. Point to the binary outside that profile.
export CASTY_TEST_HEADLESS_SHELL=/absolute/path/to/chrome-headless-shell
```

## Streamed PDF export

In a Node 24 profile with a 120 µs sampling interval, the page regexp
accounted for 729 of 4,409 samples. Another 512 samples were in savePdf
on the line containing the match and 389 in latin1Slice. Node's
[Buffer search](https://github.com/nodejs/node/blob/v24.18.0/src/node_buffer.cc#L1085-L1155)
uses [nbytes](https://github.com/nodejs/node/blob/v24.18.0/deps/nbytes/include/nbytes.h#L289-L349)
directly on the bytes. Decode successive chunks into the same allocation,
retaining the last 11 bytes for a possible split page marker. Wait for
the whole file write before reusing the buffer. Only the 12th byte
needs the original non-word test. This retains the existing heuristic
for Chrome PDFs, including the distinction between Page and Pages.

For one file per process, run `node scripts/v8/pdf.mjs "$base" FILE 3`
and `node scripts/v8/pdf.mjs . FILE 3`. The harness uses one MiB per
base64 read and a final empty reply, verifies exact saved bytes during
warmup, and reports the page count. Compare that count between revisions.
Alternate the process order. The table used a separate combined runner
for seven pairs on CPUs 25,27,29,31. It replayed the three files in
succession in each process, using the same chunking and checks.
The timed section includes claiming, writing, closing and removing
the file. Printing, network transfer and the verification reads are
excluded.

Print A4 with 12 mm margins. Start each page with a numbered heading
and ten short paragraphs. Use 60 iterations for one page (44,094 B),
14 for 350 pages (1,144,619 B) and three for 16 pages each with a
600×380 canvas of opaque pseudorandom RGB pixels (11,044,369 B).
Times are ms per PDF.

| Node | One page | 350 pages | Images | Images CPU |
|---|---:|---:|---:|---:|
| 22 | 1.28 → 1.17 | 6.88 → 4.66 | 54.67 → 25.54 | 58.79 → 26.63 |
| 24 | 0.84 → 0.80 | 5.03 → 3.83 | 44.48 → 17.95 | 45.99 → 17.66 |
| 26 | 1.25 → 1.36 | 7.50 → 4.26 | 68.12 → 31.28 | 71.69 → 30.25 |

Images improved in all 21 pairs, with Node 24 throughput rising from
22 to 56 files/s. A separate six-pair Node 24 run used a real CDP
connection, timing from the print stream handle to file close. Images
took 367.52 → 319.30 ms elapsed and 171.56 → 96.97 ms Node CPU.
Small files showed no clear benefit over CDP. One page took 5.58 →
6.79 ms and 350 pages 54.96 → 56.86 ms. All saved bytes matched each
stream and all page counts matched the known lengths. Across 842
additional cases per Node version, variable splits, all delimiter byte
values, empty chunks and mixed UTF-8 and base64 reads agreed.

For a separate `--trace-opt --no-concurrent-recompilation --print-opt-code
--print-opt-code-filter=savePdf` run, call savePdf 120 times with 16
reads per file and 260 page markers. On both architectures the original
Node 22 caller did not report an optimizing compilation. The trial
reached TurboFan (20,000 B x64, 17,012 B ARM64). On 24 and 26 both
revisions reached Maglev. Typical single exports may stay cold.

## Linux shared memory and tmux replies

[Kitty's reader](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/graphics.c#L542-L549)
unlinks the object after mapping it. In a Node 24 sender profile at
`468d5b6`, `unlinkSync` itself took 7.8% of samples with that behavior
simulated, plus native unlink work. [Node's existence check](https://github.com/nodejs/node/blob/v24.18.0/src/node_file.cc#L958-L975)
avoids a thrown ENOENT on a normal retirement. The extra lookup cost
up to 19% CPU for unread 1 KiB frames in isolation. [Node's UUID implementation](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/crypto/random.js#L318-L371)
suggested batching random input. Each Linux frame consumes a distinct
16-byte slice from `randomBytes(512)` even on failure. The probe and
Darwin retain individual allocations. In a tmux profile `wrapKitty`
took 7.7% of samples. Prepare the constant DA1 envelope whenever
passthrough changes. Skipping a one-element join gave mixed results
once the output string was encoded.

Ryzen 5950X WSL2, Linux x64 Node 22.24.0 / 24.18.0 / 26.15.1.
Median of five alternating process pairs. CPU is process time per send.
Wall time includes the mock consumer, with throughput in thousands of
sends/s. The last column shows separate Node 24 p95 samples from three
pairs using `performance.now()` around send and reply. No TTY, browser,
terminal decode or real acknowledgement delay was measured.

|1 KiB Base64|CPU change, 22 / 24 / 26|24 CPU µs|24 wall µs|24 k/s|24 p95 µs|
|---|---|---|---|---|---|
|shm consumed|−26 / −32 / −37%|86.2 → 58.8|87.6 → 73.3|11.4 → 13.6|142 → 73|
|shm unread|−13 / −17 / −16%|59.1 → 49.1|60.0 → 58.2|16.7 → 17.2|83 → 69|
|tmux inline, DA1 only change|−9 / −17 / −7%|3.37 → 2.79|3.36 → 2.78|298 → 359|6.61 → 6.03|

At 64 KiB consumed shm CPU fell 18–26%. Unread shm ranged from −10% to
+0.6%. At 4 KiB tmux on Node 26 a 13% increase reversed on a longer run
(−17%, seven pairs of 190k sends). Plain inline Node 24 p95 was
4.87 → 4.91 µs. Large inline results varied. Avoid extrapolating
small-packet measurements to frame rate.

To reproduce, use `CASTY_PARTIAL=0` and `TERM_PROGRAM=kitty`, no inherited
multiplexer or SSH variables and `setDisplaySize(128, 32, false)`.
Cycle five `Buffer.alloc(size * 3 / 4, 100 + i).toString('base64')` inputs.
Call `sendFrame` then `frameAcknowledged`. In the stdout stub encode
string writes with `Buffer.from` and return true. For consumed shm decode
the command path and unlink under `/dev/shm` in the stub. For tmux set
`SSH_TTY`, call `detectRemoteTmux` with an XTVERSION tmux 3.5a reply
and refresh a remote origin at (3, 7). Pin each pair on one logical CPU
among 10/12/14/16. Warm up min(20000, n >> 3) calls and then measure
`process.cpuUsage()` and elapsed time for n = 4,500 / 1,800 shm (1/64 KiB)
or 125k / 80k / 3,200 tmux (1/4/64 KiB). Use 9k shm or 140k inline for
latency. Run `--cpu-prof --cpu-prof-interval=100` separately with a counting
sink and no string encoding.

In separate `--trace-opt --trace-turbo-inlining --print-opt-code` runs
on x64 and QEMU ARM64, TurboFan inlined `releaseShm` into `publish` on
all three versions. `--no-concurrent-recompilation` with 18k shm and 40k
tmux calls produced `publish` and `beginFrameOutput` code (Node 22 inlined
the latter into `outputFrame`, so also inspect a default 12k tmux run).
Node 24 x64 / ARM64 DA1 caller instruction bytes fell from 6128 / 5604
to 5424 / 4932. `publish` grew from 4368 / 4008 to 4632 / 4296.
ARM64 timings were excluded.

Fifty comparisons matched the output bytes after normalizing random names
and PID-dependent IDs. These included file/shm contents, DA1 disabled,
4,096-byte chunks and tmux DCS splits. At 1 KiB, 100 shm sends totaled
13,779 command bytes and 12 plain inline sends totaled 13,251 bytes.
`node --test test/kitty.test.js` passed all 91 tests per version with
Kitty 0.41.1 (Debian build) running both native parser checks via `+runpy`. An extra x64 and QEMU ARM64 run forced the second
refill to throw and checked 128 successful names against all generated
slices, mode 0600, contents, cleanup and recovery.

## Single-unit Japanese labels and address edits

Compared with `468d5b6` using the new `scripts/v8/ui.mjs` on both sides.
On Node 24 the baseline profile of changing news tabs and Japanese
replacement, typing and deletion attributed 2,982 of 10,579 samples to
`characters`, 1,806 to `padEndByWidth` and 1,501 to GC. The 8 KiB
mixed paste alone gave 154 of 699 samples to `_measureEdit` and 98 to
`_editView`. These are UI calls against an 80-column sink including UTF-8
sizing. They exclude terminal I/O, painting and Chrome.

[Bun's UTF-16 width accumulator](https://github.com/oven-sh/bun/blob/dab3439b11934ae6b0d43a7aa57f18eb7a420723/src/jsc/bindings/stringWidth.cpp#L877-L899)
and [unicode-segmenter's CJK classification](https://github.com/cometkim/unicode-segmenter/blob/5d3c7380a85bf518cb9937427926c27a2159313d/src/grapheme.js#L92-L103)
suggested checking for predictable widths and boundaries. Restrict the
shortcut to **whole strings** of printable ASCII, ellipsis and selected
kana, ideograph, punctuation and fullwidth ranges. Every unit then occupies
one grapheme and at least one cell. A combining dakuten, a ZWJ sequence or
a control in a mixed string keeps the existing segmentation path. Beyond
the existing 4,096-unit cache limit, build offsets only within one row
on each side of the cursor. The initial guard still scans the input.
Dropping the cache for shorter edits too cost 3.07 → 9.63 µs on
`arrows/long-jp` in a four-pair Node 24 trial.

Ryzen 9 5950X, separate processes, five alternating pairs. Values are
medians per side in Node 22.24.0 / 24.18.0 / 26.15.1 order. Each row
won all five pairs on each runtime. CPU and throughput shown for Node 24.
The harness verified event digests, byte counts and writes independently.

| Input | x64 wall µs/op, 22 / 24 / 26 | CPU µs/op, 24 | ops/s, 24 | B/op |
| --- | --- | ---: | ---: | ---: |
| `tabs/news`, four changing titles | 72.7→19.5 / 89.8→17.7 / 59.9→13.1 | 99.0→21.9 | 11,141→56,407 | 423 |
| `replace/large`, 8,192 ASCII + 界 + digit | 389→46 / 575→70 / 316→49 | 583→152 | 1,740→14,262 | 113 |
| `replace/large-jp`, 6,145 units | 5,650→35 / 1,962→37 / 1,859→38 | 1,965→75 | 510→26,795 | 160 |
| `arrows/uncached-jp`, 4,608 units | 3,270→61 / 789→85 / 1,030→34 | 1,005→153 | 1,268→11,797 | 138 |

Small and fallback workloads varied under shared load. Node 24
`type/emoji` went from 26 to 43 µs and ASCII replacement from 7.5 to
8.6 µs. At six repeats per run, median paired ratios for the combining
mark + ZWJ query were 1.04 / 1.02 / 0.94 and for repeated decomposed kana
0.86 / 1.31 / 1.53. Isolating decomposed kana for seven pairs at 20
repeats on 24 and 26 gave 0.98 and 0.90. No speed claim for these inputs.
The 44 URL bar tests passed on all three runtimes. A separate local
differential check (seed 124775) matched 18,000 edits and 18,000 pads per
runtime, including search, clicks, resizing, control characters and emoji.
It checked all 21,366 accepted units against `charWidth` and segmentation
between ASCII letters.

With the Japanese caller mix, `padEndByWidth`, old `_measureEdit` and
new `editMetrics` reached TurboFan on all six targets. `padEndByWidth`
instruction bytes fell from 4,540→2,348 / 5,456→2,888 / 4,904→2,840 on
x64 and 4,324→2,328 / 5,112→2,752 / 4,672→2,792 on ARM64. The last
standalone Node 22 `_editView` grew from 3,788→5,968 on x64 and
3,668→5,552 on ARM64. It was not emitted separately on 24 or 26 in
this run. ARM64 used QEMU for generated code only.

Run from the candidate checkout with `$base` pointing to `468d5b6`.
Repeat the timings with each x64 Node on PATH and the diagnostics with
each x64 and ARM64 binary. For ARM64 replace `node` in the diagnostic
loop by the emulator, sysroot and matching Node executable.

```sh
taskset -c 18,20,22,24 node --test test/urlbar.test.js
CASTY_BENCH_REPEAT=12 taskset -c 18,20,22,24 node --cpu-prof --cpu-prof-interval=100 --cpu-prof-dir="$TMPDIR" scripts/v8/ui.mjs "$base" 'replace/jp|type/jp|delete/jp|tabs/news'
CASTY_BENCH_REPEAT=12 taskset -c 18,20,22,24 node --cpu-prof --cpu-prof-interval=100 --cpu-prof-dir="$TMPDIR" scripts/v8/ui.mjs "$base" '^replace/large$'
taskset -c 18,20,22,24 node scripts/v8/compare-ui.mjs "$base" . 5 '^replace/(url|query|large|jp|ascii)$|^tabs/(news|spaces|technologist)$|^type/(jp|emoji)$|^arrows/long-jp$'
taskset -c 18,20,22,24 node scripts/v8/compare-ui.mjs "$base" . 5 '^replace/(large-jp|kana-mark)|^arrows/uncached-jp'
CASTY_BENCH_REPEAT=6 taskset -c 18,20,22,24 node scripts/v8/compare-ui.mjs "$base" . 5 '^replace/(query|kana-mark)|^arrows/long-jp'
CASTY_BENCH_REPEAT=20 taskset -c 18,20,22,24 node scripts/v8/compare-ui.mjs "$base" . 7 '^replace/kana-mark$'
for root in "$base" .
do
  taskset -c 18,20,22,24 node --trace-opt --no-concurrent-recompilation --print-opt-code scripts/v8/ui.mjs "$root" '^type/jp|^tabs/news|^replace/jp'
done
```

## Page export names

[Chromium](https://github.com/chromium/chromium/blob/137.0.7151.68/net/base/filename_util_internal.cc#L246-L261)
consults the hostname only if better names are unavailable. In a Node
24 profile of pageFileName, URL parsing took 807 of 2,188 samples and
clean took 527. Defer hostname extraction until the cleaned title is
empty. Collapse whitespace and invisible characters together, then take
the first 100 Unicode code points without an array of all characters.
Keep normalization before truncation and dot removal after it.

Run pageFileName with extension `.pdf` and URL `https://example.com/news`.
Use the title `ニュース | Web News (2026)` 30,000 times, ` ... ` 20,000
times, then 1,024 repetitions of `東京🔭` as one title 1,500 times. For
the last two cases use a data:text/html URL with 262,144 ASCII x's and
the original title 180 times, then an empty title 100 times. Warm each
case with 10% as many calls and sum result lengths. Seven alternating
process pairs against `40c2e39` on CPUs 25,27,29,31 gave these median
times in µs per name, excluding CDP history retrieval and file I/O.

| Node | Short title | Host fallback | Long title | Titled data URL | Titled data URL CPU |
|---|---:|---:|---:|---:|---:|
| 22 | 2.38 → 1.61 | 1.85 → 1.55 | 47.5 → 33.9 | 680 → 1.30 | 681 → 1.39 |
| 24 | 2.46 → 1.31 | 1.95 → 1.42 | 54.2 → 38.0 | 437 → 1.26 | 442 → 1.41 |
| 26 | 2.05 → 1.04 | 1.85 → 1.29 | 55.1 → 16.5 | 181 → 0.86 | 181 → 1.02 |

Empty titles still require parsing. The untitled data URL varied on
Node 24 from 383 → 568 µs in this sequence to 798 → 762 µs in nine
isolated pairs of 300. No gain claimed there. Compare 25,000 mixed
Unicode titles, including isolated surrogates, against the old output.
With `--no-concurrent-recompilation --trace-opt --print-opt-code
--print-opt-code-filter=pageFileName`, all six builds reached TurboFan.
Final x64 and ARM64 instruction bytes were 2,916 → 2,052 and
2,944 → 2,136 on 22, 4,696 → 5,472 and 4,512 → 5,200 on 24,
4,664 → 4,568 and 4,448 → 4,312 on 26.

## Upload validation and completion

A Node 24 profile on `55c32fe` spent 19,554 of 30,462 samples idle,
4,449 in access and 3,137 in stat. Check files and follow symlinks in
bounded groups, following [p-map's concurrency limit](https://github.com/sindresorhus/p-map/blob/v7.0.3/index.js#L155-L173)
and [libuv's four default workers](https://github.com/libuv/libuv/blob/v1.51.0/src/threadpool.c#L195-L215).
No package or thread pool changes. Stop at the 202nd readable match,
even if failures require looking at more entries. Literal paths still
run first. Completion appends a slash to directory links and leaves
broken links visible. Only readable files enter the sorted upload list.

Run `taskset -c 21,23 node scripts/v8/glob.mjs "$base" . 9 many`,
substituting the other workload names below. Each batch checks exact
paths or the error message in a directory of 3,072 files. Node 24
median wall and process CPU ms per selection, excluding Chrome.

| Workload | Wall | CPU |
|---|---:|---:|
| single | 4.23 → 3.84 | 4.41 → 4.17 |
| multi | 4.69 → 3.91 | 5.08 → 4.21 |
| miss | 3.16 → 3.01 | 3.20 → 3.10 |
| many (192 matches) | 25.72 → 9.97 | 25.27 → 12.66 |
| overflow | 10.44 → 8.39 | 10.20 → 8.40 |

Separately, create f000.txt through f199.txt, f200.csv and f201.csv,
one relative symlink per file with prefix ln-, a subdirectory, a link
to it, a broken link (both prefixed ln-) and one unrelated regular file.
Run resolveUploads with multiple enabled, then pathCandidates for ln-.
Five warmups then nine calls per case, seven alternating process pairs
on CPUs 25,27,29,31. Median elapsed ms. With 200 regular files CPU fell
22.94 → 16.36, 18.72 → 17.42 and 19.34 → 13.70 ms respectively.
Small batches can be slower, especially a lone wildcard match on 24.

| Node | f000.tx* | f*.txt | ln-*.txt | Link completion |
|---|---:|---:|---:|---:|
| 22 | 0.90 → 0.86 | 23.49 → 11.73 | 48.02 → 22.59 | 26.08 → 11.51 |
| 24 | 0.78 → 0.93 | 19.18 → 12.39 | 39.95 → 20.75 | 20.60 → 9.79 |
| 26 | 1.27 → 0.92 | 20.03 → 9.59 | 50.68 → 16.68 | 26.58 → 9.02 |

Alternate `f00*.txt` selection and `ln-f00` completion 60 times with
`--trace-opt --no-concurrent-recompilation --print-opt-code --print-maglev-code`.
Both functions reached TurboFan on 22 and Maglev on 24 and 26 on both
architectures. The extra await paths increased resolveUploads instruction
bytes on x64 / ARM64 by 2,088 / 1,464, 2,560 / 1,988 and 2,836 / 2,292.

## Comparing decoded frames at receipt and output

[Node 24's V8 equality paths](https://github.com/nodejs/node/blob/v24.18.0/deps/v8/src/builtins/builtins-string-gen.cc#L164-L324)
scan long common prefixes. Both the browser handler and the sender
can pay that cost. Like [memchr](https://github.com/BurntSushi/memchr/blob/2.7.6/src/arch/generic/packedpair.rs#L15-L21),
check a small part first to reject some mismatches. [libpng emits an empty IEND](https://github.com/pnggroup/libpng/blob/v1.6.50/pngwutil.c#L1005-L1010).
The last 24 Base64 characters cover that 12-byte chunk and the preceding
CRC even with padding. Only a mismatch rejects a frame. Equal suffixes
always reach strict equality. With just the browser change, `prepareFrame`
still accounted for 27% of a Node 24 direct replay profile, and `sendFrame`
for 34% with delayed replies.

Set `frames_base=$(casty_bench_tree 9394ae6)`. Run
`node scripts/v8/frames.mjs "$frames_base" all 256 1249588 inline`
and repeat with `.` as the root.
Also run `browser` and `pending`, which retires
one frame per eight inputs. This compact harness generates independent
Latin-1 strings, a first difference at length − 20, early and middle
differences, exact repeats, identity, size changes and transitions. It
checks callback and reply counts. For a separate ws replay use Chrome PNGs from a 1280×720 canvas with
240 rows of deterministic noise at the top. Alternate a 4×4 red box at
x=1200 and x=1198 near the bottom (y=700), then move it one pixel per frame. Frames 0
and 4 have 1,249,588 characters and agree through 1,241,156. Motion cycles
0/2/4/6. Duplicates use 0/1 and size changes use 0/6.
Partial comparisons were disabled. TTY transmission, image decoding and
real terminal latency are excluded.

Ryzen 5950X WSL2 Node 24.18.0, real ws receiver, 64 KiB input pieces.
Three warmups then 23 rotating blocks of 24 inputs per variant. CPU is
the median of each block's mean µs/input. All variants emitted identical
byte counts. Output rates count input events, including dropped frames.

|Input|Base CPU|Browser alone|Shared CPU|Shared events/s|p50 µs base → shared|Output bytes/block|
|---|---:|---:|---:|---:|---:|---:|
|Equal size, inline|2128|2139|1572|636|1383 → 805|30,058,056|
|Motion, inline|1944|1636|1444|692|1259 → 757|30,058,008|
|Equal size, delayed|1733|1391|1085|922|1177 → 508|5,009,676|
|Motion, delayed|1438|1315|886|1128|1042 → 500|6,262,079|

Inline equal-size p95 stayed near 6.34 ms. Delayed p95 fell from 4.52 to
1.59 ms. Five separate-process comparisons of 96 events also reduced
equal-size CPU (2940 → 1981 inline, 2233 → 1230 delayed). Unaffected
inputs were noisy. Delayed size changes ranged from −30% in separate
processes to +33% in paired blocks. Repeated equal PNGs varied too.
Direct replays without ws on Node 22.24.0 / 24.18.0 / 26.15.1 gave
paired median CPU changes of −2 / −2 / +4% for separate equal strings,
−8 / +16 / +5% for an early difference and −10 / −9 / −11% for size
changes. A matching suffix with a middle edit still costs a full scan.
Reusing one large string by identity adds about 0.15–0.30 µs/input.
Skipping the slice through 4096 characters kept repeated 3176-character
strings within 5% instead of +28–37%. No rendering threshold changed.
Alternating two 320,400-character PNGs with simulated successful Linux
shm placement replies reduced direct CPU by 56–61%. On 24 it fell from
39.3 to 27.4 µs with only the browser change and 18.3 µs with both.

For generated code replay 26,000 alternating pairs of 8192-character
Latin-1 strings, changing character length − 21 every other frame.
Use `--trace-opt --trace-turbo-inlining --print-opt-code
--no-concurrent-recompilation` and the relevant `--print-opt-code-filter`,
or `--print-maglev-code` on 26. x64 and QEMU ARM64 agreed. TurboFan
inlined the helper into `onScreencastFrame` on all three versions.
`prepareFrame` used TurboFan on 22/24 and Maglev on 26. Instruction
bytes grew on 24 from 10,280 / 9,528 to 14,016 / 12,520 and on 26 from
9,992 / 9,940 to 11,012 / 10,948, ordered x64 / ARM64. ARM timings are
excluded. All 126 tests in `capture`, `kitty` and `v8-ui` passed on each
x64 version, including native Kitty. Checked exact comparisons at every
single edit position around lengths 24 and 4096 on both architectures.

A browser-only prototype checked the suffix even for short strings.
With real Chrome and no terminal output the Node 24 median from ws
message to acknowledgment submission for the alternating boxes fell
1.393 → 0.932 ms over six pairs. Total CPU including socket reads and
GC was inconsistent (+9.8% in this scene). Comparing incoming ws chunks
against a saved frame instead retained a string and cost 23% more on
Node 22 late differences. Leave the ws receiver unchanged.

## Saving bookmark edits

[The earlier bookmark trial](oss-performance-2.md#bookmark-page-and-quick-add)
stopped at preparing a request. A Node 24 profile of real file saves
at 100 µs had 20,477 samples. Of 2,292 in editBookmarks, 954 were on
Object.entries and 1,279 on Object.fromEntries. The two main readFile
stacks had 1,565 and 1,636 samples on JSON.parse.

Only a legacy rename needs a new map to preserve key order. Update the
parsed map directly for other edits. [Lodash](https://github.com/lodash/lodash/blob/4.17.21/lodash.js#L2416-L2426)
defines an own data property for `__proto__`. The rename path uses a
null-prototype object. [esbuild](https://github.com/evanw/esbuild/blob/v0.25.12/internal/cache/cache_ast.go#L89-L107)
checks the input before reusing parsed JSON. Here the reuse lasts only
through the same save. Retain all pre-publication checks, then reopen
and hash the published file. Reuse the parsed bookmarks only on an exact
text match. Another writer's replacement still goes through JSON.parse.
Each reply gets fresh rows. Settings and host message ordering are unchanged.

Run `node scripts/v8/bookmark-saves.mjs "$base"` and repeat with `.`.
Use a fresh HOME per process and write two-space indented JSON plus LF.
Generate `Page i` and `https://example.org/i` for i starting at zero.
Use either an array of name and url objects or a legacy name-to-URL map.
Call savePage with each preceding version. Alternate the middle URL with
`https://example.org/other`, rename that entry to `Renamed` and back,
or add `new` at `https://example.org/new` and delete it. Warm up eight
saves per case. Time 30 saves for the array, 28 for 2,000 keys and eight
for 12,000 keys. Check the resulting file and SHA-256 revision. These are
medians of five alternating process pairs on CPU 4, in ms per save.
They include synchronous filesystem calls and building the page reply.
Socket and browser costs are excluded.

| Node | 2,000 keys, URL | 12,000 keys, rename | 12,000 keys, add/delete | 2,000 array rows, add/delete |
|---|---:|---:|---:|---:|
| 22 | 4.52 → 2.81 | 33.09 → 23.03 | 42.86 → 19.45 | 4.14 → 4.04 |
| 24 | 4.77 → 2.28 | 29.50 → 21.63 | 32.58 → 16.19 | 3.90 → 3.08 |
| 26 | 5.01 → 2.40 | 25.48 → 15.07 | 23.59 → 12.22 | 3.75 → 2.37 |

The URL edit and large add/delete each improved in all 15 pairs.
For the Node 24 URL edit, CPU was 4.77 → 2.28 ms and p95 6.74 → 3.48 ms,
about 210 → 438 saves/s. The final file was 83,783 B and the serialized
reply 138,779 B. Small cases varied. Editing one URL in 12 keys took
0.49 → 0.50 ms on 22. Reading 2,000 legacy keys without a save took
0.70 → 0.89 ms on 22 and improved on 24 and 26. A separate 1,926-case
comparison per version matched replies, errors and files including
special keys, numeric order, malformed siblings and changed return values.
Five more checks covered edits before and after publication, removal,
invalid replacement JSON and a symlink.

Trace the 2,000-key rename case separately with `--trace-opt
--no-concurrent-recompilation --print-opt-code --print-opt-code-filter=editBookmarks`.
On 24 and 26 add `--print-maglev-code --maglev-print-filter=editBookmarks`.
The baseline did not report an optimizing compilation for editBookmarks.
The new loop reached TurboFan on 22 (6,548 / 6,352 instruction bytes on
x64 / ARM64) and Maglev on 24 (5,284 / 5,260) and 26 (5,024 / 5,132).

## Locale fallback during startup

Baseline `55c32fe`. With `LC_ALL=C`, four Node 24 CPU profiles up to
the first host fork attributed 268 of 1,806 samples to `detectLocale`.
After the change this fell to 3 of 1,344. The original path constructed
an ICU date formatter just to read the locale.
[Node's navigator](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/navigator.js#L115-L119)
reads the default language directly.
[V8](https://github.com/nodejs/node/blob/v24.18.0/deps/v8/src/execution/isolate.cc#L7264-L7279)
maps C and en_US_POSIX to en-US. Accept only that result after the
existing environment lookup misses. On every tested major, using the
navigator unconditionally changed `C@calendar=buddhist` from
`en-US-u-va-posix` to `en-US-posix`. Keep the formatter for other
results and when navigator is disabled. The settings override still wins.
This runs once per process. There is no hot loop to tier up.

On a Ryzen 9 5950X, launch a fresh window process on pipes. Substitute
immediate 10×20 cell and DA1 replies, exit at the first host fork, and
time the process without profiling. Medians in ms from nine alternating
warm pairs and five cold pairs per Node, after two warm-ups. Elapsed
time improved in all 42 pairs with `LC_ALL=C`.

| Node | Warm elapsed | Warm CPU | First fill elapsed | First fill CPU |
| --- | ---: | ---: | ---: | ---: |
| 22.24.0 | 110.58→97.64 | 146.84→133.81 | 122.56→107.64 | 164.77→155.28 |
| 24.18.0 | 86.03→73.93 | 93.48→81.46 | 101.67→91.99 | 110.03→98.47 |
| 26.15.1 | 95.90→82.04 | 104.76→87.73 | 106.99→92.31 | 114.54→99.02 |

With a real Chrome Headless Shell 159.0.8154.59, Node 24 and fresh
profiles, time from spawn to the first size query fell 57.32→48.73 ms
(6 of 7 pairs). A data page setting its title to the browser language
reported en-US throughout. Time to that title varied (323.15→321.97 ms,
4 of 7), so there is no page-readiness claim. Tests and local checks on
each Node covered 45 locale strings and 24 combinations of locales
and disabled globals. C.UTF-8 and POSIX improved in all five warm pairs
each on 24. For ja_JP.UTF-8 and en_US.UTF-8 the existing early return
remains (median paired ratios 1.02 and 0.97). Help and version exit
before the config import (36.15→35.20 and 34.79→38.48 ms). The
missing-shell check went from 58.49 to 50.09 ms (4 of 5).

For an isolated check, keep the same disposable directory for warm runs.
Use a new one for the first cache fill. Alternate checkout order. The
preload substitutes the terminal replies and exits before starting Chrome.
It reports elapsed ms from the preload and cumulative CPU µs. To reproduce
the table, use a parent process to measure wall time from spawn through
exit with a monotonic clock and user plus system CPU from changes in
RUSAGE_CHILDREN. Use separate processes with
`--cpu-prof --cpu-prof-interval=100` to identify costs.

```sh
startup_base=$(casty_bench_tree 55c32fe)
scratch=$(mktemp -d)
for root in "$startup_base" .
do
  env -u NODE_COMPILE_CACHE -u NODE_DISABLE_COMPILE_CACHE -u NODE_V8_COVERAGE \
    -u TMUX -u TMUX_PANE -u CASTY_ENSURE_CHROME \
    HOME="$scratch" TMPDIR="$scratch" LC_ALL=C LANG=C CASTY_TRANSPORT=inline \
    taskset -c 18,20,22,24 node --import ./scripts/v8/startup.mjs \
    "$root/bin/casty.js" --headless-shell /bin/false
done
```

## SGR input in the tab queue

At `6126c4c` the Node 24 hover profile attributed 992/6279 samples to
the raw binding lookup and 1007 to the `Object.assign` line including
the arrival timestamp. [Crossterm](https://github.com/crossterm-rs/crossterm/blob/0.28/src/event/sys/unix/parse.rs#L157-L170)
routes SGR reports separately from keyboard codes.
[Node readline](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/readline/utils.js#L199-L207)
sets event fields directly. In casty the private null-prototype
`rawBindings` holds Mac Option characters and ESC b/f. Its two writers
accept no SGR sequence. Forwarded events bypass decoding. Skip that
lookup on SGR reports and set five existing queue fields in order.

Ryzen 5950X WSL2, one CPU, medians of four alternating pairs of fresh
processes. The harness runs the real stdin reader, tab decoder and queue
with an EventEmitter client and immediate CDP completion. Cycle 250
packets. Each holds 16 reports with zero-based index k across the cycle.
Use button 35, column 2 + k % 90 and row 2 + k % 29 for hover or button
65 at 13,24 for wheel. Yield after the first packet and every 32 after
that. Warm up 2000 reads and time 10500 hover or 8500 wheel reads.
Input bytes were 1,954,512 / 1,632,000 respectively and tty output was
zero. The wheel runs each dispatched 533 bounded events totaling
159,900 px. Hover dispatch counts vary with the motion timer.

|Node|Hover CPU ns/report|Wheel CPU ns/report|Hover wall ns/report|Wheel wall ns/report|
|---|---:|---:|---:|---:|
|22.24.0|1178 → 569|872 → 657|1173 → 561|864 → 647|
|24.18.0|1216 → 589|1252 → 828|1210 → 583|1243 → 821|
|26.15.1|1277 → 687|1141 → 853|1272 → 681|1132 → 845|

Node 24 hover throughput was 0.83 → 1.71 million reports/s. In 17
alternating blocks with Mac Option enabled, hold 32 packets at a time
and advance the clock 20 ms before each batch. Both variants dispatched
32 events per 1024 reads to matching final positions. Node 24 p95 time
inside `stdin.emit` for one 16-report packet was 27.97 → 16.90 µs
for hover and 33.23 → 18.83 µs for wheel. Single hover reports with
one event-loop turn apiece varied within 3% in four fresh pairs.
Kitty press/release CPU on 24 rose 20% in that run and fell 10% in
alternating blocks. Do not infer keyboard or physical input latency
improvements. At 300 reports/s the burst savings are about 0.02% of one CPU.

In separate 4200-read hover runs with Mac Option enabled, use
`--trace-opt --trace-turbo-inlining --no-concurrent-recompilation
--print-opt-code --print-opt-code-filter=queueInput`. TurboFan inlined
`decodeInput` into `queueInput` on x64 and QEMU ARM64 across all three
versions. The x64 ObjectAssign call disappeared. Instruction bytes on
24 grew from 11920 to 12176 on x64 and from 10632 to 10720 on ARM64.
ARM timings are excluded. Use `node --test --test-concurrency=1
test/input.test.js test/input-transitions.test.js` to cover routing,
ownership, coalescing, delays and Mac Option keys.
All 106 passed without skips on each of the three x64 Node versions.

Repeat `node scripts/v8/input-queue.mjs "$base" hover 10500` with `.`.
Use `wheel 8500`, `single 9000`, `kitty 3500` and `hover 4200 mac` for
the remaining workloads and generated code.

## Bookmark filtering and confirmation in Chrome

The original render at `7e1ffe4` cached nodes but detached every row on
each key. A three-cycle Chrome 159 CPU profile of 1,000 entries included
243 of 1,530 samples under focus and 139 under replaceChildren. Most
time was in native layout and style work. [DOM Expressions](https://github.com/ryansolid/dom-expressions/blob/c80c6289b7945505e98b62bcae0a90414bb0770e/packages/dom-expressions/src/reconcile.js#L10-L39)
keeps common nodes and inserts or removes neighbors. Here retained
entries always have the same relative order. Keep those rows attached
and remove gaps between them. A new response can still replace every row.

Set `list_base=$(casty_bench_tree 7e1ffe4)`. Run
`node scripts/v8/bookmark-list.mjs "$list_base" 1000 4` and repeat with
`.`. Use 20 and 2,000 rows as controls. On CPUs 25,27,29,31 take six
alternating pairs each (four for 2,000 rows), discarding the first cycle
in every process. Median ms from JS dispatch through synchronous layout
in a 1200×800 viewport. This measures the renderer with Node 24 as
driver. It excludes terminal transmission and display time.

| Rows | Type pa after p | Narrow page to page 1 | No matches | Clear Japanese filter | Delete prompt | Cancel |
|---|---:|---:|---:|---:|---:|---:|
| 20 | 1.40 → 0.20 | 0.90 → 0.40 | 0.20 → 0.20 | 1.30 → 1.30 | 1.55 → 0.50 | 1.45 → 0.50 |
| 1,000 | 52.70 → 0.60 | 11.60 → 7.10 | 0.60 → 0.50 | 38.75 → 35.30 | 61.20 → 2.15 | 51.65 → 1.85 |
| 2,000 | 105.45 → 0.75 | 63.80 → 8.30 | 1.40 → 1.30 | 123.45 → 73.00 | 98.50 → 3.15 | 115.20 → 3.45 |

For pa with 1,000 rows, Chrome task duration fell 83.16 → 1.06 ms
and layout 33.97 → 0.14 ms. Showing the 77 Japanese matches from
an empty list took 4.20 → 4.60 ms. First load varied in both directions.

Replace 4 with `--verify` to compare the DOM, focus, height, scroll
position and PNG digests for all ten states. Chrome can round antialiased
corners differently after an incremental paint. Up to 120 pixels near
the right edges differed on the first comparison. Repainting both pages
in full gave identical PNGs. Retaining nodes also enabled automatic
scroll anchoring while typing with the search box off screen. Exclude
the list from anchoring to restore the previous positions. With 200
rows and a focused field, scroll to 0, 100, 300, 450, 5000, 6600 and
8000 px. Filtering to page 1 and clearing it matched at all seven offsets.

## Bookmark rows after a save

At `be7cbf6`, a successful save replaced every entry with a newly
parsed object. For 1,000 rows a Chrome 159 profile of 12 saves included
133 of 1,566 samples under remove and 141 in focus, with substantial
native layout costs. [TanStack Query](https://github.com/TanStack/query/blob/341cab7ecab115ee9c19c707336f8906b2ad1af3/packages/query-core/src/utils.ts#L392-L435)
reuses identical values at corresponding positions. Check only the
three fields returned by the bookmark service. Always take the new
version and list. Stop reuse at the position of a deletion. With four
identical array rows, editing the third, deleting the first and canceling
otherwise returned focus to the fourth. A conflict invalidates hidden
rows as well, so clearing the filter cannot restore enabled buttons.

Set `save_base=$(casty_bench_tree be7cbf6)`. Run
`node scripts/v8/bookmark-list.mjs "$save_base" 1000 4 save`
and repeat with `.` as the root. Use five pairs at 20 and 1,000 rows
and three at 2,000. Discard the first cycle. Chrome medians from the
save or confirmation click through API response, DOM update and
synchronous layout, in ms. Exclude field entry and opening the form.

| Array rows | Edit middle URL | Restore URL | Append | Delete last |
|---|---:|---:|---:|---:|
| 20 | 5.6 → 4.1 | 5.1 → 4.0 | 5.6 → 4.0 | 5.3 → 3.8 |
| 1,000 | 87.9 → 17.1 | 81.9 → 16.8 | 78.9 → 17.7 | 76.3 → 12.9 |
| 2,000 | 170.1 → 49.7 | 174.8 → 39.6 | 191.6 → 48.9 | 144.7 → 34.2 |

For a 1,000-row edit, Chrome task duration fell 120.1 → 29.2 ms and
layout 32.5 → 1.2 ms. The table predates the guard on shifted array
ids. The measured deletion was at the end. A rerun with the guard
still showed the reduction. With `1000 --verify save` and
`20 --verify save`, all four states matched including full-repaint
PNGs. Separate Chrome checks covered duplicate names and URLs, malformed
siblings, a filtered editor, middle deletion and a changed file.

## Bookmark name validation

At `7066436`, validation read and trimmed the same name in every
iteration of the duplicate scan. The callback accounted for 15 of 361
samples in a Chrome profile of 400 inputs with 2,000 legacy keys.
[Blink's input getter](https://github.com/chromium/chromium/blob/137.0.7151.68/third_party/blink/renderer/core/html/forms/html_input_element.cc#L1197-L1210)
returns the stored text for a text field. Take the trimmed values once
per synchronous validation. Still check the original name for controls.

Use the fixture from bookmark-list.mjs as a legacy dictionary. Click
Add, fill the URL with https://example.net/ and cycle Unique, Page 0,
the last name padded with spaces, empty, not present, Bookmark,
日本語 and Example. Dispatch a bubbling input on the name, check the
save button and force layout. Yield every 16 inputs. Median of seven
alternating process means on CPUs 25,27,29,31, 512 inputs with the
first 64 excluded. At 2,000 keys the event took 99 → 52 µs, or 185 →
136 µs including layout. An array of 2,000 rows took 33 → 34 µs for
the event, and a 20-key dictionary 26 → 30 µs. Five separate pairs
using 1,000 keys and 2,048 leading spaces took 1.085 → 0.044 ms per
event. Button states matched throughout. The savings are small for
ordinary names and do not predict terminal response time.

## Trials without a production change

### PNG differences and compression

In the Node 24 Worker profile at `468d5b6`, 7,105 of 16,810 samples
were in synchronous zlib work, 2,991 on the delta addition line and
2,123 in compareOffset. [TurboVNC](https://github.com/TurboVNC/turbovnc/blob/e6a31885cc4637e036bdc1a8c2a0db6c9019aaa0/unix/Xvnc/programs/Xserver/hw/vnc/rfbserver.c#L2415-L2458)
checks smaller regions for changes. [zune-png](https://github.com/etemesi254/zune-image/blob/2f08eca3f221b7531711b75f10f2c9a086dbd5c0/crates/zune-png/src/filters/de_filter.rs#L358-L363)
uses wrapping addition for Up. Three trials used 128-byte blocks, a
second 128-byte pass inside differing 512-byte blocks, or exact checks
to skip one unchanged half before adding the other half.

Use a 1280×720 Chrome canvas with 120 numbered labels in the top 180
pixels. Seed with that page, then vary the colors in rows 204–553 over
eight frames. Replay on a 128×40 inline grid, transferring and reusing
the decode buffer. Warm eight frames, time 32, rotate the four variants
over four runs on CPUs 25,27,29,31. All 72 replies across nine scenes
matched, including exact crops. The extra 128-byte pass helped the
boundary case from the second round (edits at x=170 and 511 with
markers at 2 and 689, over 270 rows). Wall / CPU ms per frame changed
from 2.45 / 3.91 to 1.83 / 2.03. But 800-pixel stripes took 3.12 /
3.37 → 3.80 / 4.02, 438-pixel stripes 2.25 / 2.31 → 2.61 / 2.69,
and a text feed 5.81 / 6.25 → 6.25 / 6.56. Both other variants
also slowed the wide stripes. Keep the existing scan.

[Node's bundled zlib](https://github.com/nodejs/node/blob/v24.18.0/deps/zlib/deflate.c#L438-L453)
also allows a different memory level at the same compression level.
Extract the raw rows from 127 inline crops across 14 groups including
text, lines, moving shapes, stripes and scroll. Verify every reinflated
byte. Rotate memLevel 6–9 for two warmups and seven timed samples per
group on CPU 16. Sum median level-1 deflate times. Raising 8 to 9 cut
IDAT bytes from 1,513,288 to 1,509,515. Node 22/24/26 wall totals
in ms were 35.53 → 35.91, 39.17 → 39.19 and 38.63 → 38.82. Both
lower levels cost more time and more bytes. A full Worker comparison
of 112 frames on each of inline and local paths agreed on all decisions,
placements and pixels. The [earlier dynamic trial](https://github.com/sanohiro/casty/blob/61c1077/scripts/v8/dynamic-codec.mjs#L19-L25)
saved CPU on some large M1 video crops on Node 24 but triggered another
full replacement and increased total bytes. Keep the default.

### Page key decoding deferred

On `40c2e39`, a Node 24.18.0 profile of 80,000 Kitty press/release
pairs through the window decoder and tab queue with immediate mock CDP
replies attributed 7.4% of samples to `keyboardReport`, 4.7% to
`extendedKey` and 4.1% to `parseInput`. With a real Chrome Headless
Shell 159.0.8154.59 textarea and 480 pairs, those functions took
147 of 12,654 samples combined (1.2%). The process was idle for 72.7%.

[Ghostty](https://github.com/ghostty-org/ghostty/blob/de9e64492d68819d017548a7a2fe9f46ae726478/src/input/key_encode.zig#L292-L310)
checks only for the second code point and
[Kitty](https://github.com/kovidgoyal/kitty/blob/ce54689dbf85743f9764860475d0a2734f5f7a39/tools/tui/loop/key-encoding.go#L303-L306)
compares one decoded rune's byte length against the input. A local trial
checked one UTF-16 unit or one valid surrogate pair, decoded a single
associated number without splitting it, skipped the unmodified key name
join and added event fields directly to fresh key records.

Four alternating process pairs on a Ryzen 9 5950X. Feed one read per key
into an EventEmitter stdin with flags 31 and default bindings. Cycle
`castyInput` with a lowercase key code, modifier 1 or 2, associated text
and matching release. Await the keyUp reply and a setImmediate before
sending the next pair. Use one third as many warm-up keys as timed keys.
An independent mock check matched the 720 ordered CDP calls for 240 keys
(87,360 bytes of JSON method/parameter arrays).

* With a mock, median time to the first CDP call fell 4.55→4.06 / 4.60→3.72 /
  4.37→3.81 µs on Node 22.24.0 / 24.18.0 / 26.15.1.
* In Chrome on Node 24, median first call took 45.6→41.9 µs. Median
  keyUp reply took 1.838→1.878 ms, p95 2.454→2.422 ms, two wins in
  four. Node CPU was 498→508 µs per key and throughput 514→511 keys/s.
  Legacy ASCII also won two pairs out of four (1.226→1.192 ms).
* Six repeats between press and release in the same read improved
  mock throughput (29.25→23.85 µs per read on 24). In Chrome, median
  reply fell 11.36→10.40 ms in this artificial burst, three wins in four,
  with baseline process medians spanning 9.46–14.09 ms. Mixed layouts
  and 16 SGR moves per read had no reliable gain. No terminal I/O or
  screen capture. Keep the current decoder and queue ordering.

Generated code in the same caller reached TurboFan for `extendedKey`,
`keyboardReport` and `decodeInput` on x64 and emulated ARM64. The last
Node 24 `keyboardReport` body fell 6,688→5,480 B on x64 and 5,584→4,608 B
on ARM64. QEMU supplied no timing results.

### OSC 52 output

[Node's stream writer](https://github.com/nodejs/node/blob/v24.18.0/src/stream_base.cc#L349-L377)
sizes long UTF-8 strings before writing them. A Node 24 profile of the
tmux path at `6126c4c` attributed 1,169 of 4,364 samples to writeUtf8String
and 406 to wrapKitty. Try latin1 output and double just the initial
escape before wrapping. The Base64 payload is ASCII.

Repeat 世界電車🔭 to 131,070 UTF-16 units. Send two warmups and ten
copies from a child in a raw PTY under tmux 3.7c, with passthrough on
and set-clipboard off. Read the outer PTY and check all twelve OSC
payloads byte for byte. In six alternating pairs, ms per write including
backpressure were 27.81 → 27.13, 26.63 → 25.16 and 26.89 → 28.61
on Node 22/24/26. CPU was 12.24 → 11.55, 10.37 → 9.74 and
11.48 → 12.81 ms. A pipe to cat improved on all three. A plain
PTY with no tmux slowed on 22 and 24, even with explicit Buffer
assembly. Keep the original writer.

## Combined checks

Compare `468d5b6` and `929be3c` using the final scripts and one runtime
at a time. `node scripts/v8/ui.mjs "$root" '' --verify` gave identical
results for all 77 cases on each x64 runtime. On ARM64 Node under QEMU,
repeat with `'^tabs/news|^replace/(large-jp|kana-mark)|^arrows/(long-jp|uncached-jp)'`.
All five results matched per runtime. Chrome 159 on x64 matched for
`node scripts/v8/bookmark-list.mjs "$root" 1000 --verify` and the same
command with `save` appended. These checks compare full repaints.

`python3 scripts/e2e/tty-input.py` verifies output bytes, burst coalescing,
resize and quit with a throttled PTY. The median input delay in the
sliced-write path was 6.6 / 4.5 / 4.5 ms on 22/24/26. With tmux framing
it was 6.6 / 4.4 / 4.4 ms. This test mocks the tmux environment.
Use it as a responsiveness check. The sliced-write behavior predates
these changes.

Set `CASTY_TEST_HEADLESS_SHELL` and `CASTY_TEST_KITTY` to the absolute
paths of Chrome Headless Shell 159 and Kitty 0.41.1. Run `node --test`
with the corresponding Node binary first on PATH. The final checkout
passed 460 of 463 tests on each x64 version, including real Chrome
and Kitty's native parser. Zero failures, three skips for the macOS
shared memory and microphone checks. No native ARM64 or macOS timing
was available. Runtime dependencies and rendering cutoffs are unchanged.
