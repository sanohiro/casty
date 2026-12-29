# Second pass through the OSS index

The baseline is `c6fe333`, after the [first pass](oss-performance.md).
For upstream sources by operation, see the [index](../oss-references.md).
Times are local to a Ryzen 9 5950X running Linux x64 under WSL 2 with
Node 22.24.0, 24.18.0 and 26.15.1. ARM64 Node runs under QEMU check
output and generated code only. Use separate untraced processes for
timings. Run the current harness against both revisions.

```sh
base=$(mktemp -d)
git archive c6fe333 lib bin package.json | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
```

## Terminal window title

A Node 24 CPU profile of `title/` with three repetitions at 150 µs
intervals put 1,674 of 2,815 samples in windowTitle. Long titles used
to visit every grapheme up to the terminal's byte limit. [V8's
containing implementation](https://github.com/v8/v8/blob/13.8.258.31/src/objects/js-segments.cc#L62-L90)
can ask ICU for a single boundary, including when the index lands on a
trailing surrogate. After sanitizing, slice ASCII directly. Otherwise
binary search the first overflowing UTF-16 prefix and keep everything
before its last grapheme. The search needs at most eight byte counts.

An earlier [encodeInto](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/encoding.js#L360-L370)
trial lost valid text in 20 of 22,733 cases on Node 26. With U+0600
repeated 123 times followed by ab, the 247-byte destination took only
246 bytes. The final implementation matched all 22,733 titles on each
version. The harness compares the resulting UTF-8 bytes. Tests also check
raw strings, combining marks, flags, ZWJ sequences and lone surrogates.

```sh
CASTY_BENCH_REPEAT=2 node scripts/v8/compare-ui.mjs "$base" . 6 '^title/'
for root in "$base" .; do
  node --trace-opt --print-opt-code --print-opt-code-filter=windowTitle \
    scripts/v8/ui.mjs "$root" '^title/'
done
```

Median elapsed µs per new title, including UTF-8 sizing of the result.
Cached redraws bypass this function. All 18 pairs improved for each
overflowing case. This measures title creation before terminal I/O.

| Node | Short ASCII | 256 ASCII | 255 Japanese + prefix | 51 emoji + prefix |
|---|---:|---:|---:|---:|
| 22 | 0.13 → 0.12 | 83.64 → 0.41 | 35.05 → 5.41 | 15.09 → 4.99 |
| 24 | 0.16 → 0.13 | 23.21 → 0.50 | 10.72 → 4.44 | 6.82 → 3.88 |
| 26 | 0.16 → 0.14 | 22.56 → 0.41 | 12.90 → 4.45 | 7.25 → 3.81 |

For the Japanese case on 24, CPU was 10.73 → 5.08 µs and elapsed
throughput 93,000 → 225,000 titles/s with 255 B each. Both revisions
reached TurboFan in all six environments. Final Node 24 instruction
sizes were 3,628 → 3,556 B on x64 and 3,272 → 1,096 B on ARM64.

## Multiple wildcards in upload paths

[CPython fnmatch](https://github.com/python/cpython/blob/e8b5ab621ca28068ec86d4daaed873bbb66dd024/Lib/fnmatch.py#L172-L194)
commits to the earliest occurrence of an interior literal. Casty only
treats stars specially. Split the normalized pattern once, match both
edges and advance past each interior match. Never consume any part of
the suffix. Keep literal file lookup first. The old and new matchers
agreed for 1,545,775 pairs of patterns over a, b and star through
length seven with at least one star, and names over a and b through
length eight. This includes overlapping candidate literals.

```sh
node scripts/v8/glob.mjs "$base" . 12 multi
node scripts/v8/glob.mjs "$base" . 12 miss
node scripts/v8/glob.mjs "$base" . 24 single
```

Each batch performs six lookups over 3,072 files in alternating warm
processes. Timings include directory reads, normalization and access
checks. Both multiple-star cases improved in every pair. Median elapsed
and CPU ms per lookup follow.

| Node | 12 matches | CPU | No matches | CPU |
|---|---:|---:|---:|---:|
| 22 | 5.88 → 4.39 | 5.95 → 4.43 | 4.54 → 3.19 | 4.64 → 3.27 |
| 24 | 5.39 → 4.15 | 5.50 → 4.20 | 4.31 → 3.03 | 4.42 → 3.10 |
| 26 | 5.71 → 4.43 | 5.89 → 4.50 | 4.19 → 2.90 | 4.25 → 2.96 |

With matches on Node 24 this means 186 → 241 lookups/s. Profiling 168
lookups separately at 200 µs intervals gave 739 → 73 matcher samples.
Tracing the multi case with `--no-concurrent-recompilation --trace-opt
--print-opt-code`, resolveUploads reached TurboFan in all six environments.
Node 22 and 24 instruction sizes were unchanged. Node 26 went from
32,136 → 28,792 B on x64 and 28,288 → 25,160 B on ARM64.

Single-star results varied. Node 22 took 4.05 → 4.30 ms in the first
12 pairs and 3.73 → 3.76 ms in another 24. A separate trial to skip
normalization of ASCII completion candidates slowed Japanese completion
on all three versions. Leave completion unchanged.

## Camera encoder latency

The MJPEG parser already concatenates at most once per frame and took
about 19 µs/frame in a synthetic stream. FFmpeg can retain a complete
frame while waiting for more input. See [frame thread initialization](https://github.com/FFmpeg/FFmpeg/blob/n7.1/libavcodec/frame_thread_encoder.c#L122-L160)
and [frame delivery](https://github.com/FFmpeg/FFmpeg/blob/n7.1/libavcodec/frame_thread_encoder.c#L317-L335).
Select one MJPEG encoder thread on the output side of `-i`. Keep camera
input, resolution, quality, rate conversion and audio unchanged.

Run `node scripts/v8/media.mjs 4` with FFmpeg 7.1.6, lavfi and Node 24.
Alternate automatic and single-thread encoding in fresh processes over
24 synthetic 640×480 frames per run. Compare received JPEG sequences
by digest. All pairs matched. Times are ms from process start to frame
receipt and FFmpeg CPU ms for the whole run on 32 logical CPUs.

| Input → output fps | First frame | Frame 12 | CPU | JPEG bytes |
|---|---:|---:|---:|---:|
| 15 → 15 | 131.4 → 68.8 | 864.4 → 799.7 | 98.5 → 50.5 | 494,283 |
| 30 YUYV422 → 15 | 105.1 → 75.3 | 771.5 → 706.4 | 237 → 152.5 | 587,419 |

Pinning FFmpeg to one CPU showed little difference. Removing input
pacing on the 15 fps pattern slowed 200-frame batch encoding from 93 to
158 ms while CPU fell from 547 to 282 ms. Casty uses paced capture.
Physical cameras, macOS and ARM64 FFmpeg remain unmeasured.

## Host and window messages

[Node readline](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/readline/interface.js#L612-L659)
accepts several line endings and collects match positions. A Node 24
profile put 270 of 4,853 samples in the delimiter regexp, 211 in escaping
line separators and 1,148 directly in encode. The private wire format
uses LF exclusively. Let the socket decoder own partial UTF-8 characters,
scan each new chunk once and retain the unfinished line. Keep escaping
U+2028 and U+2029 for older peers, skipping replacement when absent.
Page input and frames use their own direct CDP connection.

Run `node scripts/v8/session.mjs "$root"` in six fresh pairs, alternating
the order of baseline and trial. Pin to one CPU (here `taskset -c 19`).
The harness loops the real WindowConnection writer through Socket.push,
checks the count and final decoded event, and reports total bytes.
For a Japanese title with a 4 KiB URL, 4,250 bytes per event, medians
in µs follow. Split reads divide the message after 1,024 bytes.

| Node | Elapsed | CPU | Split elapsed | Short Japanese elapsed |
|---|---:|---:|---:|---:|
| 22 | 28.09 → 23.82 | 28.10 → 23.83 | 29.00 → 22.06 | 2.47 → 2.04 |
| 24 | 21.77 → 17.24 | 21.78 → 17.24 | 22.16 → 15.52 | 2.71 → 2.39 |
| 26 | 15.70 → 11.62 | 15.71 → 11.47 | 16.94 → 12.04 | 2.53 → 2.23 |

Throughput on 24 rose from 46,000 to 58,000 events/s. In a separate
same-process Unix socket test, write 32 messages at a time and wait
for receipt before the next batch. Over 1,664 measured events after
832 warmups and five pairs, elapsed time on 24 was 29.69 → 20.88 µs.
Results for a 64 KiB ASCII data URL were inconsistent. With
`--no-concurrent-recompilation --trace-opt --print-opt-code --print-opt-code-filter=write`
and the `short` case, TurboFan inlined encode in both versions in all
six environments. On x64 two string searches replaced the common-path
regexp replacement.

## Bookmark page and quick add

[uFuzzy](https://github.com/leeoniya/uFuzzy/blob/a8fb415f555b66a665eaf04bde226689e2dfd2ca/src/uFuzzy.mjs#L373-L410)
separates candidate selection from producing details. Here a duplicate
URL check can return after the first hit. Resolve an edit by its exact
own string key and validate just that entry. Build display rows only
for the page, in one pass. Preserve array positions, legacy key order,
unknown fields and malformed siblings. The revision still comes from
reading and hashing the file on every request.

Run `node scripts/v8/compare-ui.mjs "$base" . 6 '' bookmarks` in the
checkout. This uses temporary homes and compares complete replies
before timing. A separate Node 24 profile put 1,050 of 2,434 samples
in four readFile stacks. The following elapsed µs per operation for
2,000 array entries include filesystem and JSON costs. The duplicate
checks and miss prepare an edit without writing.

| Node | Page | First duplicate | Last duplicate | Missing URL |
|---|---:|---:|---:|---:|
| 22 | 598 → 572 | 587 → 473 | 612 → 501 | 677 → 503 |
| 24 | 585 → 507 | 634 → 492 | 660 → 492 | 584 → 494 |
| 26 | 539 → 463 | 593 → 407 | 628 → 442 | 532 → 428 |

On 24, first-hit CPU went from 658 to 498 µs, about 1,580 → 2,030
checks/s elapsed with a four-byte JSON null reply. First hits improved
in all 18 pairs for each of the small, array and legacy fixtures.
Listing 2,000 legacy keys was mixed (595 → 638 µs on 24). A separate
832-case comparison matched returned values, errors and saved files.

Trace `scripts/v8/bookmarks.mjs "$root" 'array/|small/'` with
`--no-concurrent-recompilation --trace-opt --print-opt-code`.
On both architectures the baseline bookmarkRows reached TurboFan on
22 and Maglev on 24 and 26. The new hasBookmarkUrl and
bookmarkPageEntries reached TurboFan on all six combinations.
Node 24 generated 1,936 and 2,716 instruction bytes respectively on
x64 and 1,792 and 2,492 B on ARM64.

## Mixed ASCII and Unicode edits

After the first pass, a Node 24 profile of `replace/` (three repetitions,
150 µs intervals) had 1,907 of 3,605 samples in three characters stacks
and 186 in characterCount. Like [Bun](https://github.com/oven-sh/bun/blob/dab3439b11934ae6b0d43a7aa57f18eb7a420723/src/jsc/bindings/stringWidth.cpp#L900-L948),
skip known printable ASCII runs. Reuse the width calculation's Unicode
span for grapheme counting and splitting, leaving one ASCII neighbor
on each side for combining marks, keycaps and prepend characters. Build
a single result array. A split-and-concatenate trial needed additional
arrays and slowed all-Japanese replacements on Node 22 in four pairs.

```sh
filter='^replace/|type/|insert/(mixed|combining|jp|tiny)'
node scripts/v8/compare-ui.mjs "$base" . 6 "$filter"
for root in "$base" .; do
  node --trace-opt --print-opt-code --print-opt-code-filter=_measureEdit \
    scripts/v8/ui.mjs "$root" 'insert/mixed|type/jp|replace/url'
done
```

Replace the selection with alternating values to prevent cache hits.
Medians in µs through the address row write, excluding terminal I/O.
The query surrounds a combining sequence and a ZWJ emoji with 1,000
ASCII letters per side. Large uses 8,192 ASCII letters, a Japanese
character and a digit. Every mixed case below improved in all 18 pairs.

| Node | Mixed URL | Query | Large | Japanese only |
|---|---:|---:|---:|---:|
| 22 | 90.08 → 11.94 | 693.69 → 50.54 | 5,254.86 → 189.39 | 80.73 → 73.97 |
| 24 | 31.53 → 12.09 | 289.40 → 62.30 | 1,798.90 → 279.59 | 51.42 → 35.31 |
| 26 | 28.68 → 13.39 | 221.82 → 55.83 | 1,331.25 → 201.64 | 36.48 → 36.89 |

Query CPU on 24 was 297.20 → 65.73 µs and elapsed throughput
3,455 → 16,052 edits/s, 112 B each. Pure ASCII varied slightly
(3.63 → 3.71 µs on 26). On each version a further 14,000 string
comparisons and 3,000 editing sequences agreed. Independent review
checked 7,980 boundary combinations on 24. Both versions of
`_measureEdit` reached TurboFan on all six targets. Node 24 code grew
from 5,464 → 14,528 B on x64 and 5,248 → 12,960 B on ARM64.

## Link hints in Chrome

[Vimium C](https://github.com/gdh1995/vimium-c/blob/719036af2cdc6eddd81465343af6e2690a0272eb/lib/rect.ts#L131-L136)
uses the rectangle list directly. Iterate it by index and keep the first
child fallback for links without a box. Read the viewport once while the
overlay is detached and set the label attribute without creating a dataset
object. Keep the early bounding box check. Removing it increased the
off-screen case from 9.5 to 10.3 ms in a separate trial.

Set `CASTY_TEST_HEADLESS_SHELL` to Chrome Headless Shell (159.0.8154.59
here). Run `node scripts/v8/hints.mjs "$base" . 120`. Alternate revisions
in one tab and compare the initial and partially filtered overlay PNGs
outside the timed region. All seven matched byte for byte.

| Visible links | Below viewport | Median Alt+F to CDP reply (ms) |
|---:|---:|---:|
| 1 | 0 | 1.542 → 1.527 |
| 60 | 0 | 2.685 → 2.588 |
| 300 | 0 | 5.708 → 5.453 |
| 60 | 3,000 | 8.109 → 8.092 |

The 300-link case improved in 74/120 pairs (175 → 183 operations/s)
and in a separate 100-pair median (5.567 → 5.295 ms). Under concurrent
test load it won only 47/100, and the off-screen median went from 12.27
to 12.58 ms. Separate Chrome ThreadTime probes including instrumentation
gave 10.16 → 9.25 ms at 300 and 2.19 → 2.42 ms at 60. No consistent
benefit for small pages. Evaluation parameters grew from 6,114 to 6,214 B
with the same reply. Node 24 drives Chrome here. Rendering to the terminal
is excluded.

## Native caret outside the viewport

[CodeMirror's viewport checks](https://github.com/codemirror/view/blob/6.36.5/src/viewstate.ts#L309-L327)
suggested checking visibility before measuring text. Native input and
textarea coordinates are clamped to the field. If the entire field is
outside the viewport, return the existing hidden point immediately and
continue listening for scroll and resize. Keep measuring contenteditable
selections because a child can be visible outside its parent.

With the same Chrome executable, run
`node scripts/v8/caret.mjs "$base" . 6`. Each pair alternates revisions
and sends 60 synthetic scroll events to a pending watch. Median Chrome
ScriptDuration deltas per event include the test driver in the page and
the final repositioning. They exclude time waiting for timers, terminal
output and input-to-display latency.

| Field | Location | Script time (µs/event) |
|---|---|---:|
| 11-character input | visible | 233 → 214 |
| 11-character input | above | 197 → 55 |
| 65,540-character textarea | above | 710 → 57 |
| 16,384 Japanese characters | below | 1,091 → 76 |

The expression parameters grew from 3,695 to 3,822 B per watch registration.
A scroll with no coordinate change still requires no CDP messages from the
watch. Coordinates matched at fractional edges, with padding and zero-sized
controls, for the visible child of a hidden editable and after scrolling
back. Node 22 and 26 also drove the same Chrome boundary checks. A headless
regression test scrolls the focused input into view.

## PNG edge searches deferred

[WebRTC expands damaged rectangles to a grid](https://webrtc.googlesource.com/src/+/2fb82f7d05c6622ff2816f10d2eb63c7641eab33/modules/desktop_capture/screen_capturer_helper.cc#72).
Casty already does this once per band. In a trial, round the left and
right RGB byte offsets out to multiples of three times the cell width
on each extension in `compare`. Keep byte boundaries when the whole
width is one cell. This avoids rescanning a long edge as it moves a
pixel at a time. Delaying the rounding avoids widening the Up delta
loop and changing where its 512-byte blocks start.

Capture 1280×720 canvas PNGs in Chrome 159 with optimizeForSpeed. Draw
120 numbered labels in the top 180 rows of a white page as the seed.
For each scene vary the horizontal position by 0–7 px. Draw a 3 px
line from (1200,200) to (780+i,620), a filled circle of radius 187 at
(725+i,435), a 312×260 rectangle, a 100×26 button, a short text label
or a full-width fill. Replay each sequence through a fresh worker per
process on a 128×40 grid. Transfer decoded buffers, count the original
base64 bytes for the budget, compare eight replies including misses,
then time 80 replies per scene. Rotate process order over five pairs.
These times include worker communication and exclude terminal I/O.

All 48 replies matched for both inline and local output on Node 22, 24
and 26. For Node 24 inline, the diagonal fell from 2.52 to 1.83 ms
(CPU 2.74 → 2.14 ms), but the button rose from 0.73 to 0.81 ms.
Node 26 local text went from 0.85 to 0.99 ms. A synthetic RGB Up case
shows why keeping exact offsets matters for CPU. On row 128, mark pixels
2 and 689. From there, vary the color of pixels 170, 511 and 512 on
270 successive rows. Starting the blocks at byte zero instead of six
makes the lines touch four blocks instead of two. In a separate Node
24 replay using base64 inputs, elapsed time rose from 2.61 to 4.14 ms
and CPU from 3.33 to 4.74 ms. A four-pixel vertical line at x=640 for
400 rows went from 1.21 to 1.63 ms.

Other trials compared four bytes per step, probed the neighboring
cell, or bisected each equal prefix and suffix down to 64 bytes before
finishing the byte scan. The bisection improved some diagonal runs
but took 2.91 ms on the block boundary case. Keep the exact byte
scan until an approach also helps narrow and scattered changes.

## Truncated Unicode tab labels

[go-runewidth](https://github.com/mattn/go-runewidth/blob/v0.0.16/runewidth.go#L193-L216)
accounts for the suffix width and keeps a running width while finding
the cut. In a Node 24 profile of the three four-tab overflow cases
(three repetitions, 150 µs intervals), two padEndByWidth stacks accounted
for 1,157 and 1,100 of 5,742 samples. Save the width at the cut. The
one-cell ellipsis can use that width when trimming did not change the
prefix and the break is preserved. Keep the existing ASCII shortcut.
An earlier version removing it slowed the 30-tab Japanese case from
61 to 77 µs on Node 24.

[UAX #29, GB5 and GB9b](https://www.unicode.org/reports/tr29/tr29-47.html#GB9b)
explain why the original break matters. In `a\u0600\u2028bc` at two
cells, the U+0600 before a line separator joins its replacement
ellipsis. Remeasure before adding the trailing space. Include unassigned
and formatting characters in the conservative fallback. On each Node
version, 106,496 combinations of mixed text and widths matched the
original, including control characters and isolated surrogates.

Use `05c90e1` for the baseline. In six pairs pinned to CPU 11, measure
the complete tab row excluding terminal I/O. Alternate titles each
time. On four tabs in 80 columns, medians in µs follow.

```sh
filter='^tabs/(news|technologist|spaces|long|emoji|japanese|one-change|common)'
CASTY_BENCH_REPEAT=2 taskset -c 11 node scripts/v8/compare-ui.mjs "$base" . 6 "$filter"
```

| Node | Japanese headline | ZWJ emoji | Trailing space at cut | Exact fit or shorter |
|---|---:|---:|---:|---:|
| 22 | 55.13 → 31.11 | 72.59 → 32.01 | 64.88 → 68.70 | 26.97 → 26.70 |
| 24 | 53.63 → 35.36 | 58.72 → 29.59 | 52.98 → 53.03 | 25.04 → 25.14 |
| 26 | 30.86 → 20.29 | 41.83 → 23.72 | 30.14 → 29.11 | 14.55 → 16.47 |

The headline improved in 16/18 pairs. On 24, CPU was 53.65 → 35.37 µs,
throughput 18,600 → 28,300 rows/s, 423 bytes each. Results for 30 tabs
were mixed. The emoji case on 22 rose from 60.45 to 73.41 µs, while
24 and 26 were faster. Trace `^tabs/(news|technologist|long)` with
`--no-concurrent-recompilation --trace-opt --print-opt-code --print-opt-code-filter=padEndByWidth`.
Both revisions reached TurboFan on all six targets. On 24 the generated
code grew from 5,256 to 5,560 B on x64 and 4,968 to 5,256 B on ARM64.

## Streaming OSC 52 validation

[kitty's OSC reader](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/vt-parser.c#L350-L425)
handles long responses in pieces and checks the end marker while reading.
In a separate Node 24 CPU profile of synthetic replies (120 µs interval),
905 of 3,056 samples were in the control search and 828 in the final
selection and body check. Neither allowed alphabet contains a control
character. Search for the first character outside each alphabet as the
chunks arrive. Keep the body offset across reads, mark invalid frames
and continue draining through the same control boundary. Retain the
existing selection syntax, padding tolerance, payload cap and decoding.

Run `node scripts/v8/compare-ui.mjs "$base" . 5 '^clipboard/'` with
`b522b6a` as the baseline, pinned here to CPUs 10,12,14,16. Feed
4,096-character chunks through the real stdin listener with a simulated
terminal. Verify decoded text and the nine-byte request separately.
Each result includes queue handling, timers, assembly and decoding,
excluding terminal transfer and insertion into the page. Medians in
µs per reply follow. Large contains 1,048,575 decoded ASCII bytes.
Split breaks before the selector's semicolon, invalid adds a final
underscore to the encoded body.

| Node | 24 B | 16 KiB | Large | Split | Invalid |
|---|---:|---:|---:|---:|---:|
| 22 | 1.57 → 1.55 | 58.60 → 33.34 | 5,464 → 3,720 | 4,915 → 3,224 | 4,562 → 1,156 |
| 24 | 2.06 → 1.98 | 61.95 → 38.99 | 5,240 → 3,637 | 4,772 → 3,095 | 5,361 → 1,416 |
| 26 | 2.20 → 2.00 | 56.32 → 32.16 | 3,398 → 2,381 | 3,472 → 2,016 | 3,586 → 1,161 |

Large improved in all 15 pairs. On 24, CPU was 5.27 → 3.66 ms, about
191 → 275 replies/s with 1,398,108 input bytes. A similarly sized
Japanese reply took 4.93 → 3.57 ms. On 26, CPU for 24 B was 4.09 →
4.51 µs. A previous trial kept the full parser for split selectors.
That cost 4.18 → 4.56 ms on 22. A separate 11,696-case comparison per
version covered split points, invalid headers and bodies, ESC and BEL,
following keys, cancellation and the three lengths around the payload
cap. Compare lengths for the three large cases. Smaller cases compare
the received values and key events directly.

Trace `^clipboard/short` with `--no-concurrent-recompilation --trace-opt
--print-opt-code --print-opt-code-filter=readReply`. Both revisions
reached TurboFan on x64 and emulated ARM64 for each version. Node 24
instruction sizes rose from 9,120 to 10,928 B and 8,360 to 9,816 B
respectively.

## Combined verification

With the harness at `949c5f2`, compare all 74 UI workloads to `c6fe333`.
Recreate `$base` as at the top of this page. The harness checks write
boundaries and contents, including the decoded clipboard values, outside
the timing runs.

```sh
node scripts/v8/ui.mjs "$base" '' --verify > "$base/before.json"
node scripts/v8/ui.mjs . '' --verify > "$base/after.json"
cmp "$base/before.json" "$base/after.json"
python3 scripts/e2e/tty-input.py
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell node --test
```

The complete digests matched on Linux x64 on Node 22, 24 and 26.
On emulated ARM64 use the filter
`^tabs/news|^title/(emoji|ascii)|^replace/(url|large)|^clipboard/(16k|short)`.
These seven digests matched both revisions and the corresponding x64
version. On Node 24 the throttled PTY checks passed with and without
tmux wrapping. The median time to handle input during sliced writes was
4.7 and 6.7 ms respectively. The test's single blocking write took
278 and 277 ms. The writer itself was unchanged.

One Node 24 run timed out waiting for the simulated tab activation
failure. In disposable copies of both `c6fe333` and `949c5f2`, introduce
a 250 ms delay before the activate request for the popup in `display`.
Its title can appear before that request, so the test could interrupt
opening the popup instead of switching back. The original fixture failed
on both revisions. Identifying the first tab by ID in the mock made
both pass under the same delay. Commit `65e8c00` only changes the test.
No artificial delay or timeout adjustment was committed.

Two exploratory runs of automatic discovery also collected deliberately
delayed and archived copies of the window tests under the temporary
benchmark directory. Their failures were confined to those extra files.
Remove the temporary copies and use `node --test test/*.test.js` to
select all 30 repository suites explicitly. Keep future copies of
test directories outside the checkout.

After the fixture change, Linux x64 with Chrome 159 passed 448 tests
and skipped five native Kitty and macOS checks on each Node version.
One overlapping Node 26 run missed the green pixel during the continuous
motion test using pixel coordinates. The complete Node 26 suite passed
when run alone. The cause remains unresolved. The [first pass](oss-performance.md#validation)
recorded a similar failure with cell coordinates. The hover assertion
and input timing remain unchanged.

The remaining cases include native PNG inflation and compression,
terminal throughput, Chrome scheduling and device-dependent capture.
The PNG alternatives above traded one kind of update for another.
Further changes need a representative workload and transport measurements,
especially for any proposed rendering threshold change. This pass leaves
the thresholds and dependency versions unchanged.
