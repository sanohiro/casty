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
