# Chrome damage experiments

Follow the [deferred plan](oss-performance-7.md#follow-up-research-on-real-time-page-hints)
on top of 3954e4c. Linux x64 WSL2, Node 24.18.0, Headless Shell
159.0.8154.59, Monaco 0.52.2. No production changes.

## Hint arrival and coverage

Run with a local editor as in [the editor test](../../test/README.md).
Use a private temporary directory for the optional JSON containing the
synthetic page screenshots.

```sh
for mode in off observer layers
do
  node scripts/e2e/hint-timing.mjs "$vs" "$mode" 20 "$tmp/$mode.json"
done
node scripts/v8/hint-replay.mjs "$tmp/observer.json" check
for mode in stock band band stock
do
  node scripts/v8/hint-replay.mjs "$tmp/observer.json" "$mode" 10
done
node --cpu-prof --cpu-prof-dir="$tmp" scripts/v8/hint-replay.mjs "$tmp/observer.json" stock 12
```

At 800×600 DPR 1, compare the last pre-action frame with the first
pixel change inside each action window, offline. Count the union of
previous and current rectangles received before that PNG. Lead measures
the first rectangle message in the window, even if it misses the change.
Events have no shared frame ID. The window can include unrelated changes.
Measure on the same Node clock, immediately ACK every frame, omit the
terminal. Text uses Input.insertText, including the Japanese commit 日本.
The caret window starts 250 ms after enabling blink. Completion reopens
a warmed suggestion widget. Only one trial each for completion and blink.

| Action | PNG median / p95 ms | Median lead ms | Fully covered | Missed / changed pixels | Unchanged pixels inside |
|---|---:|---:|---:|---:|---:|
| Completion | 31.5 / — | 8.6 | 1/1 | 0 / 43196 | 5 |
| Typing | 12.9 / 13.7 | 9.3 | 12/20 | 1412 / 3446 | 4577174 |
| Commit | 13.3 / 14.9 | 9.3 | 14/20 | 1992 / 6660 | 5287338 |
| Blink | 258.8 / — | 8.1 | 1/1 | 0 / 48 | 0 |
| SVG | 10.3 / 16.8 | 7.9 | 19/20 | 2500 / 100000 | 0 |
| Canvas | 9.9 / 15.1 | — | 0/20 | 42000 / 42000 | 0 |
| Scroll | 10.0 / 14.8 | 7.9 | 20/20 | 0 / 1570300 | 29700 |
| Opacity | 21.5 / 26.9 | — | 0/20 | 800000 / 800000 | 0 |

No first message arrived late. Canvas and opacity had none. SVG missed
the initial old position. LayerTree produced zero layerPainted events.
Repeating viz-damage.mjs yielded zero rectangles before Tracing.end
and three after. Chrome [computes the capture rectangle](https://github.com/chromium/chromium/blob/159.0.8154.59/components/viz/service/frame_sinks/video_capture/frame_sink_video_capturer_impl.cc#L1033-L1049)
but [the CDP metadata builder omits it](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L193-L204).

| Run (~21 s including waits) | Chrome CPU ms | Node CPU ms | Page socket bytes both ways | Frames including warmup |
|---|---:|---:|---:|---:|
| Off | 3540 | 290 | 4731686 | 271 |
| Observer | 3510 | 302 | 4739306 | 269 |
| Layers | 3370 | 276 | 5207324 | 271 |

Single runs include fixture setup changes between actions. Chrome CPU
is the difference in sums of live process counters, sensitive to exits.
Off typing and commits took 14.1/19.6 and 14.6/20.1 ms median/p95.
Do not infer a gain from these small differences.

## Checking the hinted band first

In a private Worker copy, scan the hinted rows plus one Up cancellation
row first. Compare both remaining contiguous buffers exactly and repeat
the full search on any mismatch. Use the ordinary path without a band.
Compare with stock using the same seed for each pair. Include deliberately
wrong bands and older seeds to simulate skipped updates. All 366 replies
matched including 362 nonempty patches. Timing uses only the 122 original
pairs (82 with bands), ten passes, including seed inflation each time.
This isolates comparison with precomputed hints and overstates inflation
relative to a retained base. Both modes produced 1795480 base64 characters
per run before terminal headers.

| Mode | Process CPU ms | Median ms | p95 ms |
|---|---:|---:|---:|
| Stock | 1047 | 0.620 | 1.32 |
| Band | 1278 | 0.713 | 2.18 |
| Band | 1096 | 0.634 | 1.47 |
| Stock | 1111 | 0.642 | 1.48 |

Separate stock Worker profile had 507 samples in processChunkSync,
160 in expand, 86 in compare and 59 in compareOffset. Reject the
extra observer and band search. Neither reduces the cost of inflation.

## Can an oracle clip beat a full stream?

Run `node scripts/e2e/clip-race.mjs MODE ZOOM 20` at 4d5c0d3 plus
the probe. Use a 960×640 CSS page with a canvas backed at native DPR.
Every 150 ms dispatch one pointer move and change two distant marks
with a unique red value. One lies inside the 160×80 oracle clip. The
other lies outside it. Check all pixels offline including the white
background. Wait for input acknowledgement before requesting a shot.
For the manual modes send the input directly before issuing beginFrame
without waiting for the input ACK. No terminal or patch Worker here.

| DPR | Mode | Clip median ms | Exact full frames | Full median / p95 ms | Chrome / Node CPU ms | Socket bytes |
|---|---|---:|---:|---:|---:|---:|
| 1 | stream | — | 20 | 9.9 / 10.7 | 250 / 24 | 319806 |
| 1 | race | 26.5 | 9 | 98.5 / — | 760 / 64 | 183667 |
| 1 | verify | 34.9 | 20 | 75.9 / 77.3 | 480 / 36 | 333864 |
| 1 | full | — | 20 | 37.4 / 38.9 | 340 / 26 | 315952 |
| 1.25 | stream | — | 20 | 13.2 / 14.6 | 320 / 27 | 469360 |
| 1.25 | race | 28.9 | 20 | 75.9 / 86.9 | 780 / 48 | 521717 |
| 1.25 | verify | 23.5 | 20 | 67.3 / 67.9 | 580 / 40 | 490376 |
| 1.25 | full | — | 20 | 36.2 / 57.6 | 610 / 43 | 465504 |

Stream alone won. Race keeps the stream on during clips. It produced
20 extra wrong-size images at each scale. In a reverse-scale repeat it
again produced 20 wrong-size images per scale and only 11/19 distinct
complete updates at DPR 1/1.25. Smaller traffic can mean lost updates.
Verify takes a full shot after each clip without streaming. Even a
correct crop leaves the second mark stale until verification. Chrome
[changes viewport offset and view size for a clip](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1524-L1579)
even with captureBeyondViewport false. Keep clips out of motion capture.

### Driving the compositor

[HeadlessExperimental.beginFrame](https://github.com/chromium/chromium/blob/159.0.8154.59/headless/lib/browser/protocol/headless_handler.cc#L135-L153)
requires a controlled target and run-all-compositor-stages-before-draw.
[The callback](https://github.com/chromium/chromium/blob/159.0.8154.59/headless/lib/browser/headless_web_contents_impl.cc#L346-L371)
returns a damage bit without coordinates. Try one tick per input after
five warmup ticks, with a screenshot (begin) or a screencast (manual).

| DPR | Stream median / p95 ms | Manual | Begin |
|---|---:|---:|---:|
| 1 | 11.5 / 18.3 | 10.2 / 11.7 | 11.1 / 17.3 |
| 1.25 | 14.8 / 16.2 | 14.6 / 17.5 | 18.9 / 25.0 |

All three paths returned all 20 changes. Every begin screenshot reported
damage. In an earlier version a tick could overtake queued pointer input,
causing a 1500 ms mouse timeout. Use sendRaw only in this fixed viewport
probe. This does not solve scheduling autonomous animation, idle changes,
or concurrent viewport operations. No consistent advantage.

## Where the rectangle stops

Run `node scripts/e2e/viz-damage.mjs`. Compare the running browser's
/json/protocol with raw WebSocket JSON before casty parses it. Chrome
159 returned only data, metadata and sessionId on four frames. The
declared and observed metadata agreed on offsetTop, pageScaleFactor,
deviceWidth, deviceHeight, scrollOffsetX, scrollOffsetY, timestamp and
monotonicTimestamp. No hidden rectangle or capture counter was present.

1. Viz [copies the frame metadata into the delivery message](https://github.com/chromium/chromium/blob/159.0.8154.59/components/viz/service/frame_sinks/video_capture/frame_sink_video_capturer_impl.cc#L1597-L1601).
   The Mojo [capture fields](https://github.com/chromium/chromium/blob/159.0.8154.59/media/mojo/mojom/video_frame_metadata_mojom_traits.h#L48-L57)
   include the optional counter and update rectangle.
2. [DevToolsVideoConsumer](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/devtools_video_consumer.cc#L194-L197)
   forwards the metadata on the native VideoFrame.
3. [PageHandler](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2062-L2082)
   builds a separate, smaller object for the protocol before encoding.
   [The event sender](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2115-L2126)
   gets that object and the encoded bytes. No page JavaScript callback
   receives the native frame along that path.

Revisit if Chrome exposes both fields. A [counter gap invalidates the rectangle](https://github.com/chromium/chromium/blob/159.0.8154.59/media/base/video_frame_metadata.h#L55-L66).
Even consecutive frames can differ from casty's older full base. Track
all changes since that base or use the existing exact path. Reset on
navigation, reordered frames, missing data and changes in scale or size.
An idle preview rectangle cannot safely delimit a separate screenshot.
No runtime hook, browser fork or protocol proxy was added.

### Terminal sanity check

An isolated Xvfb 1440×990 display used llvmpipe, kitty 0.41.1 with
140×48 cells and the stock shm sender at 140×46. Precompute 50 RGB
1260×828 PNGs (None, zlib level 1) with a fixed gradient and a 135×126
marker at (30,24), RGB (4i,66,70) for i from 1 to 50. Poll the kitty
window pixel at (90,90) with XGetImage every 1 ms in a separate process.
After four warmups at 150 ms, space frames by 100 ms. All 46 markers
appeared. Median times from sendFrame to the write containing DA1, its
reply and first observed pixel were 9.2, 15.0 and 26.0 ms respectively.
This single synthetic run excludes Chrome and physical display scanout.
Do not substitute the DA1 reply for a presentation timestamp.

## Can a second consumer expose the capture rectangle?

Chrome 159's [WebRtcVideoTrackSource](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/platform/peerconnection/webrtc_video_track_source.cc#L309-L331)
reads capture.update_rect and capture.counter, checks continuity and
unions updates. It [crops and scales](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/platform/peerconnection/webrtc_video_track_source.cc#L432-L455)
the bounds and [passes them to native WebRTC](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/platform/peerconnection/webrtc_video_track_source.cc#L536-L562)
unless geometry changed. This is a consumer of the same metadata type.
Starting another capture does not subscribe to the DevTools consumer's
frames or counter.

The [encoded sender metadata](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/modules/peerconnection/rtc_encoded_video_frame.cc#L289-L356)
has no update rectangle. Neither do [WebCodecs metadata](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/modules/webcodecs/video_frame.cc#L1221-L1252)
or [video presentation callbacks](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/modules/video_rvfc/video_frame_callback_metadata.idl).

Probe on a loopback page with a 480×320 block canvas, body margin zero.
Enable LayerTree and PNG screencast with immediate ACK. Use captureStream(0)
with requestFrame, a MediaStreamTrackProcessor reader and a muted playing
video. Warm up with a 1×1 mark. Attach the track to two locally connected
peer connections (no ICE servers), enabling encodedInsertableStreams on
the sender. Pipe createEncodedStreams through a pass-through TransformStream
recording getMetadata() keys. After negotiation wait 450 ms. Draw black
53×27 rectangles at y=41, x=37,110,183. Request a frame each time, await
the reader and requestVideoFrameCallback, then wait 420 ms.

- Three screencast updates, three layer tree notifications with unchanged
  paint counts, no layerPainted events.
- All three VideoFrame objects exposed the full visibleRect and empty
  metadata. Presentation callbacks reported size and timing only.
- Two encoded VP8 frames observed before close. Metadata included frameId,
  dependencies, dimensions, RTP and codec information. No update bounds.

This probes the JS interfaces with synthetic content. It does not show
whether the canvas producer itself set native damage. The native-to-JS
field selection above is the reason to reject a second capture path.
