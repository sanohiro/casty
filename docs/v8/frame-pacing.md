# Frame pacing after PNG comparison

Linux x64 WSL2, Ryzen 5950X, Node 24.18.0, Headless Shell 159.0.8154.59.
Base 7ad0dc7. Follow the [damage experiments](chrome-damage.md).
[Moonlight Qt](https://github.com/moonlight-stream/moonlight-qt/blob/292c58a594c5f34047c8dc3238b79607f07cde96/app/streaming/video/ffmpeg-renderers/pacer/pacer.cpp#L409-L463)
drops excess frames just before presentation. A renderer that blocks
inside presentation can keep just the newest queued frame. The other
case uses recent queue depth to allow temporary bursts.

## A late full image after a comparison miss

When a distinct frame arrived within the comparison budget, casty
queued it. If the Worker then returned no patch, casty sent the older
image in full before draining the queue. With file or shm the new
image had to wait for an extra terminal reply. Inline could fill both
slots at once. Skip only that obsolete full transmission. Discard the
Worker's unseen base. Drain through the existing deduplication and
comparison policy. A successful patch can still be much cheaper to send.

Reproduce with `node --test --test-name-pattern 'full-frame miss sends' test/kitty.test.js`.
Check the next edit uses a single cell after the source goes quiet.
The old inline path sent twice and the old file path sent the wrong
image first. Use the same noisePng helper for a separate timing replay:

- Generate four 400×200 opaque PNGs with seeds 31 through 34. Set
  40×10 cells. Alternate pairs (34,33) and (32,31). Send both members
  synchronously with no await. Advance mocked Date.now by 400 ms
  before each pair to reset backoff, plus 25 ms per ACK.
- Intercept stdout, recover full PNGs from inline commands or the file
  and check against the originals. Schedule each ACK independently with
  setTimeout(25). Measure performance.now until the newest PNG's ACK.
  Wait for this before starting the next pair. Exclude two warmup pairs.
  Repeat with only the second member for the single-image control.
- 24 measured pairs per process. Run candidate, base, base, candidate
  with file then inline. Separate baseline profile with --cpu-prof and
  --cpu-prof-interval=100 showed PNG generation and receiver decoding
  in the driver, so CPU includes the synthetic terminal.

| Transport | Version | Sends | Base64 characters | Process CPU ms | Median / p95 ms |
|---|---|---:|---:|---:|---:|
| File | Base | 48 | 15381696 | 71–191 | 52.6–57.2 / 53.3–59.5 |
| File | Candidate | 24 | 7690848 | 62–80 | 26.9–27.8 / 28.9–29.6 |
| Inline | Base | 48 | 15381696 | 76–118 | 27.5–28.0 / 28.5–31.7 |
| Inline | Candidate | 24 | 7690848 | 65 | 26.6–26.8 / 27.8–28.0 |

Single-image controls each sent 24 images and took 26.8–27.0 ms median.
An earlier inline pair measured 89 → 136 CPU ms. No general CPU claim.
The independent timers do not simulate a congested link. This is a
specific queue transition, rare in the continuous-motion trials below.

## Separating input, CDP and terminal delays

Use kitty 0.41.1 at 140×48, 9×18 cells, default delays, X11 llvmpipe,
Xvfb 1440×990. Run bin/casty.js in a fresh terminal with a temporary
home, explicit shell and forced shm. The view measured 1120×752 CSS
pixels at DPR 1.125. Load a zero-margin page with overflow hidden.
Use a 1500×960 block canvas. Fill RGB from the high byte of successive
Math.imul(seed,16807), seed 1, alpha 255. Draw the top 310 rows
(static or video) or 900 rows (busy). Translate the canvas left one CSS
pixel per animation frame modulo 140 except in static. Overlay a fixed
80×80 square at the top left, RGB(4i,215,89), i initially 0. Increment
on keydown x and stop animation at 40. Start 680 ms after observing
the initial marker. Inject 40 XTest taps of keycode 53 at 40 ms target
spacing. Poll XGetImage at (34,49) in the kitty window about every
millisecond, measuring first visible progress to or beyond each count.
Exclude physical scanout, real GPU and SSH. All three are separate costs.

For diagnostics only, trace at dispatchKey, sendFrame and outputFrame.
Read the marker from the first scanline by inflating the initial IDAT
prefix with Z_SYNC_FLUSH. No production logging of keys or pixels.
Representative cumulative median / p95 in ms on stock:

| Load | Key dispatch | PNG received | Output entry | Window pixel |
|---|---:|---:|---:|---:|
| Static | 12 / 23 | 65 / 82 | 73 / 88 | 117 / 135 |
| Video | 26 / 42 | 111 / 134 | 127 / 157 | 189 / 219 |
| Busy | 59 / 117 | 283 / 336 | 300 / 362 | 369 / 433 |

One miss with a pending image per traced video and busy trial. The
miss change alone measured 209 / 250 and 367 / 426 ms respectively.
A second direct CDP connection just for Input.dispatchKeyEvent gave
193 / 239 and 340 / 395. No compelling reason to split ordering.
In initial runs a fixed 2.8 s observation window ended before the last
busy input was displayed. Keep observing until 400 ms after the last
input and the final marker, with a 9.5 s ceiling. Discard overlapping
trials, including a window closed by a previous queued quit.

## Chrome encoder depth

With tracing and marker instrumentation removed, vary only motion
maxFramesInFlight (3 by default). Keep sendLastFrame true. Chrome
[retains the latest bitmap when the encoder is busy](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2086-L2112).
Order 3, 1, 2, 2, 1, 3 per load. Each entry lists the two visible
medians in ms. All reached 40.

| Load | 3 | 1 | 2 |
|---|---:|---:|---:|
| Busy | 351, 2518 | 216, 204 | 274, 279 |
| Video | 340, 203 | 206, 205 | 236, 181 |
| Static | 172, 128 | 127, 118 | 115, 114 |

Keep the 2518 ms outlier visible. That run displayed all 40 intermediate
states despite the long delay. The two one-slot busy runs displayed
24 and 25 intermediate or final states. Frame count alone can reward
a growing backlog. The video and static measurements fluctuate. Check
lighter motion and other transports before drawing a general conclusion.

## Late frames across a stream restart

[Chrome stops the consumer](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1897-L1913)
without cancelling encodes already posted to the pool. The
[callback uses the current session ID](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2099-L2126).
Consequently a matching ID alone cannot tell a detection JPEG from a
native PNG. In PNG motion mode a stale JPEG reaches a terminal that
cannot decode it. On return to detection a stale PNG can start another
capture. Reject the contradictory signatures before changing geometry,
timestamps or playback state. ACK each one. Keep initial idle detection
permissive. JPEG motion and JPEG detection still share a format.

Reproduce on the same browser at 1600×900 DPR 1. Fill a 1750×900
canvas with the busy pattern above. Translate left one pixel modulo
140 per animation frame. Use direct CDP with immediate ACKs. Alternate
quarter-size JPEG quality 30 and uncapped PNG with sendLastFrame and
everyNthFrame 1. Stop before each start. Hold each mode for
60 + 4 × (cycle index modulo 20) ms after its start reply.
Ignore notifications while switching. Of 398 events during JPEG
detection across 60 cycles, 29 contained PNG. All session IDs matched
the current mode. At 2560×1440 only one of 91 crossed over.

Repeat with startScreencast in PNG motion mode, playback disabled.
After 200 ms run 30 cycles. Wait the same varying interval in motion,
call redraw, wait 140 ms and await noteMotion. End by freezing the
translation, restoring the canvas origin and painting a blue 120×120
square at the origin. Wait 550 ms, stop, then compare the last onFrame
PNG with a fresh optimizeForSpeed screenshot. All four runs matched.

| Version | Late PNGs in detection | Late JPEGs in motion | JPEG passed to onFrame | Screenshot calls |
|---|---:|---:|---:|---:|
| 7ad0dc7 | 31 | 0 | 0 | 29 |
| Filter | 15 | 0 | 0 | 24 |
| Filter | 29 | 0 | 0 | 30 |
| 7ad0dc7 | 12 | 2 | 2 | 25 |

Timing changes which encodes cross over. These counts establish the
race but do not establish a net capture-rate improvement. The deterministic
test in test/capture.test.js injects both mismatches with current IDs.
It checks ACKs, exact capture count and continued delivery. The original
test for PNG playback also exercises initial synthetic PNG notifications
before any stream switch.

## Throughput versus input backlog

Repeat the Xvfb trials in order 3, 1, 1, 3. Thin is a translated
60-row noise band. Pen clears a white canvas and advances a 40×40
blue rectangle eight pixels per animation frame. Both use the same
fixed counter and tap schedule. No real network in the inline runs.

| Transport | Scene | Default visible medians ms | One slot ms |
|---|---|---:|---:|
| Inline | Pen | 98, 133 | 102, 135 |
| Inline | Thin | 79, 71 | 99, 84 |
| Inline | Video | 335, 341 | 230, 230 |
| shm | Pen | 127, 116 | 109, 115 |
| shm | Thin | 130, 67 | 113, 76 |
| shm | Video | 208, 207 | 169, 185 |

Remove the terminal and isolate the stream with
`node scripts/v8/encoder-depth.mjs SCENE DEPTH PATH`. Use 1280×720,
DPR 1, fixed marker, noise band up to 720 rows and a black square
for pen. No screenshot calls allowed during the measurement. Verify
that the last PNG exactly matches a fresh capture after stopping the
stream. Count frames through the final key acknowledgement and include
200 ms of drain time in CPU and received socket bytes. Chrome CPU uses
live process totals and can be affected by process exits. Compare
shared path depth 3, 1, 1, 3 per scene. Two trials each.

| Scene | Depth | fps | Key dispatch to PNG median ms | Chrome CPU ms | Node CPU ms | Received MB |
|---|---:|---:|---:|---:|---:|---:|
| pen | 3 | 60 | 20–24 | 1510–1580 | 82–90 | 2.1 |
| pen | 1 | 60–61 | 21–25 | 1490–1800 | 87–114 | 2.1 |
| thin | 3 | 60 | 26–28 | 1830–1940 | 156–175 | 30–31 |
| thin | 1 | 60 | 26 | 1880 | 133–167 | 30–31 |
| video | 3 | 60 | 69–71 | 3720–3800 | 473–491 | 154–157 |
| video | 1 | 38–40 | 75–79 | 3120–3210 | 371–458 | 100–105 |
| busy | 3 | 33–38 | 162–182 | 4780–12600 | 687–1557 | 217–603 |
| busy | 1 | 21–22 | 119–125 | 2850–2950 | 343–350 | 132–136 |
| static | 3 | 24 | 33–38 | 1280–1400 | 216–227 | 62 |
| static | 1 | 25 | 37–50 | 1410–1760 | 235–327 | 64 |

One busy depth-3 run finished sending 2596 ms behind schedule. The
larger CPU and byte totals include that extra time. Dispatch-to-PNG
timing alone hides input backlog. Keep the default depth. Continuous
video on a fast receiver lost about a third of its updates at depth 1.

The split path sends keys on a separate direct CDP socket. Run busy,
video and pen in order shared 3, split 3, shared 1 and reverse. A busy
split trial still slipped 2557 ms. The first busy shared trial overlapped
the end of a stream restart stress test. Exclude it from comparisons.
No second connection in production. All 38 last PNGs matched.

## Give outstanding keys a turn

[WebRTC checks for a newer queued frame before encoding](https://webrtc.googlesource.com/src/+/5c0bb061f7997cf33ba577030bf5efd4f4ee4d4b/video/video_stream_encoder.cc#1959).
Chrome owns the encoder here. Instead of discarding its bytes after
receipt, test temporarily withholding space for more encodes. This
differs from the [terminal-driven hold](oss-performance-7.md#when-to-restart-comparisons-during-editing)
which waits on a display reply. Key completion does not depend on DA1.

Run the depth probe at 3, same 40 taps. Each reported key awaits
keyDown then keyUp. An independent 40 ms schedule makes backlog
visible. Measure from the intended send time to the first PNG that
includes the change or a later count (scheduled.p95), including time
waiting for earlier keys. Hold defers at most two ACKs while the tap
is outstanding. Release after the tap if the next one is not overdue.
Debt waits until a tap has already missed the next deadline to begin
holding. Tap uses the existing legacy keyboard path to post down and
up together. It cannot preserve distinct physical press durations.

Run shared, hold, debt then reverse. Repeat with tap in place of debt.
All final PNGs matched, including the busy cases. Scheduled p95 ms:

| Scene | Shared | Hold | Debt | Tap |
|---|---|---|---|---|
| Busy | 239, 2319, 1669, 2091 | 186, 152, 200, 193 | 232, 203 | 185, 280 |
| Video | 126, 51, 59, 122 | 97, 103, 85, 78 | 65, 67 | 75, 80 |

Test a temporary window client that counts outstanding dispatchKeyEvent
commands, holds up to two screencast ACKs during those commands and
flushes via setImmediate when the count drops to zero. Cancel that
flush if another key starts first. Keep mouse, screenshot and stop
commands independent. Repeat the Xvfb trials without tracing in ABBA
order. Timings are visible medians, followed by p95 in parentheses.

| Transport | Scene | Shared ms | Hold ms |
|---|---|---|---|
| shm | Busy | 2023 (3641), 697 (1072) | 329 (414), 310 (357) |
| shm | Video | 225 (267), 235 (348) | 193 (275), 171 (191) |
| Inline | Busy | 619 (706), 1711 (3551) | 407 (507), 449 (554) |
| Inline | Video | 307 (364), 240 (302) | 223 (233), 225 (271) |

Busy shm showed only 16–18 noninitial states with hold versus 26–40
without. All runs reached the final value. These are correlated samples
from artificial workloads on an oversubscribed software display.

On shm, controls in the same ABBA order gave 152, 109, 125, 104 ms
for pen, 76, 66, 69, 75 for thin and 126, 123, 126, 116 for static.
Releasing immediately on the key reply instead of using setImmediate
gave 301, 308 ms busy and 195, 192 ms video. The corresponding
setImmediate trials were 260, 290 and 192, 182. Default was 1486, 363
and 184, 188. The smaller video gains were not repeatable. Next test
retaining only a single ACK against the outstanding key reply.
