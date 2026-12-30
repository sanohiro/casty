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

Repeat the stdin check described under inline buffer reuse below, this
time with the local file writer and Node 26. Use the same 1600 px
images, eight warmups, 24 timed updates, three process pairs from
`9dea0ea` to `2c48ac2`. Send file path commands through the PTY and
simulate DA1. All 33 replies per run were accounted for. With about
35–48 pipe samples per run the p95 input delay fell 4.74 → 2.02 ms
on misses and 1.22 → 0.88 ms on patches in the median pair. Both
directions held across all three pairs. The p95 gap of a separate
1 ms timer rose 1.68 → 1.93 ms on patches. Treat these short runs
as a responsiveness check only.

## Experiments kept out

### Visible screencast acknowledgements

[DevTools](https://github.com/ChromeDevTools/devtools-frontend/blob/e53ff9c84901a336cfc2f67bc1c4762c76e9b503/front_end/core/sdk/ScreenCaptureModel.ts#L154-L161)
acknowledges before calling its consumer. [Playwright tracing](https://github.com/microsoft/playwright/blob/b443881b4358468a285614a2d66b2a853092a0bd/packages/playwright-core/src/server/trace/recorder/tracing.ts#L891-L928)
can release deferred ACKs during interaction. Chrome 159 allows
[three outstanding frames by default](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1663-L1669)
and can [skip the last change](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2033-L2038).

At `fe1be0a` compare ACK after `showFrame` returns (base), immediately
before it (early), or after the next DA1 if `sendFrame` displaced a
pending full image (hold). Interactive also releases held ACKs on input.
Node 24, DPR 1, 960 × 540 canvas of seeded 6 px tiles, pan 7 px per
animation frame. After 460 ms send 12 trusted clicks 167–211 ms apart,
each changing a 32 px corner marker to a unique color. Decode the
actual inline Kitty commands, including deletions. Simulate serial
processing plus fixed reply delay. Medians per 2.44 s run over four
rotated process pairs. Latencies pool all clicks to the first correct
update's DA1. The delay to physical display is unknown.

| Processing + reply ms | ACK | CDP frames / Base64 MB | Writes / MB | Chrome / Node CPU ms | DA1 p50 / p95 ms |
|---|---|---:|---:|---:|---:|
| 100 + 40 | Base | 133 / 11.7 | 24 / 2.1 | 3270 / 327 | 333 / 406 |
| 100 + 40 | Early | 144 / 12.7 | 24.5 / 2.2 | 2845 / 275 | 316 / 395 |
| 100 + 40 | Hold | 97 / 8.6 | 25 / 2.2 | 2745 / 252 | 330 / 389 |
| 100 + 40 | Interactive | 101 / 8.9 | 25 / 2.2 | 2600 / 231 | 320 / 382 |
| 60 + 20 | Base | 144 / 12.7 | 41 / 3.6 | 2950 / 294 | 204 / 242 |
| 60 + 20 | Early | 140 / 12.4 | 41 / 3.6 | 3085 / 301 | 220 / 283 |
| 60 + 20 | Hold | 128.5 / 11.3 | 41 / 3.6 | 2835 / 288 | 212 / 251 |
| 60 + 20 | Interactive | 138.5 / 12.2 | 41 / 3.6 | 2755 / 261 | 209 / 245 |

The 112 runs including controls delivered all 1,344 markers. Early ACK
with a blocking 40 ms write raised p95 input dispatch lateness from 90
to 152 ms. Interactive reduced traffic on the slowest simulated link,
but in a separate 150 + 25 ms check a click stopped the animation
and the final marker failed to appear within 1.14 s in one of four
runs. Base and hold delivered it every time. Keep the visible ACK order.

### Buttonless movement

[Chrome Remote Desktop](https://github.com/chromium/chromium/blob/f0e2723804f3f7fdfb0aeb45a34dac06a76d84a8/remoting/host/peer_session_impl.cc#L1486-L1516)
excludes buttonless movement from its experimental boost. At `fe1be0a`
connect `startInputHandling` to the screencast with an inert TTY,
10 × 20 cells, 1280 × 720, DPR 1, noise on the lower third. Move from
(395,70) to cell (10,5) after 235 ms of detection. Track a CSS hover
change at (30,30) until green reaches `onFrame`. One run per Node
version, medians. Disabling the boost and fallback eliminated 947,616
Base64 characters on a static move. But a one-pixel change took
60.6 → 197.4 ms. Waiting for the first preview took 82.1 ms.
For 33 moves alternating columns 10 and 38 every 9 ms, screenshots
occupied the viewport queue for 49–96 ms each. The page received
19 → 7 mousemoves. Even seven identical reports spaced 28 ms apart
could produce seven visible changes. Retain motion mode on hover.

### CDP decoding and duplicate payloads

[DevTools](https://github.com/ChromeDevTools/devtools-frontend/blob/e53ff9c84901a336cfc2f67bc1c4762c76e9b503/front_end/core/protocol_client/DevToolsCDPConnection.ts#L108-L141)
can parse a string directly. Casty starts with a
[ws Buffer](https://github.com/websockets/ws/blob/8.23.4/lib/receiver.js#L690-L717).
At `fe1be0a`, replay 1280 × 720 Chrome messages with 240 rows of seeded
noise and a 4 × 4 moving red square. Feed 64 KiB pieces into the ws
receiver, checking every event against JSON.parse. On Node 24, 6,598
of 12,194 CPU profile samples landed in latin1Slice over 3,072 changes.
Replacing the parser with JSON.parse raised median CPU per 1.23 MB
event from 942 to 2,401 µs over three pairs. Throughput fell from 1,094
to 417 events/s.

A second trial compared the last 24 payload bytes then all bytes
before reusing the previous Latin-1 string. Reparse metadata on each
message. For 300 repeated frames after 37 warmups, five alternating
pairs saved 81/90/87% CPU on Node 22/24/26. Changing only a late byte
on Node 26 raised CPU from 1,499 to 1,759 µs. Without forced redraws
there were zero duplicates across 188 adjacent pairs covering typing,
hover, scrolling, CSS animation and video on the test page. No reason
to retain a further string of up to 32 MiB.

### Discarding a late full replacement

Following [Moonlight Android's latest-buffer policy](https://github.com/moonlight-stream/moonlight-android/blob/ac389578b6f2bfca107f21e6756355f48f56d81b/app/src/main/java/com/limelight/binding/video/MediaCodecDecoderRenderer.java#L1033-L1079),
try skipping an unsuccessful comparison's full image when a newer one
has already arrived. Clear the Worker's base and seed again from the
last visible image. Preserve successful crops. Start from `1d60c4a`
with the click replay above. Change the background on click, then
change it again with a marker two animation callbacks later. At 80 + 20 ms
simulate eight clicks per run, 387–431 ms apart, four process pairs
each at 1920 × 1080, 2560 × 1440, 2880 × 1620 and 3840 × 2160.
Only six missed comparisons across 256 clicks had another image waiting.
All final markers matched. At 2560 × 1440 p95 to DA1 rose 299 → 311 ms.
Continuous panning was also mixed. For example, at 960 × 540 with a
22 ms blocking write, median DA1 fell 140 → 119 ms but with simulated
25 + 12 ms service it rose 107 → 115 ms. Keep the existing deadlines.

### Ownership and timing of inline writes

At `5465707` follow the [Valve buffer ownership API](https://github.com/ValveSoftware/GameNetworkingSockets/blob/27706bd740db333167f4c6b7f7bf7723479f8aaa/include/steam/isteamnetworkingsockets.h#L270-L284)
and transfer inline crops as PNG buffers. Encode on the input thread
only if output can proceed. In a Worker profile, 4,514 of 7,552
samples were in zlib and 135 in base64Slice. Use `noisePng` seed 42,
800 × 400, 80 × 20 cells, XOR a 700 × 140 rectangle at (10,80) with
7 through 10 in rotation. With a counting writeSync and a simulated
48 ms reply, 12 warmups and 48 updates over five Node 24 pairs,
foreground CPU rose 1,168 → 1,350 µs per update. Throughput fell
140 → 138 updates/s. The same CPU regression appeared with 220 × 80
and three simultaneous crops. Across the replay including misses
all 22,131,782 bytes matched on each version. Keep encoding in the Worker.

To shorten the delay before the first write, pack 64 KiB at a time.
Carry the excess of the last Kitty chunk into the next block. Preserve
16 KiB writes, yields and a single DA1. Match output including short
writes capped at 6,047 bytes with every 101st attempt returning zero.
Disable comparisons and use the previous full inputs, also tripled
for a large framing-only stress case. Drain a raw PTY on CPU 30,
sender on 28. Three paired runs after 20 warmups.

| Node / wire MB / timed frames | First write p50 ms | CPU ms | Wall p95 ms | Frames/s |
|---|---:|---:|---:|---:|
| 24 / 1.28 / 28 | 0.305 → 0.052 | 7.04 → 6.94 | 24.49 → 24.27 | 53.7 → 55.8 |
| 26 / 1.28 / 28 | 0.336 → 0.054 | 8.20 → 6.89 | 25.30 → 21.04 | 51.0 → 62.1 |
| 24 / 3.85 / 12 | 0.864 → 0.052 | 18.92 → 22.43 | 55.71 → 65.82 | 20.0 → 18.5 |

Starting earlier did not repay the extra work for the large case in
any of the three pairs. Keep packing the whole command.

### Lending the inline write buffer

At `2c48ac2` try the same large-buffer transfer between sliced TTY
writes. Use the 1600 × 900 images from the file replay. Send four
warmups then 24 patch hits or 12 misses through a raw PTY. With both
Node 24 threads on CPU 28 and the reader on 30, five pairs reduced CPU
per patch 18.68 → 13.90 ms and per miss 44.59 → 40.61 ms. All streams
matched, including 22,549,869 bytes replaying supersession, changes
during a sliced write, holds and a restart during comparison.

Check input separately with the sender on CPUs 28 and 30, reader on
12. Every 8 ms write a monotonic nanosecond timestamp to an independent
stdin pipe. Subtract it from `process.hrtime.bigint()` in the input
callback. Medians over three alternating process pairs follow.

| Node | Miss CPU ms | Miss wall ms | Miss stdin p95 ms | Patch stdin p95 ms |
|---|---:|---:|---:|---:|
| 22 | 57.60 → 44.66 | 95.69 → 81.41 | 2.58 → 3.67 | 1.75 → 1.69 |
| 24 | 51.15 → 50.53 | 97.58 → 91.77 | 3.33 → 3.07 | 1.74 → 2.02 |
| 26 | 53.72 → 55.71 | 92.82 → 98.58 | 3.17 → 4.97 | 1.76 → 4.49 |

Node 26 regressed on input p95 in all three pairs for both scenes.
Keep the local-only guard. No actual SSH link was involved.

## Checks on the combined changes

On Linux x64 with the Chrome and Node versions above, run each Node
binary first on PATH with `CASTY_TEST_HEADLESS_SHELL` and `CASTY_TEST_KITTY`
set to the local binaries. `node --test --test-concurrency=5` passed
467 tests on each version. Three macOS-only tests were skipped per run.
`python3 scripts/e2e/tty-input.py` passed on each version, both directly
and with tmux wrapping. Its throttled PTY took 4.4–6.8 ms median to
report input on the sliced path. This checks the existing inline writer.

Under QEMU ARM64, all three Node versions passed the focused timer tests,
the Worker buffer round trip, large local comparison and late comparison
cases. Emulated timings are excluded. These checks do not measure an
Apple Silicon host, an actual remote connection or display latency.
