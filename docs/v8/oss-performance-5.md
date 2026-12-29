# Capture deadlines and interactive streaming

Use the [reference index](../oss-references.md) for the upstream sources.
These experiments start at `fe1be0a`, Linux x64 on a Ryzen 5950X under
WSL 2, Chrome Headless Shell 159.0.8154.59 and Node 22.24.0, 24.18.0
and 26.15.1. There was concurrent load. Run each revision in a fresh
process, with the selected Node binary first on PATH. For example, use
the current harness with two archives, substituting the revision.

```sh
root=$(mktemp -d)
git archive fe1be0a lib bin package.json | tar xf - -C "$root"
ln -s "$PWD/node_modules" "$root/node_modules"
export CASTY_TEST_HEADLESS_SHELL=/absolute/path/to/chrome-headless-shell
taskset -c 0,2,4,6,8 node scripts/v8/capture-schedule.mjs "$root" refresh png 7
```

## Replacing a pending capture

[Chrome Remote Desktop](https://github.com/chromium/chromium/blob/f0e2723804f3f7fdfb0aeb45a34dac06a76d84a8/remoting/protocol/webrtc_frame_scheduler_constant_rate.cc#L103-L168)
uses the last capture start and avoids scheduling another while one
is pending. casty already measures from the previous start for regular
idle captures. On a 1280 × 720 animated canvas with playback detection
disabled for measurement, the median start interval was 66.9 ms and
p95 was 76.7 ms. When Chrome was busy, the next screenshot could start
immediately upon completion. Advancing a timer cannot recover that time.
Keep the existing 50 ms minimum.

A different issue was reproducible. A preview requested a future
capture. An immediate refresh then took a new screenshot, but the
original timer still forced another. In one trace the preview arrived
at 353.5 ms, the immediate capture ran from 366.8 to 406.0 ms and the
duplicate ran from 456.0 to 489.8 ms. This also happens if the timer
fires during the immediate capture. Cancel the old reservation at
capture start. Keep any later preview and restore the request if the
replacement fails on the same stream.

A Node 24 CPU profile (100 µs, ten iterations) had 15,641 idle samples
out of 16,784. GC, string conversion and WebSocket consumption accounted
for 126, 105 and 37 at their busiest sites. The useful work to remove
was Chrome encoding and the resulting CDP traffic. The scheduling code
runs once per screenshot outside the pixel loops.

The harness paints a new color under a fixed textured band after a
capture. In `refresh` mode, force another 24 ms after the paint request.
Medians of two runs per tree in ABBA order follow. CPU and wall times
are ms for the whole run. MB counts screenshot Base64 only. No
terminal output is involved. All runs delivered the same eight distinct
states, including the initial image. The last PNG matched a separate
capture after the stream stopped.

| Node | Captures | MB | Node CPU | Chrome CPU | Wall |
|---|---|---|---|---|---|
| 22 | 23 → 17.5 | 21.91 → 16.67 | 294 → 268 | 2020 → 1675 | 2987 → 2978 |
| 24 | 23 → 17 | 21.91 → 16.20 | 290 → 216 | 1745 → 1470 | 2758 → 2923 |
| 26 | 23 → 16.5 | 21.91 → 15.72 | 335 → 224 | 1950 → 1410 | 2955 → 2833 |

If the new preview arrives after the forced capture starts, the extra
request is necessary. An earlier replay with a lighter load gave 23 → 16
on all three versions. In the Node 24 `normal png 7` control without
the second forced capture both trees gave 16 captures and 15,245,204
bytes. In a 640 × 360 automatic motion control the median frame count
was 44.5 → 44. These tests support removing redundant work. They do
not show a general improvement in latency or throughput.

## Pending timers when a page becomes hidden

At `5465707` the visible stream already held ACKs during address editing.
The delayed capture, verification and PNG refinement timers could still
start work that the window would discard. Recheck visibility at the time
of execution. A necessary resize repaint still counts as visible. Leave
in-flight replies alone. On cancel or after saving a screenshot, the
existing explicit redraw requests a fresh image.

Repeat the harness above on Node 24 with the following arguments, in
ABBA order for each case. Four times per run, hide the page 24 ms after
the paint request (`late` uses 65 ms). Hold for 220 ms in PNG mode or
660 ms for JPEG plus PNG refinement. Medians include setup of the
stream, waits and the final refinement.

| Arguments | Hidden captures | Screenshot MB | Node CPU ms | Chrome CPU ms | Wall ms |
|---|---|---|---|---|---|
| `pause png 4` | 4 → 0 | 13.34 → 10.48 | 162 → 184 | 1075 → 1060 | 2445 → 2579 |
| `pause jpeg 4` | 6 → 0 | 8.90 → 4.32 | 164 → 119 | 1505 → 1080 | 4918 → 5038 |
| `late jpeg 4` | 4 → 0 | 9.06 → 5.24 | 167 → 121 | 1350 → 1180 | 5081 → 5168 |
| `normal jpeg 4` | 0 → 0 | 4.02 → 4.02 | 80 → 81 | 790 → 795 | 2219 → 2190 |

All 16 final PNGs matched independent screenshots. Earlier PNG trials
also eliminated hidden captures on Node 22 and 26. Adopt for avoiding
unused screenshots and bytes. The short PNG run did not consistently
reduce Node CPU. Pausing after capture starts cannot eliminate that
capture. Verify the deadline, retry and visibility cases with
`node --test test/capture.test.js`. All 36 tests passed on all three
x64 Node versions. The three focused tests also passed under QEMU ARM64.

## Repeated wheel coordinates

[Moonlight updates a queued position](https://github.com/moonlight-stream/moonlight-common-c/blob/44e770af3c04c440bca21856785bde3e936bf163/src/InputStream.c#L683-L715)
and [ends the batch before a button event](https://github.com/moonlight-stream/moonlight-common-c/blob/44e770af3c04c440bca21856785bde3e936bf163/src/InputStream.c#L799-L807).
Casty already observes the button boundary. At `fe1be0a` on Node 24,
1,696 of 10,237 profile samples landed on three lines comparing wheel
modifiers and positions. Compare the raw SGR fields first and only
convert differing coordinates to cell numbers. This keeps leading zeros
and different pixels in the same cell equivalent. Test the previous key
type before doing numeric conversion for the key release exception.

Six process pairs per Node version, alternating order on CPUs 20, 22
and 24 respectively. Each fixed-position run fed 136,000 reports
(1,632,000 bytes) in bursts to the simulated input queue. The existing
bounds reduced that to 533 CDP events, 159,900 px, no terminal output.
Use Mac Option bindings. Medians in ns per input report.

| Node | Fixed wall | Fixed CPU | Alternating direction CPU | Five columns CPU |
|---|---:|---:|---:|---:|
| 22 | 537 → 493 | 543 → 500 | 574 → 538 | 682 → 651 |
| 24 | 657 → 538 | 663 → 545 | 665 → 584 | 801 → 642 |
| 26 | 706 → 554 | 713 → 560 | 755 → 621 | 877 → 730 |

Wall time fell in 18/18 pairs each for fixed and reversing wheels and
16/18 for moving columns. Node 24 fixed throughput rose from 1.52 to
1.86 million reports/s. At 300 reports/s the largest median saving
would amount to less than 0.005% of a core. Hover and Kitty keyboard
controls varied in both directions. In Ghostty pixel mode, moving both
coordinates inside one cell on Node 24 cost 1,002 → 1,025 ns CPU,
and crossing cells on Node 22 cost 954 → 1,014 ns. Both won 3/6 pairs.

For a Chrome control on Node 24, use an 800 × 600 page at DPR 1 with
noise in the lower third and a rectangle that turns green on click.
Feed 16 downward ticks at (10,5), moves to (44,5) and (10,5), then
press and release there, all in one read. Run ABBA in blocks of six.
All 24 runs delivered a 300 px wheel event, the final move, down, up
and click in order. All final PNGs matched independent screenshots.
Time to green at `onFrame` was 48.8 → 50.1 ms. Adopt for the CPU
saving in repeated reports. No display latency gain was established.

TurboFan inlined both calls to `sameMouseCell` into `queueInput` on all
three Node versions on x64 and QEMU ARM64. The last Node 24 code sizes
were 15,728 → 14,536 and 13,792 → 12,816 bytes respectively. On x64
the wheel-only code contained seven → three ToNumber calls. The 106
input tests passed on all three x64 versions.

```sh
# Start with the archive above and repeat timing and code inspection with root=.
base="$root"
node --cpu-prof --cpu-prof-interval=60 scripts/v8/input-queue.mjs "$base" wheel 62000 mac
for mode in wheel flip moving jitter cross hover single kitty; do
  reads=8500
  if [ "$mode" = kitty ]; then reads=3500; fi
  node scripts/v8/input-queue.mjs "$root" "$mode" "$reads" mac
done
node --trace-opt --trace-turbo-inlining --no-concurrent-recompilation \
  --print-opt-code --print-opt-code-filter=queueInput \
  scripts/v8/input-queue.mjs "$root" wheel 4200 mac
node --test --test-concurrency=1 test/input.test.js test/input-transitions.test.js
```

## Reuse large local output buffers for PNG comparisons

[Parsec describes keeping the raw frame on the GPU](https://parsec.app/blog/description-of-parsec-technology-b2738dcc3842).
The relevant question here is how many times the compressed image crosses
a thread boundary or changes representation. Compare the ownership
transfer in [Piscina](https://github.com/piscinajs/piscina/blob/251859216fa582ae04333ba06033f93f0055ccf9/src/worker.ts#L183-L196).
At `9dea0ea`, inputs over 2 MiB went to the Worker as strings. A miss
required another Base64 decode on the input thread for local output.
On Node 24, profiling 80 large misses after eight warmups at 100 µs
intervals gave 646 samples in postMessage and 364 in base64Write on the
input thread. The Worker had 444 in base64Write and 4,404 in zlib's
processChunkSync. Inherit profiling arguments in the Worker for this
check only.

Borrow the unpooled file/shm output buffer when the PNG already fits.
The Worker gets the exact decoded view and returns its backing allocation
even on failure. It uses separate scratch space for combining IDATs, so a
miss can write the original PNG directly. Ignore the old allocation when
a superseding frame has already needed a new one. No additional large
allocation on the comparison path. Keep the existing 2 MiB cap on the
dedicated comparison buffer. An alternative sending **both** a string
and empty storage for the Worker to fill retained the cost of cloning
the string. In six Node 24 pairs it raised CPU per 1600 px patch from
17.43 to 18.66 ms.

Use the same file replay harness for both archives. Generate a seeded
RGB canvas in Chrome at DPR 1. Capture nine fast PNGs. The first four
updates change a 4 × 4 square within one 10 × 20 cell. The last four
change the entire background. Cycle either group. Advance the clock
400 ms per input and 32 ms per simulated DA1 so every comparison runs.
Use the actual file writer, including the rename. Check the full PNG
bytes or the crop before the timed loop. This excludes the browser,
terminal decode, display and real link delay.

```sh
# Set CASTY_TEST_HEADLESS_SHELL as above. Alternate the old root and current checkout.
for mode in patch miss; do
  for scene in '640 90' '1600 40' '3200 8'; do
    set -- $scene
    taskset -c 16,18 node scripts/v8/local-png.mjs "$root" "$mode" "$1" "$2"
  done
done
```

Medians of four fresh process pairs per Node version, rotating order
on CPUs 12/14, 16/18 and 20/22. For timing, generate the nine fixtures
once per size and reload them as Base64 from disk in each process.
The harness above also supports regenerating them per run. The
1600 × 900 seed was 3,374,682 bytes. The seed plus eight full writes
totalled 30,372,836 bytes, or 3,379,328 bytes with eight crops, unchanged.

| Node / 1600 × 900 | CPU ms/update | Input thread CPU ms | Updates/s | Completion p95 ms |
|---|---:|---:|---:|---:|
| 22 miss | 21.29 → 14.72 | 5.49 → 4.05 | 47 → 70 | 27.1 → 15.3 |
| 24 miss | 21.07 → 14.89 | 5.50 → 3.85 | 48 → 69 | 26.4 → 15.7 |
| 26 miss | 17.79 → 15.13 | 5.11 → 3.94 | 58 → 67 | 19.1 → 17.1 |
| 22 patch | 17.83 → 12.71 | 1.60 → 1.38 | 57 → 80 | 20.2 → 13.9 |
| 24 patch | 17.62 → 13.47 | 1.49 → 1.44 | 58 → 77 | 18.5 → 14.5 |
| 26 patch | 14.85 → 14.83 | 1.58 → 1.85 | 68 → 68 | 16.4 → 18.8 |

At 3200 × 1800 (13.68 MB), miss CPU fell 78.0 → 58.5,
88.1 → 62.7 and 80.9 → 61.0 ms on the three versions. The 640 × 360
control (548 KB) kept the old dedicated buffer. CPU varied from −3.6%
to +3.8%. These were noisy runs. The synchronous part of `sendFrame`
also varied. For example, on Node 26 at 1600 × 900 its patch p95 rose
4.46 → 6.26 ms. No general input latency improvement is assumed.

In a separate Node 24 check, immediately follow each 1600 px comparison
with a scroll to a new full image, wait for the stale reply and repeat
28 times. Four process pairs per transport, with every file and Linux
shm object checked byte for byte. Median time to write the replacement
including the interrupted request was 9.83 → 10.97 ms for file and
10.69 → 8.93 ms for shm (means per run). No stale image was published.
Adopt for the large completed comparisons. The regular backoff and
supersession rules still limit how often these savings occur.
