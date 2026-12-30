# Following a stroke through Chrome and kitty

Revision dfe13a0. Linux x64 WSL2, Ryzen 5950X, Node 24.18.0,
Headless Shell 159.0.8154.59, kitty 0.41.1 on an isolated 1440×990
Xvfb display with software GL. Follow the [editor setup and XTest
trajectory](oss-performance-7.md#drawing-in-three-editors-through-kitty).
Use the tldraw and Excalidraw components on loopback, preselect draw
and freedraw at mount, no hosted UI. Fresh profiles, shm, default
terminal delays, 1260×850 window. No physical GPU, panel, SSH or
tablet. No Photopea run in this round.

Sample the blue channel in the 740×180 band starting six pixels left
of the initial x, y=434. After each move and 155 times after release
at about 4 ms intervals, find the rightmost pixel below 155. Use
actual input timestamps for the four strokes at 4, 8, 8, 4 ms.
Time progress within six pixels of each target x. A wide brush can
reach a target early. Several inputs can share one visible frame.
The endpoint checks do not establish exact curve fidelity.

## Does the terminal reply when the stroke appears?

In a temporary checkout on a blank test document only, record the
wall clock and complete input PNG at sendFrame. Immediately after
commitFrameOutput in outputFrame, log a sequence number and timestamp
and save the corresponding original PNG. Pair each number with the
next frame-ack in the mouse trace. Use a fresh private directory for
each run. No page data in production diagnostics. Decode offline and
scan the same band at y=416 to exclude the URL row. Independently
find the first PNG, write, acknowledged image and screen sample reaching
each x within 650 ms of input. Each column uses the same 480 correlated
positions. All reached. Synchronous diagnostic writes add overhead.

| Editor | Input to PNG | To write | To DA1 | To window pixel |
|---|---:|---:|---:|---:|
| tldraw | 55 / 82 | 64 / 88 | 83 / 109 | 110 / 137 |
| Excalidraw | 91 / 110 | 108 / 124 | 129 / 146 | 158 / 175 |

Cumulative median / p95 in ms. The median of per-position differences
from DA1 to visible progress was 27 ms and 28 ms respectively.
A later image can be the first one seen. This interval includes
sampling and any intervening frames. Individual frame preparation
took 3 / 7 ms and 4 / 5 ms, with queue waits 0 / 22 and 10 / 20.
The gap between PNG arrival and write includes waiting behind older
images. DA1 alone cannot be used as a presentation timestamp.

## Chrome timing

In a separate tldraw run, send Tracing.start on the browser connection
with categories devtools,viz,cc,benchmark and transferMode ReportEvents.
End after 10.5 seconds, including startup. Collect duration events in
Tracing.dataCollected. Median / p95 event durations in ms:

| Event | Count | Median | p95 |
|---|---:|---:|---:|
| Display::DrawAndSwap | 165 | 7.81 | 13.80 |
| EncodeBitmapAsPngFast | 144 | 3.77 | 5.90 |
| EncodeBitmapAsJpeg | 11 | 0.48 | 0.53 |

[Chrome posts encoding to its thread pool](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2099-L2126).
These events can overlap and cover different frames. JPEG here is the
small detection stream. It is neither a full-size comparison nor usable
as a portable Kitty graphics format. Neither the source nor the timings
support attributing the entire input-to-PNG delay to compression.

## Isolated terminal

[kitty decodes PNGs after mapping the payload](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/graphics.c#L597-L630)
and [uploads textures](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/graphics.c#L746-L765).
Its [render loop](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/child-monitor.c#L890-L919)
also considers input and repaint timing. Bypassing PNG still leaves
the transfer, texture and presentation costs.

With Chrome absent, alternate flat gray 64 and 224. Precompute RGB8
and PNG (filter 0, zlib level 1). In the guest PTY use raw mode, write
a new shm object per transfer, then in one write position at row 2,
column 1, transmit and display with t=s, q=2, C=1, alternating IDs
1 and 2, remove the previous placement with d=i and query DA1.
Poll XGetImage at (48,64) and read PTY replies every ~0.7 ms until
both complete. Allow ±9 gray levels. Skip four warmups. Measure
40 changes with no overlap. For reuse, place the two warmed images
with a=p. The small images replace each other at the same origin.

| Payload | Bytes per image | Publish ms | Write to DA1 ms | Write to pixel median / p95 ms |
|---|---:|---:|---:|---:|
| 1260×828 PNG | 14986 | 0.2 | 8.3 | 18.7 / 23.1 |
| 1260×828 RGB | 3129840 | 1.8 | 8.3 | 19.0 / 22.9 |
| Reuse | 0 | 0.0 | 3.7 | 14.0 / 20.2 |
| 252×144 PNG | 748 | 0.2 | 4.6 | 13.8 / 30.6 |
| 252×144 RGB | 108864 | 0.2 | 4.1 | 14.5 / 30.6 |

Publish includes object creation and command preparation. Starting
DEC 2026 three milliseconds early reduced the full PNG write-to-pixel
median to 15.2 ms but added 3.3 ms of preparation and raised p95 to
39.6 ms. Waiting 50 ms between full PNGs gave 19.7 / 48.2 ms. Reuse
helps only if the requested image is already present. Continuous ink
usually changes the pixels. Isolated transfers underestimate the busy
window delay.

## Prototypes with actual strokes

Use temporary copies of dfe13a0 and the same shm tldraw driver,
without tracing. Each launch produces four strokes. Report the median
of eight stroke medians followed by the median of eight stroke p95s
in ms. Compare within each block. Block 1 order A B C C B A. Repeat
as C B A A B C. Block 2 order D E A A E D. Block 3 order A F F A.
Each stroke reached the end. No estimate of general CPU savings.

| Block | A default | Variant | Result |
|---|---:|---|---:|
| 1 | 110 / 132 | B omit comparison sync | 102 / 124 |
| 1 | 110 / 132 | C allow Chrome /dev/shm | 100 / 135 |
| 1 repeat | 97 / 117 | B | 99 / 123 |
| 1 repeat | 97 / 117 | C | 101 / 130 |
| 2 | 93 / 113 | D parallel comparison | 105 / 125 |
| 2 | 93 / 113 | E wait after reply | 102 / 129 |
| 3 | 105 / 131 | F RGB crops | 113 / 136 |

- B suppresses only beginSync(true) before comparison. Keep resize sync.
- C removes --disable-dev-shm-usage on Linux for Chrome alone. The
  Kitty transport remains shm throughout. Neither B nor C repeated.
- D starts a seeded PNG comparison for a stationary frame of at least
  32768 Base64 characters during one outstanding shm write. Hold the
  result for that ACK. Do not overlap a placement probe, scroll, size
  request, drain, backoff or second comparison. The
  result could age before presentation.
- E tests a presentation estimate. After six rapid frames, wait 7 ms
  after the shm ACK before draining the latest pending image. This is
  shorter than the isolated post-ACK interval to leave preparation time.
  It still added delay. The reply provides no reliable display clock.
- F reconstructs every crop row in the Worker, undoing Up by adding
  the preceding RGB row modulo 256. Transfer the unpooled buffer with
  f=24 and pixel dimensions. Ignore the compressed byte savings gate
  for this experiment, keeping the area gate. Full frames remain PNG.
  This bypasses both crop deflate and terminal PNG decode but writes
  many more bytes on flat images. It cannot skip Chrome's PNG encode.

We kept the defaults. The baseline varied across blocks.
A synthetic 7 ms delay is only one pacing policy. The results cannot
exclude a gain from a real display feedback channel.

As a software rendering control, run default, LP_NUM_THREADS=4 twice,
then default. Unset the variable in the child before launching Node.
In kitty the four-thread limit worsened the tldraw median / p95 summary
from 96 / 124 to 137 / 153 ms. Median distinct ink positions per stroke
fell from 28.5 to 22. These results depend on the software renderer.
They do not predict physical GPU performance.

## Compare codecs on the same Canvas

Run `node scripts/v8/drawing-codecs.mjs FORMAT` with CASTY_TEST_HEADLESS_SHELL
pointing to the same build. Use off, png, jpeg, jpeg, png, off in
separate processes. Draw 120 moves at target spacing 8 ms on a
1260×828 bitmap, DPR 1.125. No terminal. Use direct viewport commands
to preserve each point. This omits casty's terminal input coalescing.
Stop timing input at the release reply. Include 250 ms of drain time
in CPU and socket counts. Chrome CPU is the difference of live process
totals and can be affected by child exits. Check the page's last move
and compare the final PNG with a fresh fast screenshot after stopping.

| Format | Frames | Input ms | Chrome CPU ms | Node CPU ms | Received bytes |
|---|---:|---:|---:|---:|---:|
| off | 0 | 1983–1984 | 250–260 | 50–53 | 2836 |
| png | 120 | 1987–1996 | 1550–1600 | 101–104 | 4013461–4013466 |
| jpeg quality 85 | 120 | 1985–1991 | 1610–1680 | 97–101 | 2582294–2582297 |

Repeat png and jpeg with the additional argument `trace` to include
the warmup in encoder duration samples. PNG median / p95 was 2.44 /
2.92 ms. JPEG gave 3.29 / 5.58 ms. JPEG saved about 36% of socket
traffic on this simple drawing but lost pixel fidelity by design.
It would require a different display path. Even capture off took
about two seconds because the viewport queue waits for each reply.

Use `node scripts/v8/drawing-codecs.mjs png pair` to submit adjacent
points together through the existing sendMousePair path. In one run
each on Node 22.24, 24.18 and 26.15 the input finished in 962–963 ms
and produced 58–59 frames. The last PNG matched a fresh screenshot
in all three. Pairing preserves the target schedule in this fixture.
Individual intermediate points can still be coalesced in Chrome.
This measures input completion, not end-to-end visible latency.

## Ghostty and kitty on the same drawing tasks

At ae9df6f repeat the two untraced editor runs on the same Xvfb server.
Use separate windows and profiles, the same 140×47 grid and 9×18 cells.
Launch Ghostty 1.4.0 under dbus-run-session with GDK_BACKEND=x11,
LIBGL_ALWAYS_SOFTWARE=1, no decorations, zero padding, DejaVu Sans Mono
11 pt, adjust-cell-height=1 and shell-integration=none. The window
measured 1260×846 versus 1260×850 for kitty. Ghostty reported a fallback
to CPU presentation after DMABUF export failed. Keep the native mouse
protocol chosen by casty in each terminal.

Use four strokes per editor per terminal. Report pooled input to visible
ink median / p95 in milliseconds and the number of distinct rightmost ink
positions per 4 ms stroke. Exclude a failed kitty launch where the window
was lost and the scan returned only the dark background. Repeat that
trial in a fresh window. Require progression and endpoint arrival.

| Editor | Ghostty ms | kitty ms | Ghostty positions | kitty positions |
|---|---:|---:|---:|---:|
| tldraw | 106.4 / 129.2 | 102.2 / 133.2 | 24, 24 | 19, 21 |
| Excalidraw | 138.0 / 159.9 | 153.0 / 169.7 | 22, 25 | 21, 21 |

All 480 positions per retained condition reached the distance criterion.
More visible intermediate positions need not mean lower latency.
This small software-rendered sample cannot rank hardware-accelerated
terminals or predict Apple Silicon performance.

## Other browsers on the same freehand fixtures

At 5c0e808 run the same 1260×850 kitty 0.41.1 window with no tmux.
Use the [Linux browser comparison environment](../../test/README.md#click-to-display-comparison-on-linux)
and separate HOME and runtime directories per condition. TWeb logged
80% zoom. Set PIXEL_DISABLE_GPU=1
for terminal-browser 0.19.0. Use TWeb 0.1.57 with headless Electron
43.2.0 and GPU disabled. Repeat with
`tweb open --frame-rate 60 --no-adaptive-frame-rate`. Use shm for
casty. Keep each browser's pointer reporting, application chrome,
zoom and rendering pipeline. The physical trajectory and window match,
but CSS viewports and DPR can differ.

The first TWeb pilot left ink after Ctrl+Z. Drop that pilot. For all
browsers attach a capturing pointerup listener in the fixture to undo
in tldraw or reset the scene and reselect freedraw in Excalidraw
830 ms later. Poll 155 times after release as above and wait 650 ms
before the next move to the start. Require a blank scan before each
press and ink in at least 650 distinct columns at the end of each
stroke. Polling uses XGetImage, with no per-browser timing hooks.
Each latency pair is pooled median / p95 ms from 480 correlated
positions. The last columns count distinct rightmost ink positions
for each 4 ms stroke. They do not count stored points or exact frames.

| Browser | tldraw ms | Excalidraw ms | tldraw positions | Excalidraw positions |
|---|---:|---:|---:|---:|
| casty | 113.7 / 184.3 | 153.2 / 183.2 | 14, 21 | 22, 18 |
| terminal-browser 0.19.0 | 49.4 / 77.0 | 78.1 / 94.5 | 28, 24 | 28, 28 |
| TWeb 0.1.57 default | 62.0 / 95.2 | 165.9 / 205.0 | 15, 16 | 14, 15 |
| TWeb 0.1.57 fixed 60 | 64.7 / 85.3 | 130.9 / 186.4 | 20, 24 | 19, 19 |

All measured strokes reached the end with ink in at least 720 columns along
the 720-pixel path. This does not assess line smoothness at tight bends,
handwriting accuracy, pressure or actual hardware. One run per condition,
in order TWeb then terminal-browser for each app, casty for both and
finally TWeb with the higher limit. The gap to terminal-browser merits
investigation. A terminal-wide fixed minimum latency cannot explain it.

[terminal-browser describes its Electron offscreen path](https://github.com/zenbu-labs/terminal-browser/blob/v0.19.0/README.md)
and [TWeb passes paint damage to its frame queue](https://github.com/keyolk/tweb/blob/v0.1.57/electron/main.cjs#L10234-L10263).
The TWeb pilot also logged raw shm patches. These runs change several
parts of the pipeline together and cannot attribute the gap to the
rectangle information alone.

## Why the terminal delay differs on the same kitty

At a4aff9e, alternate CASTY_IMAGE_LAYER=normal, auto, auto, normal
in fresh windows on the preceding fixtures. With kitty 0.41.1 auto
uses background images for IME preedit. A normal layer instead keeps
the preedit at the URL row. [kitty selects the interleaved drawing
path for underlying images](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/shaders.c#L1135-L1143).
[That path has additional cell passes](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/shaders.c#L975-L998).

| tldraw | Input to visible median / p95 ms | 4 ms stroke positions |
|---|---:|---:|
| Normal | 71.8 / 89.0 | 29, 29 |
| Auto | 97.9 / 129.0 | 18, 20 |
| Auto | 104.7 / 129.5 | 19, 19 |
| Normal | 69.3 / 89.4 | 28, 31 |

One normal Excalidraw run measured 109.3 / 122.0 ms with 32 and
31 positions. A separate tldraw trial forcing pixel input mode 1016
on the default layer gave 96.9 / 125.2 ms. Keep the IME tradeoff
explicit. This evidence is specific to software GL.

For terminal-browser, insert a raw PTY proxy with the same window size.
Timestamp Kitty transmissions just before forwarding. For this local
fixture copy the browser's own shm RGBA buffers before forwarding the
commands. Recover the origin from the cursor row and column plus X/Y
pixel offsets. Read s times v pixels, ignoring unused shm capacity.
Scan the same ink band using blue below 155 and alpha above 127.
Match the first patch reaching each target x with the first XGetImage
observation. The transmitted patches used positive z and often covered
only tens of pixels on each axis. Repeat on casty normal with the
original PNG logged at sendFrame entry and after commitFrameOutput.

| tldraw | Input to write ms | Write to visible ms | Input to visible ms |
|---|---:|---:|---:|
| terminal-browser | 28.9 | 18.0 | 48.6 |
| casty normal | 49.0 | 17.2 | 67.5 |

Independent medians from 480 matched positions each. The medians do
not add. The proxy observes bytes before forward, whereas the casty
timestamp follows the write. Sampling, diagnostic I/O and coalescing
limit precision. With command headers alone terminal-browser also
gave 48.6 ms end to end. The normal-layer casty PNG arrived at 46.3 ms
median. Most of the remaining difference precedes the terminal write.
No DA1 or fixed terminal delay is assumed in this comparison.

## Switching with the page caret

On ea8600a with the automatic layer change, use the same Xvfb,
kitty and four-stroke method. Use fresh profiles, shm and the built-in
drawing tools. Undo between strokes. Run tldraw background, tldraw
auto, Excalidraw auto, Excalidraw background. Each cell is pooled
input-to-visible median / p95 in ms. All 480 positions per run reached
the distance criterion. One run per setting, no hardware display.

| Editor | Fixed background | Automatic |
|---|---:|---:|
| tldraw | 115.2 / 179.4 | 73.8 / 132.6 |
| Excalidraw | 145.6 / 161.4 | 110.2 / 125.4 |

Use two empty inputs on a blue page with white and dark backgrounds,
transparent carets and no focus outline. This permits an invisible
focus change. With isolated Fcitx5 and Mozc, wait for the session's
IBus address file before launching kitty with GLFW_IM_MODULE=ibus.
For Ghostty 1.4.0 use GTK_IM_MODULE=fcitx. Select each field, activate
Mozc, type nihongo at 85 ms spacing, press Space then Return, disable
the IME and click outside. Check preedit, conversion and committed
text in X screenshots. Both showed にほんご and 日本語 at both inputs.
A loopback listener observed 日本語 in both field values. An early
kitty launch without the ready IBus frontend produced literal Latin
text in the first field.

In a separate kitty run wait eight seconds after startup for the frame
cache to expire. Alternate clicks between the first input and blank
page every 140 ms, 12 pairs total. The blue background at (3,24)
never disappeared in 2533 polls at roughly 1 ms spacing. This only
checks that pixel at sample times. The shm trace showed 25 full sends
including startup. A switch can cost one full frame, especially relevant
on inline links. No SSH bandwidth or macOS composition measurement.

As a control, repeat the kitty run with CASTY_IMAGE_LAYER=normal.
Both preedit and conversion were visible at the address row and
both page fields received 日本語 on commit. Background placement
is useful for positioning preedit at the field, not for committing text.
