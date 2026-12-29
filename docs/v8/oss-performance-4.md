# Frame delivery and input experiments

The [OSS index](../oss-references.md) links the upstream implementations.
These trials start at `d456290` on a Ryzen 9 5950X, Linux x64 under WSL 2,
Node 22.24.0, 24.18.0 and 26.15.1. Other processes were active. Wall
times are noisy. ARM64 checks use QEMU for correctness and generated
code only. No rendering thresholds, dependencies or transports changed.

| Change | Workload that benefits | What remains expensive |
|---|---|---|
| [Pause hidden bursts](#pausing-an-animation-during-address-editing) · `15648c2` | Address editing over an animation | Chrome still runs the page |
| [Coalesce the queue tail](#removing-the-last-merged-sgr-report) · `15dddb7` | Repeated wheel reports | Dispatch and rendering |
| [Reuse the wire buffer](#reusing-the-packed-inline-frame) · `968a138` | Large inline frames on a TTY | Blocking writes and link capacity |
| [Keep visible crops](#keeping-a-visible-crop-when-its-index-changes) · `6f4068a` | A different band appears or disappears | The Worker still prepares every PNG |
| [Compare once](#comparing-a-png-that-cannot-be-split) · `83f0f5e` | Neither axis can be split | Inflation and full-frame delivery |
| [Find widening edges](#finding-the-edges-of-sloped-changes) · `ace523d` | Small changes to a long edge on successive rows | Inflation and crop compression |

Use the scripts from this checkout against both trees, with the relevant
Node binary first on PATH. Use a fresh directory for the archive.

```sh
base=$(mktemp -d)
git archive d456290 lib bin package.json | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
export CASTY_TEST_HEADLESS_SHELL=/absolute/path/to/chrome-headless-shell
```

## Pausing an animation during address editing

[FreeRDP Shadow](https://github.com/FreeRDP/FreeRDP/blob/f7bb5b712d625c4213db35ec2b3d2688cf971ff7/server/shadow/shadow_client.c#L3251-L3274)
limits outstanding frames. [Chrome 159](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2019-L2040)
already skips encoding when its window is full. Starting a stream
[changes the session ID and resets the count](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1663-L1669).
A Node 24 CPU profile of two 3.5 s pauses on a lighter canvas showed
mainly idle time (7,251 samples), GC (26) and Buffer string conversion
(22 at the busiest site). Chrome kept sending bursts of invisible images.

Keep the 250 ms check. A lone frame still drains, but a hidden animation
stops getting fresh credit. Input or a redraw after editing releases the
held replies immediately. The timer covers a change in visibility without
either event. A resize that needs a repaint still reports the page as
visible. Skip the forced screenshot at the end of motion while hidden.

```sh
# Run each case against base, candidate, candidate, base.
node scripts/v8/paused.mjs "$root" motion 3100 2
node scripts/v8/paused.mjs "$root" detect 1100 2
node scripts/v8/paused.mjs "$root" input 810 3
node scripts/v8/paused.mjs "$root" visible 900 2
```

Chrome Headless Shell 159.0.8154.59, Node 24, CPUs 17,19,21,23. Medians
of four intervals per revision, six for input. Count screencast events
and Base64 bytes, including frames still in flight. CPU is in ms over
the interval, from process.cpuUsage and Chrome SystemInfo.getProcessInfo.
Resume measures the first onFrame callback after redraw or motion plus
a page change. Check the settled PNG against a separate screenshot.
No terminal, SSH or physical display time is included.

| Case | Frames | MB | Node CPU | Chrome CPU | Resume ms |
|---|---:|---:|---:|---:|---:|
| Motion to detection | 38 → 6 | 21.00 → 2.87 | 163 → 25 | 3,590 → 2,505 | 43.8 → 43.5 |
| Detection only | 15 → 3 | 0.040 → 0.008 | 18 → 9 | 880 → 875 | 50.9 → 54.2 |
| Input during motion | 9 → 3 | 8.58 → 2.86 | 56 → 23 | 1,275 → 1,140 | 43.7 → 52.7 |
| Visible control | 48 → 52.5 | 45.74 → 50.02 | 224 → 216 | 2,420 → 2,075 | 64.1 → 59.0 |

The input delay increase did not repeat in eight more intervals on each
side (42.7 → 40.6 ms). On 22 and 26 the six-interval input results were
40.2 → 40.7 and 35.5 → 40.2 ms. All three versions gave 9 → 3 median
frames in that case. All 76 final PNG comparisons passed. Adopt for less
hidden work. No consistent latency benefit or visible throughput gain
was established. Returning just one acknowledgement per timer tick
still allowed about 15 frames over a 3.2 s pause on the lighter page.

## Stream switching trials

[Moonlight Web](https://github.com/linckosz/moonlight-web/blob/bc508449abdbcc1ae1a7d3fbf3339443d7328939/backend/native-host/src/core/InputAdmit.h#L280-L321)
can advance the images immediately following a press. In casty, test
whether changing CDP command order can reduce the delay until the first
image that actually contains a click. On Node 24 and Chrome 159, alternate
red and blue on click at (200,200) in a 1280×720 viewport. Call noteMotion
and dispatch press and release in order without waiting for the switch.
Check each PNG against the two reference captures. Redraw to return to
detection, wait 115 + (31 × iteration mod 25) ms and repeat. Skip four
warmups per process. No terminal output.

- Submitting the start immediately after the stop without waiting for its
  reply reduced median switch time from 3.1 to 2.2 ms. The correct image
  arrived in 41.2 → 56.7 ms (48 clicks per variant). A version waiting
  for the switch before the press also got worse.
- Yielding one setImmediate before stopping detection allowed pointer
  dispatch to get ahead. Under load, median time to the correct image
  fell 57.9 → 41.0 ms over 64 clicks per variant, but another 96 clicks
  gave 37.5 → 39.3 ms and p95 rose 72.0 → 80.7 ms.

Keep the existing ordering in both cases.

## Removing the last merged SGR report

[Sunshine](https://github.com/SunshineStream/Sunshine/blob/2db60ea3f8a623baefd736030465a5f445242db3/src/input.cpp#L1930-L1944)
overwrites an older absolute position after checking that the coordinate
space still matches. In casty the latest report may replace an earlier
report across an intervening motion or key release. Keep the existing
checks and ordering. Only when the removed item is last, pop it instead
of creating the discarded one-item splice result.

At d456290, a Node 24 CPU profile of 62,000 reads at a 60 µs interval
charged 288 of 4,725 hover samples and 282 of 6,726 wheel samples to
the final splice line in queueInput. This includes the native call.
On a Ryzen 5950X, Linux x64 under WSL2, time six alternating pairs
of fresh processes per Node. Use the input-queue harness with Mac
Option bindings enabled. Input and immediate CDP completion are both
simulated. No terminal bytes were written. A wheel run took 1,632,000
input bytes and sent 533 wheel events totaling 159,900 px. Hover event
counts vary with the motion timer.

| Node | Hover wall ns/report | Wheel wall ns/report | Wheel CPU ns/report |
|---|---:|---:|---:|
| 22.24.0 | 571 → 460 | 717 → 606 | 727 → 614 |
| 24.18.0 | 607 → 614 | 1,079 → 843 | 1,091 → 853 |
| 26.15.1 | 792 → 647 | 1,045 → 913 | 1,069 → 923 |

Wheel throughput increased from 0.93 to 1.19 million reports/s on
Node 24 and wall time fell in 16 of 18 wheel pairs. Alternating direction
each report also improved in 16 of 18 pairs. Moving the wheel among five
cells, single hover reports and Kitty key pairs had no consistent gain.
The machine was under load. In particular, Node 24 Kitty CPU increased
17.5 → 18.9 µs per pair in this run but fell 13.4 → 12.6 µs in the
earlier three-pair screen. The keyboard path never pops a merged report.

A separate replay appended one Kitty letter press and release to each
16-report burst, advanced a simulated arrival clock by 20 ms per read
and waited one event loop turn before the next. Warm up 3,000 reads and
time 9,000, five alternating process pairs. Node 24 p95 time from read
to the mock rawKeyDown call fell 41.6 → 37.5 µs after hover but rose
37.5 → 43.1 µs after wheel. The latter reversed to 47.6 → 44.1 µs in
20 alternating 550-read blocks in one process. Results vary under load.
Do not infer any improvement in physical input latency. Even 200 ns
saved on every report at 300 reports/s would save 0.006% of one core.

For each version, queueInput reached TurboFan with decodeInput inlined
on x64 and emulated ARM64. The hover-only optimized body no longer
referenced splice. On Node 24 its size fell 12,176 → 12,144 bytes on
x64 and 10,720 → 10,648 on ARM64. No emulation timings were used.

```sh
# Run the following for each root, alternating order each round.
node scripts/v8/input-queue.mjs "$root" hover 10500 mac
node scripts/v8/input-queue.mjs "$root" wheel 8500 mac
node scripts/v8/input-queue.mjs "$root" single 9000 mac
node scripts/v8/input-queue.mjs "$root" kitty 3500 mac
node --cpu-prof --cpu-prof-interval=60 scripts/v8/input-queue.mjs "$base" hover 62000 mac
node --cpu-prof --cpu-prof-interval=60 scripts/v8/input-queue.mjs "$base" wheel 62000 mac
node --trace-opt --trace-turbo-inlining --no-concurrent-recompilation \
  --print-opt-code --print-opt-code-filter=queueInput \
  scripts/v8/input-queue.mjs "$root" hover 4200 mac
node --test --test-concurrency=1 test/input.test.js test/input-transitions.test.js
```

An extra differential replay on each Node compared all ordered mock CDP
calls for 400 reads of each of eight workloads in Kitty cell and Ghostty
pixel modes. All 48 traces matched byte for byte (9,702,096 bytes).
A 240-read mixed Ghostty replay matched on emulated ARM64 as well.

## Reusing the packed inline frame

[desktui's encoder](https://github.com/mishushakov/desktui/blob/4c68a7306f0dc7e1e75167fb8909166915013c4c/src/term/kitty.rs#L106-L152)
keeps capacity across tiles. At `d456290` Chrome has already supplied
Base64. A Node 24 profile of 2,400 varying inline frames around 1.25 MB,
using the sliced writer on /dev/null, put 8,513 of 12,159 samples under
latin1Write, 571 in GC and 233 in createUnsafeBuffer. A PTY also spends
time blocked in writeSync. Reuse the output allocation only when the
sliced writer owns it until completion. Ordinary stdout.write can retain
its argument. A resize finishes a suspended write before any reuse.
File and shm use the same scratch space for their existing decode path.
Idle expiry and cleanup release it. Changing delimiter copies to
TypedArray.set had no conclusive benefit.

On Chrome 159 with GPU disabled, draw 96 navy 16px sans-serif labels on
a white 1280×720 canvas, 12 columns at 105 px intervals. At (50,216)
draw opaque noise 420 pixels tall, width 660 + 5i, for i = 0…7. Start
the LCG in [paused.mjs](../../scripts/v8/paused.mjs) at 33 + i, using
bits 31–8 for RGB. Capture each with optimizeForSpeed. Cycle the eight
1,188,392–1,246,664-character strings as independent Latin-1 strings
through sendFrame, 128×32 cells, inline, CASTY_PARTIAL=0, TERM_PROGRAM=kitty,
no tmux. Call finishTransportProbe first. Drain a raw PTY on CPU 22, send
on CPU 20, and call frameAcknowledged after each frame finishes writing.
Measure from sendFrame entry to the first writeSync and to completion.
Three alternating process pairs per version. Medians across runs of 56
timed frames after 14 warmups. Each replay wrote the same 85,408,733 bytes
including warmup. The terminal emulator and network are excluded.

| Node | First write p50 / p95 ms | CPU ms/frame | Sender wall ms/frame | Wall p95 ms | Frames/s | Minor faults in 56 frames |
|---|---|---|---|---|---|---|
|22|1.48 / 3.15 → 0.91 / 2.18|10.67 → 10.75|22.38 → 22.28|32.39 → 29.16|44.7 → 44.9|17,610 → 1,160|
|24|1.55 / 4.60 → 0.90 / 2.05|11.61 → 9.37|24.41 → 20.33|33.16 → 28.02|41.0 → 49.2|13,112 → 1,216|
|26|1.29 / 2.78 → 0.91 / 1.86|10.10 → 9.12|21.93 → 21.04|35.22 → 28.92|45.6 → 47.5|12,031 → 1,265|

With the same input, forcing the TTY path to /dev/null for 320 frames
after 80 warmups reduced sender CPU per frame from 1.77 → 0.42 ms on
22, 1.22 → 0.41 on 24 and 1.42 → 0.32 on 26. Much of that benefit
disappears in real I/O. No consistent change on 1 or 32 KiB frames. A
128 KiB non-TTY counting sink on 26 showed +12% CPU in one run and −2%
for variable lengths on repeat, +11% at constant length. A further run
gave +1% and −12% respectively. This path still allocates per write.
Keep the change for fewer page faults and earlier
writes. These data establish no increase in terminal display rate.

Trace 2,304 × 65,536-character sliced frames with mocked writeSync and
`--trace-opt --no-concurrent-recompilation --print-opt-code
--print-opt-code-filter=packCommands`. On 26 use `--print-maglev-code
--maglev-print-filter=packCommands`. x64 and QEMU ARM64 both reached
TurboFan for packCommands on 22/24 and Maglev on 26. Instruction bytes
grew 3,728/3,336 → 4,168/3,664 on 24 and 5,068/5,056 → 5,840/5,852 on
26. outputFrame reached TurboFan on 22 and Maglev on 24/26.

A separate replay matched 31,933,956 bytes direct and 31,951,811 with
tmux framing on all three x64 versions, including short writes, reset,
resize, queued output, changing sizes and DCS splits. All 24,200 crop
pixels matched on a mixed-size update. Emulated ARM64 matched 4,104,467
bytes across transitions per version. Run `python3 scripts/e2e/tty-input.py`
for input, quit, resize and superseded output on a throttled PTY.

## Keeping a visible crop when its index changes

[Selkies](https://github.com/selkies-project/selkies/blob/2497a1a19f942e3e357390ddc7ace81c5c19d17d/web/selkies-web-core/lib/still-overlay.ts#L107-L163)
compares dimensions and every PNG byte before sharing a decode. Here the
terminal already has a placement. Match its cell origin, extent and exact
bytes before assigning any free slots. The Worker returns at most three
disjoint rectangles. Simply swapping the incoming crops into the old
order loses the last slot when the first of three crops disappears.
Single-crop replay still uses the first pair of IDs.

Use the Kitty test for unchanged overlays for the state transitions.
To reproduce the stress case from `968a138`, use its `noisePng` helper
with seed 43, 400 × 200 pixels and 40 × 10 cells. For each of eight frames
XOR the first 660 color bytes on rows 80–99 with 5. Fill the first 30
bytes on rows 0–19 (even) or 160–179 (odd) with the frame index, starting
at zero. Advance the mocked clock by 105 ms before sending, then by 20 ms
before acknowledging each write. Use the real Worker, capture stdout and
count bytes and transmit commands. Warm up 12 frames. Time 192 frames in
fresh processes, four alternating pairs pinned to CPUs 28 and 30. A
separate Node 24 main process profile over 600 frames was mostly idle
(344 samples, 33 in base64Write). The target is traffic.

| Inline | Commands | Wire bytes | Process CPU ms | Wall ms | Updates/s |
|---|---|---|---|---|---|
| 22 | 384 → 192 | 3,457,344 → 34,560 | 157 → 157 | 147 → 149 | 1304 → 1287 |
| 24 | 384 → 192 | 3,457,344 → 34,560 | 139 → 122 | 124 → 113 | 1546 → 1707 |
| 26 | 384 → 192 | 3,457,344 → 34,560 | 153 → 141 | 143 → 135 | 1346 → 1428 |

The large stationary crop deliberately dominates this example. With
the small crop always at the top, or with the center also changing
(XOR with index + 1), wire bytes and image counts matched on all
transports. With moving indices the file and shm commands alone went
from 44,640 → 22,560 and 47,712 → 24,096 bytes. Both wrote 192 fewer
PNGs. File mode CPU on 24 rose from 135 to 188 ms in this run. Retesting
12 pairs of 384 frames on CPUs 6 and 8 gave 341 → 314 ms. No stable CPU
or display latency claim. The mocked clock does not simulate link delay.

Separately replay 69 changes per transport on Node 24, varying the three
bands between absent and two colors. Read the published PNGs, apply each
transmit and deletion by ID to the initial image and check all 5,520,000
pixels per transport. All matched. Tests also cover deletion-only writes,
a hole in the middle, replay and the transition back to one shm placement.

Replay those 192 timed updates after the base and 12 warmups in Kitty
0.41.1 with `kitty +runpy`. Feed each whole captured byte string to
`Screen(None, 12, 40, 100, 10, 20)` using the native Kitty test's parser,
then call `update_layers` and require one base plus two overlay layers.
With five ABBA rounds on CPU 18, the median CPU total for parsing and
updating layers went from 13.77 to 4.92 ms. The median per-update wall
time went from 53 to 17 µs and p95 from 156 to 59 µs. The stationary
index control used 4.08 → 4.38 ms CPU. Changing both crops used
12.94 → 12.13 ms. These figures exclude terminal I/O, rendering and
presentation to a display.

For code inspection only, temporarily export `outputFrame` and alternate
two one-row inline patches above and below a fixed center 12,000 times,
acknowledging every write. With `--no-concurrent-recompilation --trace-opt
--print-opt-code --print-opt-code-filter=outputFrame`, both versions
reached TurboFan on x64 and emulated ARM64 for Node 22, 24 and 26.
Instruction bytes grew on 24 from 11,252 → 12,488 and 11,232 → 12,052
respectively. The 26 baseline also recompiled at Maglev after TurboFan.

## Comparing a PNG that cannot be split

[WebRTC's Windows capture loop](https://github.com/webrtc-mirror/webrtc/blob/3710345e71ad3a7c1f4ed4efef152fd4fc24869a/modules/desktop_capture/win/wgc_capture_session.cc#L681-L708)
can stop at the first mismatch when its only choice is between no damage and
a complete screen. In casty an axis that does not divide into cells already
expands to its full length. When **both** axes are indivisible, any changed
pixel would force a full replacement. After the existing broad-change
test, compare the complete inflated buffers once. Equal geometry and
uniform matching filters make byte equality exact. Equality must still
produce an empty patch set, which can clear overlays. A single divisible
axis can still support strips.

Start with `d456290`, Chrome Headless Shell 159.0.8154.59, 122 × 36 page
cells of 14 × 27 px, DPR 1.75 and a 976 × 555 CSS canvas. Use
`setViewport` with `renderScale: 0.75` and record uncapped PNGs from
`Page.startScreencast`. They were 1281 × 728, leaving 61 and 8 pixels
after division. Draw 120 numbered labels at the top on white. Restore
the seed before each of eight variants. Vary the color and add 0–7 to
the final x of a 3 px stroke from (60,200) to (480,620) or (1200,200)
to (780,620), the center x of a filled circle at (725,435), radius 187,
or change a short label at (211,152). The canvas clips the shapes.

Replay the same frames into separate Node processes on x64 CPU 18. Each
uses the real Worker, transfers the reusable decoded buffer, and charges
the original Base64 length. Warm 16 frames per scene and alternate AB/BA
for ten pairs of 16 inline replies. Median batch wall time in ms per frame
follows. Process CPU includes the sender and Worker. The last column gives
median paired CPU changes on Node 22 / 24 / 26.

| Input | 22.24.0 | 24.18.0 | 26.15.1 | CPU change |
|---|---:|---:|---:|---:|
| Rightward stroke | 3.20 → 1.50 | 2.67 → 1.37 | 1.91 → 1.17 | −53 / −48 / −39% |
| Leftward stroke | 2.31 → 1.41 | 2.07 → 1.33 | 1.49 → 1.22 | −36 / −34 / −20% |
| Circle | 2.08 → 1.37 | 1.91 → 1.39 | 1.49 → 1.25 | −31 / −27 / −21% |
| Label | 1.29 → 1.18 | 1.44 → 1.20 | 1.16 → 1.11 | −11 / −13 / −6% |

CPU fell in 113 of the 120 pairs. All four cases still returned full
replacements, with identical output lengths. This forces every comparison.
Normal backoff limits the opportunities. These times exclude Chrome,
terminal I/O and display. In 624 inline and local checks on Node 24,
including 1708 × 971 and 1707 × 972 screenshots divisible on only one
axis, the decisions, coordinates, crop bytes and returned input matched.
The native button control cost 12% more CPU on Node 24 in the first ten
pairs. In 24 more pairs of 12 frames, the button, label and identical
frame cost 1.2%, 0.2% and 1.5% more. Repeating the baseline against
itself gave +1.9%, −3.5% and +0.2%.

In separate 100 µs Node 24 Worker profiles of seven reduced scenes, 877
of 8,844 samples landed in `compare` and 997 in its `compareOffset` calls.
The candidate had 195 of 6,297 in the complete buffer comparison.
Inflation still took 4,519 samples. For generated code, replay eight frames
each of two diagonals, the zoomed circle and two native diagonals with
`--no-concurrent-recompilation --trace-opt --print-opt-code --print-opt-code-filter=compare`.
Select the function starting with `(base, frame, cols, rows` to distinguish
Buffer's method. TurboFan compiled both versions on x64 and emulated
ARM64 on all three Node versions. The last Node 24 listings went from
18,104 to 15,868 instruction bytes on x64 and 16,072 to 14,616 on ARM64.
The profiles and code size do not explain the timing by themselves.

### PNG trials kept out

* [ws](https://github.com/websockets/ws/blob/5fe9ed08b41905c38f1e91cad61e26db927bf3df/lib/permessage-deflate.js#L438-L490)
  resets a live raw compressor between independent messages. Test a zlib
  wrapper for PNG with `createDeflate({ level: 1, flush: Z_FINISH })`,
  collect chunks, then reset after each write callback. Alternate that
  serialized stream with `deflateSync` using the same 64 raw crops across
  six Chrome scenes, three warmups and nine timed batches per group.
  All compressed bytes matched. Stream wall time was higher in 17 of 18
  scene/version combinations. Three cursor-sized changes took 19.6 → 31.6
  µs per crop on Node 24, including asynchronous completion.
* [zlib-ng's quick path](https://github.com/zlib-ng/zlib-ng/blob/68c83bf42055a4313c16ae1073dd50cd72bbfb69/deflate_quick.c#L88-L111)
  combines a short search with fixed coding. Node's fixed strategy alone
  is different. Rotate Node 24 level-1 settings over 224 crops from 20
  scenes, two warmups and seven timed batches. Sums of group medians
  were 96.90 ms by default and 96.00 ms fixed, with IDAT bytes rising
  from 4,912,693 to 5,317,394. RLE took 76.86 ms but used 7,808,894 bytes.
  Smaller output chunks for tiny inputs, direct reads of full-width
  strips with first-row restoration, and aliasing the inflate buffer as
  [a plain Uint8Array](https://github.com/portablejs/portable/blob/d6b1c58bf70903943f635e89c86706629424ed64/packages/png/src/decode.ts#L347-L354)
  had no consistent benefit in the Worker.

## Finding the edges of sloped changes

[TurboVNC](https://github.com/TurboVNC/turbovnc/blob/e6a31885cc4637e036bdc1a8c2a0db6c9019aaa0/unix/Xvnc/programs/Xserver/hw/vnc/rfbserver.c#L2415-L2458)
compares rectangular blocks a row at a time. At `83f0f5e` casty skips
unchanged rows. When a band widens, it scans from the outside in JS.
For sloped lines this can repeatedly scan thousands of matching bytes
to find a shift of a few pixels. On a Node 24 Worker profile of 60 frames
per scene, 1,081 of 17,217 samples landed on those two byte loops.
The scenes were the native diagonals, circle at both zooms, native label
and vertical line, with a 100 µs sampling interval.

Try one Buffer comparison of the prefix or suffix outside the 64 bytes
nearest the previous edge. Only skip proven equal bytes. If the expansion
extends farther, retain the original scan. This left 25 samples on the
two loops in a separate 21,431-sample profile, with more time in native
comparisons. A binary subdivision added too many Buffer calls. Using
the cell width as the search distance lost the shortcut on fractional
widths. The 64 bytes only control how the search runs. They have no
effect on which images or pixels are sent.

Reuse the canvas and Worker setup from the preceding PNG trial. For
100% and 120% page zoom, keep render scale 1 and use
`Page.captureScreenshot({format: 'png', optimizeForSpeed: true})`.
They produced 1708 × 971 and 1707 × 972 respectively. In both cases
the rightward stroke starts at (60,200). Run each Node version separately
on CPU 30, warm 16 frames, then alternate 18 pairs of 12 inline frames.
Host load varied substantially. Use medians within a pair of builds.

| Node | Zoom | CPU ms/frame | Paired CPU change | Wall ms/frame | Comparisons/s |
|---|---|---|---|---|---|
| 22 | 100% | 10.32 → 7.43 | −23% | 10.32 → 7.43 | 97 → 135 |
| 24 | 100% | 16.77 → 13.22 | −20% | 16.78 → 13.24 | 60 → 76 |
| 26 | 100% | 10.42 → 8.59 | −17% | 10.42 → 8.60 | 96 → 116 |
| 22 | 120% | 5.29 → 3.77 | −30% | 5.30 → 3.77 | 189 → 265 |
| 24 | 120% | 7.93 → 5.87 | −25% | 7.94 → 5.89 | 126 → 170 |
| 26 | 120% | 6.31 → 4.93 | −22% | 6.32 → 4.93 | 158 → 203 |

The 12 native patches still used 2,452,500 Base64 characters. At 120% all
12 comparisons fell back to full images, totaling 6,744,880 characters.
An independent repeat on CPU 18 with the final source on Node 24 gave
−7.5% and −25.7% CPU. This is a narrow win for expanding edges.
Circle, button, label and stripe controls did not consistently improve.
The first 14 pairs showed 30% and 22% more CPU for whole-screen changes
on 22 and 24, then +3.5% and −19% on repeat. On 26 the small button
went from −2.7% to +7.3%. No end-to-end latency conclusion.

Check crop bounds and pixels for expansions of 63, 64 and 65 bytes with
`node --test --test-name-pattern='expanding PNG' test/kitty.test.js`.
A separate Node 24 differential replay compared 39 scenes × 8 frames
× inline and local × 36 rows and one row. All 1,248 replies matched,
including the returned image bytes and 368 crops. Using the preceding
code inspection flags with eight frames each of the native diagonals,
zoomed and native circles and native vertical line, both `compare`
versions reached TurboFan on x64 and QEMU ARM64 on 22, 24 and 26.
The last 24 listings grew from 15,564 to 18,088 instruction bytes
on x64 and from 14,340 to 16,720 on ARM64.

## Sending decoded PNGs as local Worker seeds

At `968a138`, 88 forced reseeds on Node 24 gave 51 of 2,973 Worker
samples in base64Write and 1,884 in processChunkSync.
[V8](https://github.com/nodejs/node/blob/v24.18.0/deps/v8/src/objects/value-serializer.cc#L1028-L1061)
clones the whole backing buffer. A 93,067 byte seed after a large
frame copied 1,002,706 bytes, raising CPU 19%, 42% and 26% on Node
22, 24 and 26 in four runs of 44 comparisons.

Try [transferring ownership](https://github.com/piscinajs/piscina/blob/251859216fa582ae04333ba06033f93f0055ccf9/src/worker.ts#L183-L196)
in both directions. Alternate a scrolled 1280 × 720 Chrome 159 PNG with
660–675 × 420 seeded noise and one 3 × 15 caret edit, 128 × 40 cells,
simulated 110 ms arrivals and 8 ms DA1. Include reading the output.
Median paired CPU fell 8/16/8% for file (5 pairs × 56 cycles) and
19/7/17% for shm (4 × 40), with equal PNG bytes. Smaller noise
(160–175 × 76) gave −8/+3/+20% on file. Three caret on/off cycles
per scroll gave +1/+9% on 24/26 (3 × 17). Even a control without
reseeding varied by 12–14%.

Every seed matched through resets, supersession, failed writes and
transfer exceptions. This required invalidating borrowed views before
overwrites and on base changes, and handling newer allocations on late
replies. The benefit was too narrow to justify these ownership rules.
Keep the current string seeds.

## Combined checks

At `ace523d`, on Linux x64 with Chrome Headless Shell 159.0.8154.59
and Kitty 0.41.1, run each Node version above with the same binary
first on PATH and set `CASTY_TEST_HEADLESS_SHELL` and `CASTY_TEST_KITTY`
to the two executable paths.

```sh
node --test --test-reporter=spec --test-concurrency=5
python3 scripts/e2e/tty-input.py
node scripts/v8/paused.mjs . motion 3100 2
node scripts/v8/paused.mjs . input 810 2
node scripts/v8/paused.mjs . detect 1100 2
```

Each version passed 464 of 467 tests, including both native Kitty checks.
The macOS shared memory test and two microphone tests were skipped.
All 18 additional Chrome resume checks matched the final screenshot.
On a throttled PTY with and without tmux framing, median input handling
was 4.4–4.5 ms and the largest sample was 6.8 ms on the sliced path.
The 512 KiB blocking-write control took 269–276 ms. This compares
the pre-existing sliced path with blocking output. It does not measure
the benefit of scratch reuse. No hardware ARM64, macOS, remote SSH link
or physical display timing was available for these trials.
