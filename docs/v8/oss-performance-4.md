# Frame delivery and input experiments

The [OSS index](../oss-references.md) links the upstream implementations.
These trials start at `d456290` on a Ryzen 9 5950X, Linux x64 under WSL 2,
Node 22.24.0, 24.18.0 and 26.15.1. Other processes were active. Wall
times are noisy. ARM64 checks use QEMU for correctness and generated
code only. No rendering thresholds, dependencies or transports changed.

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

For code inspection only, temporarily export `outputFrame` and alternate
two one-row inline patches above and below a fixed center 12,000 times,
acknowledging every write. With `--no-concurrent-recompilation --trace-opt
--print-opt-code --print-opt-code-filter=outputFrame`, both versions
reached TurboFan on x64 and emulated ARM64 for Node 22, 24 and 26.
Instruction bytes grew on 24 from 11,252 → 12,488 and 11,232 → 12,052
respectively. The 26 baseline also recompiled at Maglev after TurboFan.
