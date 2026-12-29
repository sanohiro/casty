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
