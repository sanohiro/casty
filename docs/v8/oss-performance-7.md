# Editing and drawing in web apps

Linux x64, Chrome Headless Shell 159.0.8154.59. The browser is real.
The terminal reports are synthetic. No physical IME, tablet, SSH
connection, native ARM64 or terminal presentation measurements.

## Japanese text and JavaScript completion

Baseline `8423e92`. Inspect monaco-editor 0.52.2 under
`esm/vs/editor/browser/controller/textAreaHandler.js` (649–706).
On this platform Monaco moves a one-pixel textarea to the visible
cursor. Its position already determines both clamped coordinates.
Skip the computed style, value read, newline scan and canvas measurement
for that size. Watch the field's style while waiting so delayed editor
layout can move the anchor without another input event. The ordinary
measurement path still handles larger fields.

Start Monaco as in [the editor check](../../test/README.md#monaco-editor).
Use font size 18, no minimap, a plaintext model containing six repeats
of 日本語の編集, and a cursor at line 1 column 15. Loop 1,000 calls of
nextCaret(null) within one Runtime.evaluate and time with performance.now.
Node 24 ABBA runs took 93.2/95.7 ms before and 2.3/2.1 ms after. Every
run returned [332, 0]. This measures the page-side lookup only.

With the screencast running, each version delivered all 70 Japanese
commits and ten newlines. The final IME anchor [80, 240] matched the
editor. One run per version, milliseconds.

| Node | First dot to suggestions | Ctrl+Space to suggestions | Model edit median / p95 |
|---|---:|---:|---:|
| 22.24.0 | 378 | 115 | 2 / 4 |
| 24.18.0 | 380 | 127 | 2 / 4 |
| 26.15.1 | 383 | 119 | 2 / 4 |

The first trigger includes language service initialization. The two
triggers exercise different states and are not a before/after comparison.
The completion key bindings are in the package's
`esm/vs/editor/contrib/suggest/browser/suggestController.js` (654–707).
With default word suggestions, repeating Japanese phrases made some
Enter presses accept a visible suggestion. All ten keydowns reached
the page. Disable word and automatic typing suggestions in the fixture
to isolate plain newlines, and test deliberate acceptance separately.
Leave application settings and key routing unchanged in casty.

### Filtering and accepting a suggestion

After 636d909, enable default suggestions until the newline trial.
Monaco 0.52.2 suggestModel.js (138–149, 292–299) refilters on model
changes outside composition and rechecks at composition end.
suggestController.js (689–706) accepts Tab with a focused suggestion.
Reopen the list, filter with `wi`, then send Tab immediately followed
by `; //日本語`. Check for `settings.width; //日本語` in the model.

Use the editor check in separate Node 24 processes, ABBA BAAB with
B passing `--direct-dot`. This bypasses input routing for both dots
but keeps the same CDP key phases, motion signal and screencast.
Measure from before submission, polling every 5 ms. First-dot median
379 ms in both paths. Second-dot median 123 ms (111–128) through
the queue and 114.5 ms (112–123) directly. Both include the language
service and browser. The direct trial awaits the key reply before
its first poll. Four observations per path with overlapping ranges
give little reason to bypass ordering guarantees in production.

Normal path medians for Ctrl+Space, filtering and the complete Tab
burst were 121, 12 and 22 ms. All eight trials and one normal run
each on Node 22 and 26 passed, including the Japanese text and caret.

## Canvas strokes and SVG drags

Compare 8423e92 and the drag change following 8c2fc14 using the
[drawing check](../../test/README.md#canvas-and-svg). Excalidraw 0.18.0
App.tsx (8585–8606) records distinct freehand positions. tldraw 3.15.3
Drawing.ts (75–90) also distinguishes mouse and pen input. A terminal
doesn't supply a pen's pressure or intermediate positions lost upstream.
Preserve one earlier real position in adjacent left drag reports with
matching modifiers and different arrival times. Submit it together with
the latest one on a single viewport. Await both before the release.
Blink can still combine them. Serial waits in exploratory runs delayed
release to about 47 ms. Pairing within the same millisecond doubled
commands for batches of eight for little gain (RMS 19.70 to 19.39 px).

Node 24.18.0, separate processes ABBA BAAB, median of four per version.
Each pair is baseline / candidate. CPU covers Node including measurement,
excluding Chrome. Bytes count serialized move parameters only. Time to
acknowledge release and the following key starts at the same stdin write.

| Reports/read | Page moves | RMS y error px | Release ms | Key ms | CPU ms | Move bytes | Frames / duration ms (before → after) |
|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 32.5 / 61 | 5.31 / 3.11 | 26.38 / 12.48 | 27.78 / 13.72 | 33.11 / 44.70 | 2598 / 6797 | 32 / 571 → 31 / 557 |
| 4 | 30 / 30 | 5.15 / 5.15 | 1.71 / 1.66 | 2.94 / 3.09 | 25.22 / 25.52 | 2400 / 2400 | 30 / 540 → 30 / 542 |
| 8 | 15 / 15 | 19.70 / 19.70 | 1.80 / 1.83 | 3.13 / 3.14 | 18.45 / 17.96 | 1200 / 1200 | 15 / 538 → 15 / 536 |

Keep the trade for stroke fidelity. At one report per read, 85 move
commands yielded 61 visible-to-script positions, at about 56 screencast
frames/s in both versions. Release depends on frame phase (15.5–29.8 ms
before and 2.0–17.5 ms after). No general latency or FPS guarantee.

## Visible typing in kitty

At a512ca1 run the actual CLI in kitty 0.41.1 on an isolated Linux x64
Xvfb screen (1100×800×24, software GL, kitty --config NONE, 1050×750,
9×18 cells, zoom 1.125, Node 24). Serve the same Monaco AMD build on
loopback with zero body margin, editor height 95vh, font size 20,
JavaScript defaults and minimap off. Use the settings declaration from
the editor check and a second line containing two slashes and a space.
Focus column 4. Send XTest key presses and releases to kitty after
two seconds. Record Date.now() on model changes, reporting asynchronously
after requestAnimationFrame. Compare with wall time just before XTest.
Use CASTY_TRACE_MOUSE=1 and in a disposable copy add a timestamp-only
trace at dispatchKey entry. No production keyboard tracing.

Alternate x and BackSpace for 42 events, waiting for the glyph to appear
or disappear plus 46–62 ms before the next event. Sample XGetImage every
~1.5 ms at (142,61), 11×16, checking for more than six dark pixels.
Discard the first pair. In two inline runs median cumulative milliseconds
were 0–1 at dispatch, 2–3 at model change, 4 at the animation callback,
16 at frame-sent, 25 at frame-ack and 43 at visible change. The ACK
does not certify presentation. A separate page marker updated in a
later animation callback can introduce an extra frame.

Type 40 consecutive x characters at fixed intervals. Verify all model
prefixes and sample the green glyphs directly, using the final screenshot
to calibrate spacing (x = round(142 + 13.54 × index), 10×16, green
exceeds blue by 30 on more than six pixels). Include the first key.
One run per row, milliseconds. All 40 positions appeared in each run.

| Interval | Transport | kitty | Model median | Visible median / p95 |
|---:|---|---|---:|---:|
| 85 | inline | default | 3 | 43 / 45 |
| 40 | inline | default | 10 | 57 / 68 |
| 85 | inline | input_delay=0 | 3 | 40 / 42 |
| 85 | shm | default | 2 | 43 / 45 |

Inline used a local PTY without network delay. Xvfb presentation excludes
physical scanout. In the alternating test repaint_delay=2 alone still
gave 43 ms. input_delay=0 gave 40 ms even with default repaint settings.
kitty options/definition.py (892–924) notes CPU and flicker tradeoffs.
Keep user settings and casty thresholds unchanged. These results do
not establish a benefit from switching transport for small text edits.

### Sending the IME cursor with the glyph

Repeat the visible typing experiment above on 5ace2a3. Use the same
page and XTest driver, with frame tracing and no dispatch instrumentation.
[kitty's parser](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/vt-parser.c#L1456-L1469)
batches input. Its [main loop](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/child-monitor.c#L1280-L1292)
can render after parsing an isolated cursor write, before the glyph
arrives. [Chromium](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2099-L2124)
encodes screencast images asynchronously. Suppressing standalone page
cursor writes as a diagnostic reduced the 85 ms interval median from
43 to 38 ms, but could strand an IME candidate when no frame follows.

Instead let a frame carry the latest same-row position. Send separately
after 16 ms if no frame starts output. Further moves do not restart
that timer. Leave the first position, row changes, tint changes, visible
cursor, normal layer, tmux and other terminals alone. This can delay the
terminal's IME anchor by one frame. No actual OS composition was tested.

Each cell below is the median and p95 in ms for 40 visible glyphs per
run, including startup of motion. Inline ran candidate, baseline,
baseline, candidate at both intervals. Shared memory reversed that order.
All 480 model prefixes and glyph positions passed.

| Transport | Interval ms | Baseline runs | Candidate runs |
|---|---:|---|---|
| inline | 85 | 43/45, 43/44 | 37/40, 37/39 |
| inline | 40 | 56.5/68, 54/65 | 53/67, 48.5/64 |
| shm | 85 | 43/45, 43/44 | 36/39, 36/38 |

The fast run shows greater variance. Keep the change scoped to kitty.
This measures presentation latency on Xvfb. It does not measure CPU
savings or establish an improvement on a physical display.

### IME moves across terminals

Follow-up to 34e06d6. Replace the kitty-only check with the active
image layer. In background mode coalesce same-row moves with a frame,
retaining the 16 ms fallback. In normal mode each page position maps
to the same URL cell. Skip the redundant standalone write, retaining
the restoration after every frame. Invalidate the row when changing
layers moves the anchor. With tmux keep the cursor outside passthrough.

[Ghostty queues rendering on PTY output](https://github.com/ghostty-org/ghostty/blob/v1.4.0/src/termio/Termio.zig#L705-L721).
In bcon (checkout 2f7e3cc, src/main.rs near line 5719), a cursor move
can itself request a redraw when preedit or candidate state is present.
The following synthetic input does not exercise OS composition.

Use the Linux QEMU environment from test/README.md with the existing
bcon apps and desktop overlays, KVM, 1024×768, Chromium Headless Shell
156.0.8078.149 and shm. Use compare.upload for all four terminals and
serve the visible typing fixture above in images/index.html with the
Monaco min/vs directory at images/vs. Start casty from the guest worker.
After four seconds calibrate the glyph using the difference in green
pixels (green minus red over 45) in the second line before and after
an x. Send QMP x and BackSpace alternately with 15 ms holds. Poll QMP
screendump until the green pixel count inside the glyph box crosses
the midpoint between empty and filled. Fail after one second.

Compare ABBA in one session, switching only the same-line branch in
a disposable checkout between blocks. First run 34 events per block,
waiting 43–59 ms after visibility. This showed little median difference
except on Rio (48 to 43 ms with deferred writes). Repeat at 123 ms
intervals for 50 events per block, testing suppression on Rio instead.
Exclude the first pair of each block for latency. Report pooled median
and nearest rank p95 of 96 events per condition, in ms. CPU seconds
are the sum of terminal process user and system ticks over both full
blocks, divided by 100. All glyph transitions passed and final screen
captures matched byte for byte within each terminal.

| Terminal | Median before / after | p95 before / after | CPU s before / after |
|---|---:|---:|---:|
| Ghostty 1.4.0 | 70.2 / 71.7 | 82.0 / 80.3 | 13.25 / 11.65 |
| WezTerm 20240203 | 65.4 / 64.8 | 84.5 / 71.3 | 9.25 / 8.93 |
| bcon 1.12.0 | 33.5 / 33.6 | 38.7 / 38.3 | 1.88 / 1.84 |
| Rio 0.5.32 | 49.1 / 44.5 | 53.9 / 48.0 | 4.49 / 2.31 |

Keep the common behavior for lower output overhead. Ghostty traded
a slightly higher median for lower terminal CPU. Small differences in
these virtual displays may be scheduling noise. No physical monitor,
iTerm2, remote SSH link or candidate-window timing was measured.

Separately repeat the 40-character Xvfb test above in kitty 0.41.1
with tmux 3.7c, status off and allow-passthrough on. With 85 ms
spacing and shm, ABBA medians were 45, 38, 38, 45 ms. The pane cursor
moved from (15, 2) to (16, 2) and back on x and BackSpace. A final
run of the integrated code gave 40 ms and identical terminal pixels.

## Page hints and the first nonblank frame

Starting at 8e2f533, run `node scripts/e2e/damage.mjs`. On Chrome
159.0.8154.59 with Node 22, 24 and 26 the six final images matched
pixel for pixel with and without the isolated-world observer. Compare
the first and last PNG for each action. Count changed pixels outside
the reported CSS rectangles at DPR 1.

| Action | Changed | Missed | Missed with previous rectangles |
|---|---:|---:|---:|
| Color | 2400 | 0 | 0 |
| Move | 4800 | 2400 | 0 |
| Inner scroll | 1800 | 0 | 0 |
| Canvas | 1000 | 1000 | 1000 |
| Opacity animation | 2400 | 2400 | 2400 |
| Removal | 2400 | 2400 | 0 |

An isolated world after load can return coordinates through a pending
Runtime.evaluate promise. No Runtime.enable is needed. History only
works when the element has been measured before. Canvas and compositor
updates can have no DOM mutations. Page lifecycle events can signal first
contentful paint on a Page-enabled session. On the Monaco fixture one
notification arrived 1 ms after the first content frame. There is no
damage rectangle in [Chrome's screencast metadata](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L173-L204).
Keep this observer in the test only. Never skip pixels or frames based
on a missing hint.

### Blank PNG base

Repeat the kitty Xvfb typing trial above on Node 24, with a 40vh editor,
a blank 850×300 canvas below and a local inline PTY. The first full
1044×720 PNG can be solid white. In that case one overlay kept sending
the top 116×16 cells of the editor with each key. When a single crop
costs more bytes than the entire solid base, send the new full PNG and
let the usual full-frame retry behavior apply. Check uniform RGB and
all scanlines exactly for both None and Up. Leave small crops and
multiple independent regions eligible. The first update can cost more
if there is no further activity.

Candidate, baseline, baseline, candidate in fresh processes. Count
Base64 payload during 40 keys plus 250 ms, excluding startup. Both
final editor strips (840×86 below y=24) matched the baseline.

| Interval | Payload before / after | Median key to visible ms before / after |
|---|---:|---|
| 85 ms | 947592 / 202628 | 39, 39.5 / 37, 37 |
| 40 ms | 923576 / 196068 | 54, 54.5 / 50.5, 54 |

At 40 ms, continuously translate a synthetic 850×300 canvas by one CSS
pixel per 4 ms via requestAnimationFrame. Median 99, 104 / 98, 101 ms,
99–100 / 97–99 frames sent, 26.9–27.2 / 26.4–26.9 MB. No clear gain
under load. One inline frame in flight reduced output to 86 frames
in an exploratory run. Starting synchronized output before every inline
comparison gave 51.5 ms for fast typing. Neither change was adopted.

Replaying one startup and typing sequence directly to the worker
without sender backoff gave more modest savings. Seed the second blank
frame, then compare the next 51 PNGs at 116×40 cells in order, one
warmup and five timed passes per process, ABBA. Per pass, Base64
1181944 → 1061484 bytes, wall 64.5–65.6 → 63.6–64.6 ms, process CPU
69–71 → 75–76 ms. Retain for output savings only. No native ARM64
measurement or terminal-independent latency claim.

## Follow-up research on real-time page hints

Deferred to a dedicated research branch. Start from the
[page observer experiment](#page-hints-and-the-first-nonblank-frame)
(`7bbe395`). The Monaco transfer savings above came from replacing a
solid PNG base. The observer has no measured speedup yet. The separate
[Viz trace](../../test/README.md#viz-damage-over-cdp) (`b25168f`) delivered
rectangles only after tracing ended in our tests.

1. Run the observer alongside normal capture without changing output.
   Timestamp input, hint arrival and PNG arrival on the same Node clock.
   Match by controlled action and verified pixels, allowing multiple or
   missing notifications. Report lead time, late hints, missed pixels and
   excess area. Include Monaco typing, completion popups, Japanese IME
   commits, caret blinking, scrolling, SVG edits, Canvas and CSS animation.
2. If hints arrive early enough, try comparing hinted regions first while
   checking all remaining pixels. Profile the worker to see how much
   comparison time can actually be saved.
3. Separately test clipped `Page.captureScreenshot` calls. Include capture
   latency, interference with screencasting and the cost of full verification.
   Reject a path that can leave stale pixels outside the clip.

Use stock Chrome and plain JS without `Runtime.enable` or site-specific
hooks. Keep the current capture path working with the observer disabled,
delayed or missing. Test dropped frames, navigation and changes of scale
against full-resolution references. Require exact output and a repeatable
benefit before adoption. Compare input latency (median and p95), frame
rate, Chrome and Node CPU, CDP bytes and terminal bytes separately.

## IME anchors during layout and scrolling

Monaco 0.52.2 updates the textarea position with inline styles in
`esm/vs/editor/browser/controller/textAreaHandler.js` (708–728).
A synthetic one-pixel textarea moving from x=134 to -100 and back to
160 without scrolling timed out after 1500 ms on 73ed174. Keep the
style watch when the box leaves the viewport. With ff2f71b the anchor
went through [-1, -1] and returned to [160, 24]. This fixture isolates
the movement and does not establish that Monaco itself triggers the bug.

For native fields, compare Monaco's per-window font measurement cache in
`esm/vs/editor/browser/config/fontMeasurements.js` (34–45, 71–74).
Reuse a detached 2D context only within one pending caret watch. Reset
the font to the canvas default before applying the current font in case
the assignment is ignored. Measure text each time. The headless test
changes the font from 12 to 24 px and compares against a fresh read.

Linux x64, Node 24.18.0, Headless Shell 159.0.8154.59. Set
`CASTY_TEST_HEADLESS_SHELL` and run
`node scripts/v8/caret.mjs /path/to/ff2f71b . 4`. Four alternating pairs
of 60 synthetic scroll events, median page ScriptDuration in µs per
event. All boundary coordinates and final positions matched.

| Field | Fresh context | Reused during watch |
|---|---:|---:|
| Visible input | 111.2 | 40.0 |
| Input above viewport | 19.0 | 19.8 |
| Multiline textarea above viewport | 26.1 | 24.7 |
| Input below viewport | 28.9 | 28.5 |

Separately profile scrollBatch with 300 events on a visible absolute
input at top 100 px containing hello, selection at the end. CDP Profiler
at 100 µs sampled getContext 52 times before reuse and measureText
41 times. After reuse measureText had two samples and getContext was
outside the top ten. This targets repeated checks while the anchor stays
put. One-pixel editor fields skip canvas measurement. No terminal latency,
physical IME or ARM64 performance claim.

### Rechecking the caret sooner

At c595ac3 repeat the Monaco trial on Node 24 in fresh processes, ABBA,
changing only the watchCaret delay from 32 to 16 ms in a disposable
copy. Wait 150 ms after clearing the editor. During the 80 edits at
17 ms spacing and 150 ms settling time, count Runtime.evaluate expressions
containing function nextCaret and their UTF-8 bytes before JSON encoding.
Timestamp the watch callback with Date.now(). For each Enter use the
first subsequent report at the new row (y = 24 × newline count), even
if a later key has already moved the column.

| Delay | Evaluations per run | Expression bytes | New row median / p95 ms |
|---|---:|---:|---:|
| 32 ms | 42 | 192748–192749 | 21 / 38 |
| 16 ms | 78 | 357965 | 16 / 23 |

All 20 rows per condition appeared. These are Node callbacks, not visible
candidate windows. Model edits stayed at 2 ms median and 3 ms p95.
Keep 32 ms. The small sample suggests faster row tracking at the cost
of 86% more evaluations and expression bytes. Terminal presentation
and IME behavior during composition remain unmeasured.

### Focus changes without a window event

On abcbb72, a focused input becoming read-only and an open shadow
root containing two inputs both timed out in the new headless tests.
Watch the focused control's readonly and type attributes and register
listeners along its open shadow path. Run `node --test test/headless.test.js`
with CASTY_TEST_HEADLESS_SHELL set. Verify restoration after unlocking
and switching from button to text, a focus change inside the component,
a 10 px nested scroll and a selection change.

Linux x64, Node 24.18.0, Chrome Headless Shell 159.0.8154.59. Repeat
the caret comparison above against abcbb72. Visible input script time
was 40.8 → 41.7 µs per event. Below-viewport input rose from 31.1 to
34.7 µs. The nextCaret function sent per watch grew from 4577 to
5501 UTF-8 bytes. Retain for correctness. In four fresh Monaco processes
(ABBA after the full suite), all 80 model updates arrived per run with
2 ms median and 3 ms p95 in both versions. These checks exercise anchor
coordinates and committed text, not OS candidate windows or closed roots.

## Caret traffic, input bursts and editor frame replay

Linux x64, Headless Shell 159.0.8154.59, Node 24.18.0, Monaco 0.52.2.
Start at 2cc6811. Changes c167f0d and 7d5b098. The timing trials below
use separate processes unless replaying one fixed sequence. No terminal
emulator, OS IME, physical trackpad, SSH or ARM64 timing in this round.

### Reusing a function handle

[Puppeteer uses object IDs with Runtime.callFunctionOn](https://github.com/puppeteer/puppeteer/blob/main/packages/puppeteer-core/src/cdp/ExecutionContext.ts#L450-L470).
Evaluate the caret function once per watch, call it with the previous
coordinates, release the handle on exit and fall back to evaluating the
full expression if reuse fails. No page property or Runtime.enable.
The first watch costs an extra round trip and returns a function description.

Repeat the [editor check](../../test/README.md#monaco-editor) with the
baseline ime.js (A), reuse (B) and reuse with a 16 ms wait when a field
has a position and 32 ms otherwise (C). Run ABCCBA then CBBC. The first
six runs precede the textarea optimization. Count UTF-8 JSON bytes for
method and params during the 80-edit burst, excluding initial registration,
CDP envelopes and replies. Pool ten newline callbacks per run.

| Watch | Calls per run | Request bytes | Row median / p95 ms |
|---|---:|---:|---:|
| A | 41 | 235265–235266 | 20 / 22 |
| B | 41–42 | 8781–8997 | 20 / 32 |
| C | 78–80 | 16637–16984 | 14.5 / 23 |

All rows arrived. Keep reuse at 32 ms. The smaller request does not
prove faster callbacks. C almost doubled calls and position updates
relative to B. Recheck the tail and actual candidate placement on a
terminal before changing the wait.

Run `node scripts/v8/caret.mjs /path/to/2cc6811 . 4` with the updated
script. In the visible 16,384-line textarea with the caret below the
box, median ScriptDuration per event fell from 445.6 to 211.8 µs.
When scrolled to the end it went from 449.2 to 441.2 µs. Ordinary
visible input went from 42.6 to 44.6 µs. Stop counting lines once
the coordinate is clamped and locate the final newline for x. Caching
the previous text instead also helped in a 36-event pilot (453 to
223 µs) but would retain a potentially large field value. All tested
coordinates matched.

### Queued input

[Sunshine tracks held key identity](https://github.com/LizardByte/Sunshine/blob/master/src/input.cpp#L166-L198)
and [batches scroll packets](https://github.com/LizardByte/Sunshine/blob/master/src/input.cpp#L1947-L1984).
Check the actual quantity represented by each terminal packet. A vertical
SGR release has no displacement. In line mode, a down press and release,
a queued up press followed by a down release, then a standalone release
gave +40, +20, +20 px. Ignore releases before queue merging to get
+20, −20. Run test/input-transitions.test.js and test/headless.test.js.
The real Chrome textarea also received 32 overlapping a/b chords with
one a repeat each, all 160 key phases in order and exactly 96 characters.
Keep keyboard ordering unchanged.

Repeat the [drawing check](../../test/README.md#canvas-and-svg) ABBA for
each batch size. In B allow the first queued left drag point as via even
at the same timestamp. All endpoints, releases and following keys passed.
With four reports per read, A sent 30–32 moves (5.15 px RMS error) and
B sent 60 (4.69–5.10 px). With eight, A sent 15–16 (19.28–19.70 px)
and B sent 30 (19.08–19.42 px). Single-report runs delivered 61 moves
in both paths. Keep the distinct-time rule.

### Congested full frames

[Moonlight drops old queued frames before presentation](https://github.com/moonlight-stream/moonlight-qt/blob/292c58a594c5f34047c8dc3238b79607f07cde96/app/streaming/video/ffmpeg-renderers/pacer/pacer.cpp#L409-L463).
Replay through sendFrame at the recorded arrival times. Compare two
inline frames in flight to one, retaining the latest pending frame in both.

In the editor check clear the model after accepting the completion.
Overlay a 1000×280 canvas at y=300. Use opaque RGB noise (seed 1,
multiply by 16807 modulo 2^32 and take the high byte per channel).
On each animation frame translate left by floor(time / 4) modulo 200 px.
Set a 16 px square at the origin to RGB(model length, 0, 0) on each
model change. After 400 ms send 40 x keys 40 ms apart and collect
220 ms more. Decode pixel (5,5) after recording. First observed length
at least the target measures progress, including skipped intermediate
states. The marker is not proof of glyph presentation.

One trace gave 110 PNGs, 100668020 Base64 bytes, key to CDP marker
31.1 / 38.9 ms median / p95. Use a 100×30 grid, CASTY_PARTIAL=0 and
a synthetic serial receiver taking 25 ms per write. Schedule DA1 after
service plus the extra delay. Check the second Base64 chunk against the
latest pending frame and the final length against 40.

| Extra delay | In flight | Writes | Wire bytes | Simulated completion median / p95 ms |
|---:|---:|---:|---:|---:|
| 0 ms | 2 | 75 | 68790678 | 94.7 / 107.5 |
| 0 ms | 1 | 74 | 67874755 | 71.0 / 82.5 |
| 50 ms | 2 | 50 | 45860623 | 77.0 / 103.1 |
| 50 ms | 1 | 26 | 23847752 | 96.1 / 126.9 |

Keep two. The local simulation gain reversed on a longer link.

### Base refresh and suggestion crops

Repeat without the marker or canvas. Wait 180 ms before the warm dot,
160 ms after opening the popup and after filtering, 180 ms after
acceptance and 400 ms after clearing. Seed the PNG worker with the last
image before each phase. Replay in order at 100×30 cells, inline, with
no sender backoff. Reconstruct each update against its full base and
compare every RGB pixel. All eight suggestion frames and 40 typing
frames matched. Count Base64 payload only.

The typing run used 92700 bytes. Forcing a full image after every 8,
16 or 32 patches cost 110144, 95132 or 94964 bytes. Keep the existing
base policy. Popup crops reached 59×3 cells and totaled 41304 bytes.
After reviewing [FreeRDP's band unions](https://github.com/FreeRDP/FreeRDP/blob/master/libfreerdp/codec/region.c#L404-L460),
check the placement count first. Each popup update already had one
crop. Try zlib levels 1, 3, 6, 6, 3, 1 in fresh workers with two warmups
and ten timed passes. Level 3 took 40396 bytes and 4.84–5.10 ms wall
per popup sequence versus 4.88–4.93 ms at level 1. Level 6 took 37248
bytes and 6.25–6.29 ms, process CPU 9.26–9.46 vs 6.74–8.09 ms.
Keep level 1 pending broader transport and CPU measurements.

## Reusing document watches and testing one-shot calls

Baseline 507e6c0, retained watches 8de8239. Linux x64, Node 24.18.0,
Chrome Headless Shell 159.0.8154.59. Earlier [title-only replies](ui.md)
omitted the unchanged icon but the next request sent it back to Chrome.
Use a CDP object with the reader and previous value, keeping a local copy
for fallback. No global or extra session domain is needed.

Run `node scripts/v8/tab-watch.mjs` on the managed shell. Compare direct
and retained readers in ABBA order for 100 successive title edits per
block. Both wait for the edit and the pending notification. Exclude the
UI throttle. Count UTF-8 JSON method and params for the watch only, not
the test edits, replies, cleanup, session envelopes or terminal output.
Setup through the first read grew from 1800 to 2119 bytes and adds one
round trip. The table excludes setup. Times are the two run medians.

| Icon URL characters | Direct bytes | Retained bytes | Direct µs | Retained µs |
|---:|---:|---:|---:|---:|
| 0 | 182889–182890 | 18000 | 864–1077 | 831–834 |
| 38 | 186689–186690 | 18000 | 827–1070 | 795–805 |
| 65536 | 6736489–6736490 | 18000 | 2018–2110 | 805–811 |

Node CPU for the largest fixture fell from 68–70 to 16–17 ms per
100 updates. Ordinary short URLs had overlapping CPU ranges. On the
Monaco fixture 42 requests took 7560 bytes, previously about 9 KB.
Exercise title changes, icon replacement and removal, document.open(),
pagehide and fallback after handle loss with the headless and tab tests.

For the following prototypes pre-register `({read: ...})` in a disposable
page and invoke it via Runtime.callFunctionOn with arguments by value.
Compare direct, retained, retained, direct. Include registration bytes
but exclude its latency. Use an 800×600 viewport and a width-fitting div
with two occurrences of alphabet.

* Alternate 24 horizontal edge checks at (40,30) with trusted ±40 px
  wheels. Send the probe before dispatch and require all 24 true results.
  Probe requests fell from 50700 to 8219 bytes, but both paths took
  about 33.3 ms median. Keep the existing synchronous submission order.
  Waiting for registration at gesture start risks missing the first event.
* Cycle through the eight prefixes of alphabet 20 times with step zero.
  All 160 searches succeeded. Requests fell from 162800 to 38011 bytes,
  medians 0.70–0.73 vs 0.70–0.74 ms. Keep direct calls. Instead fix the
  search lifetime in e3b1d7f. Hold the origin reply while navigating,
  replacing the document or canceling and reopening search. Previously
  the delayed query ran in the new document. The transition test also
  verifies that Enter preserves a queued match and Ctrl+G restores once.

### Frame equality controls

In the combined frame replay, the identity fixture reused the content
of the preceding equal-string fixture. Browser deduplication retained
the old reference. The identity case therefore compared distinct strings
on every iteration. Give it different content (834960a). This fixes
the benchmark only. The isolated identity case was already independent.

On the same Node and CPU, run `node scripts/v8/frames.mjs . all 384
1249588 browser` and repeat with pending. In a disposable copy replace
the 24-character suffix check with charCodeAt comparisons at length
minus 19 and minus 20, keeping full equality on a match. ABBA, mean
process CPU µs per frame across two processes per path. For a change at
length minus 20 the browser went from 4.14 to 4.55 and pending from
119.29 to 125.07. The pending transition mix went from 80.33 to 80.78.
Do not adopt. No terminal presentation or ARM64 results in this round.

## Chrome's last pending paint

Baseline 5dcc089, Linux x64, Node 24.18.0, Chrome Headless Shell
159.0.8154.59. [PageHandler defaults to three slots](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1663-L1671).
With sendLastFrame, [capture replaces a pending bitmap](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2033-L2100)
and [an ACK can start encoding it](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1907-L1913).
No damage rectangle is needed. Keep the quiet-stream recovery for
other dropped paints and shells that ignore the optional field.

Use the current script with a baseline checkout or the current tree.
Set CASTY_TEST_HEADLESS_SHELL to the shell executable.

```sh
for mode in saturated saturated-detect hidden hidden-input hidden-timer normal refresh late pause
do
  node scripts/v8/capture-schedule.mjs . "$mode" png
done
```

Hold ACKs from startup through seven paints 85 ms apart. Release all
three and allow 250 ms with no further page changes. Compare the last
displayed PNG to a fresh screenshot after stopping capture. The baseline
failed in both motion and detection. Both passed with sendLastFrame.
Motion delivered four frames with zero screenshot calls. A direct CDP
control with five paints 90 ms apart also missed the final PNG at both
one and three slots without retention and matched at both depths with it.

### Hidden animation

Keeping ACKs outstanding still incurs bitmap work. Suspend a busy hidden
stream at the existing 250 ms check. The hidden case animates for 1.2 s,
paints a final solid band, waits 50 ms and requests an exact redraw.
Measure the whole 1.86 s run including startup of the stream and 450 ms
after resume. Two runs per variant in reverse order on the second pass.
The middle variant sets both sendLastFrame options on the baseline.

| Variant | Chrome CPU ms | Node CPU ms | Cast frames | Cast Base64 MB | First changed frame after redraw ms |
|---|---:|---:|---:|---:|---:|
| Baseline | 720 / 830 | 24 / 34 | 7 / 8 | 3.82 / 3.84 | 56 / 62 |
| Retain only | 1010 / 980 | 31 / 26 | 8 / 7 | 3.84 / 3.82 | 57 / 46 |
| Retain and suspend | 380 / 390 | 25 / 23 | 7 / 7 | 3.82 / 3.82 | 54 / 56 |

All six delivered the exact final PNG and two screenshots (1.91 MB
Base64 total). Separate input and timer resumes delivered it without
a screenshot. First changed frames took 26 and 79 ms in those runs.
These are callbacks in casty. The terminal is outside this benchmark.

### Terminal and Chrome queue depth

Following the Moonlight queue experiment above, measure a local PTY
through kitty 0.41.1, default settings, X11 software rendering on Xvfb
1100×800, initial window 1050×750. Use the same noise generator with
a 1000×310 canvas and translation modulo 100 below a 72 px square.
Increment its red channel by four on each x keydown, green 215, blue 89.
Start about 1.05 s after the first frame. Send 40 XTest keys 40 ms apart.
Poll pixel (34,49) with XGetImage about every 1.35 ms. Count the first
visible counter at or above each target. All runs reached 40. Exclude
a run overlapping the full test suite. These small samples exclude SSH,
physical scanout and IME composition.

Continuous animation over inline gave 138–148 ms median key to pixel
and 50–51 sends in 1.6 s. One outstanding terminal query gave 152–159 ms
and 34–35 sends. Keep two. Stop animation on key 40 and vary Chrome
instead. Defaults gave 142–146 ms and 50–52 sends. One Chrome slot gave
119 ms and 43 sends but failed the direct final-paint check. Adding
retention to that slot gave 140 ms and 49–52 sends. Retention at default
depth gave 145–147 ms and 49–52 sends. Keep Chrome's default depth.
With a static canvas, baseline and retention gave 61 ms median inline.
With continuous animation over shm a single pair gave 114 and 119 ms.
There is no demonstrated general input latency win.

### Spacing in native IME anchors

At 95a8ee3 on Linux x64, Chrome Headless Shell 159.0.8154.59, Node
24.18.0, follow [textarea-caret-position's spacing properties](https://github.com/component/textarea-caret-position/blob/master/index.js#L37-L45).
Use the detached context already measuring the text. Reset both properties
for normal spacing. Run test/headless.test.js with CASTY_TEST_HEADLESS_SHELL.

In a separate 800×600 page, place the same input and textarea at (40,50)
with 20 px monospace, no padding or border and white-space pre. Compare
the anchor after abc 日本語 def with the right edge after select(), styling
both selection colors lime and sampling the PNG at y=60. Letter spacing
0, 4 and −1 px crossed with word spacing 0 and 10 px gave edges 196,
216, 240, 260, 185 and 205 for each control. The old estimate stayed
at 196. All twelve new estimates matched. This checks horizontal position
on one line. Wrapping, complex scripts and OS candidate placement remain
outside this test.

Keep the last applied font and spacing within the pending watch, without
retaining any text. Run scripts/v8/caret.mjs on the visible input row
alone, alternating order with 60 synthetic scroll events per sample.
Median Chrome ScriptDuration per event was 44.3 µs writing every time
and 39.3 µs with reuse (ten pairs). Against 95a8ee3 it was 41.3 to
38.7 µs (eight pairs). No end-to-end latency claim.

### Drag sampling under bursty reads

[Excalidraw stores distinct freehand points](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/components/App.tsx#L9578-L9602).
Repeat scripts/e2e/drawing.mjs at 95a8ee3, ABBA for each batch. Keep
report 2 for four reports and report 4 for eight as the extra point.
Parallel CDP commands for eight reports gave 16–17 delivered moves from
30 commands vs 15 from 15. RMS error remained 17.82–19.64 px vs 19.70.
Waiting for the first reply before sending the endpoint delivered all
30 and reduced RMS to 5.15 px. With single reports this same serialization
cut 60–61 delivered moves to 33–34 and increased the following key reply
from 3.8–4.8 to 34–55 ms. Restricting the extra wait to idle eight-report
reads at least 30 ms apart helped the 32 ms case but required a cadence
guess. With reports 1 ms apart instead of 4, one trial had 64 px RMS
vs 45. Keep production ordering and thresholds unchanged.

### Replies left over from a hidden animation

At 032c54a, [stop clears the pending frame](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1896-L1913)
and [start resets the count and replaces the session ID](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1663-L1671).
Skip the held ACKs only after a successful stop. Preserve the normal
drain for a lone frame, a rejected stop and input during the stop.

Run the three hidden modes of capture-schedule.mjs above in ABBA order
on Linux x64, Node 24.18.0 and Chrome 159.0.8154.59. The baseline browser
code is identical to 95a8ee3. Each baseline run sent three ACKs between
stop and restart. Each changed run sent zero. All twelve final PNGs
matched. First changed callback in ms, two runs per case.

| Resume | Baseline | Skip retired ACKs |
|---|---:|---:|
| Input | 46.9 / 30.0 | 28.4 / 25.8 |
| Redraw | 56.3 / 48.0 | 48.3 / 55.4 |
| Timer | 56.7 / 74.8 | 55.1 / 61.6 |

This removes three CDP round trips issued in parallel. The small sample
does not establish an improvement in visible latency. A separate Monaco
0.52.2 run with scripts/e2e/editor.mjs delivered 70 Japanese commits and
ten newlines. Model change median was 2 ms, p95 3 ms. Filtering and
accepting the completion took 12 and 27 ms. No physical IME was involved.

### Class changes on the editor anchor

At 21aea88 a one-pixel textarea moved from x=50 to 190 by a class
change. The pending read timed out at 500 ms even though a fresh read
returned 190. Add class to the existing attribute filter for the focused
one-pixel editor control. The headless regression also moves it by a CSS
transform after an offscreen round trip.

Watching style and class on every native field also caught a 64 px
spacing change without input or scroll. To check the cost, use the
scrollBatch loop in scripts/v8/caret.mjs with 60 alternating red and blue
inline background writes instead of the 60 scroll events. Keep the final
scroll event, run three pairs and measure Chrome ScriptDuration. Median
µs per write rose from 5 to 22 for a short input and from 18 to 215
for the visible 16,384-line textarea scrolled to its end. Reject this
broader watch. In regular fields a CSS-only change can still leave a
stale anchor until the next input, selection, resize or scroll event.

## Retaining visible crops on large pages

At ca229bc the previous-frame limit also suppressed exact matching of
small visible crops. Separate the existing 512 KiB full-frame and 64 KiB
crop limits. As in [Selkies](https://github.com/selkies-project/selkies/blob/2497a1a19f942e3e357390ddc7ace81c5c19d17d/web/selkies-web-core/lib/still-overlay.ts#L107-L163),
check every encoded byte as well as dimensions. Keep the placement only
at the same origin. The Worker still compares and encodes every crop.

Repeat [the two-band fixture](oss-performance-4.md#keeping-a-visible-crop-when-its-index-changes)
at 800×200 on an 80×10 grid with 16 warmups and 96 timed updates in ABBA
order, Node 24.18.0 Linux x64, CPUs 6 and 8. Count stdout bytes and read
each file or shm payload synchronously before the simulated ACK. The pair
consists of stationary noise and a small moving solid block. Use a fresh
process per trial. Times are process CPU and elapsed ms, including the
reader, with a simulated clock for scheduling. No terminal or link delay.

| Transport | Images | Wire bytes | Local PNG bytes | CPU ms | Wall ms |
|---|---:|---:|---:|---:|---:|
| Inline | 192 → 96 | 1728672 → 17280 | — | 66–70 → 62–64 | 59–64 → 56–59 |
| File | 192 → 96 | 22320 → 11280 | 1283424 → 7776 | 76–81 → 71–72 | 71–75 → 65–67 |
| shm | 192 → 96 | 23856 → 12048 | 1283424 → 7776 | 77 → 71 | 70–71 → 65–66 |

Wire counts stayed equal with both bands changing, the small block
alone and the original 400×200 case. In a separate Worker profile of
700 baseline updates at 100 µs intervals, three zlib writeSync sites
had 546, 484 and 49 samples. A separate main process profile was mostly
idle during playback. This change targets redundant output.
Run test/kitty.test.js. Also reconstruct 37 frames per transport using
noisePng seed 43, first the base then two passes over masks
1,3,1,3,7,6,2,6,2,4,5,4,7,1,5,0,6,5. XOR 30,660,30 bytes on rows
0–19,80–99,160–179 by 8,5,3 respectively when bits 0,1,2 are set.
Apply each transmit and placement deletion by ID. All 5,920,000 pixels
per transport matched the corresponding full PNG.

### Keeping the last visible crop

At aede2f2 repeat the same ABBA run, omitting the moving block on
odd frames. One surviving crop previously forced the stationary band
to be resent on both transitions. Reuse its original slot and only
retire the disappearing block. For direct shm check the image is no
longer visible before re-placing it. Restoring an image in slot 2 or
3 must leave slot 1 free.

| Transport | Images | Wire bytes | Local PNG bytes | CPU ms | Wall ms |
|---|---:|---:|---:|---:|---:|
| Inline | 144 → 48 | 1720080 → 8688 | — | 62–65 → 57–64 | 55–59 → 53–58 |
| File | 144 → 48 | 16800 → 5760 | 1279488 → 3840 | 73–80 → 63–66 | 67–74 → 58–61 |
| shm | 144 → 48 | 17952 → 6144 | 1279488 → 3840 | 71–77 → 65–66 | 66–68 → 60 |

Replay the 37 masks at both widths on all three transports, including
successful placement replies on shm. Each run used 26 transmits, down
from 49 in the 800 px control. All 26,640,000 pixels matched. The Kitty
suite also checks a missing placement reply restores the complete PNG.
The fixture favors a large stationary patch. These reductions in traffic
do not predict a general speedup for drawing or typing.

### Avoiding a repeated deflate

At 1e4b7f1, retaining a placement still compresses its pixels on each
comparison. Store one filtered crop plus its zlib stream in a dedicated
allocation of at most 65536 bytes on the decoded base. Try the largest
rectangle of a multi-crop frame. Compare the entire input including
reconstructed top row before reuse. The PNG header and placement can
change independently. Never transfer either cached view.

Use the initPage fixture in scripts/v8/capture-schedule.mjs at 1280×720
and grid 128×30. Capture a fast PNG base. For i=1 through 8 copy the
240×48 canvas region at (0,0) to (400,408), fill (10,600,120,24) with
rgb(100,50,200), then (10+10i,600,5,18) with #fafafa. Capture after each
step. Replay these eight Chrome PNGs with the same mock ACKs as above,
16 warmups, 128 timed frames, ABBA on CPUs 18 and 20. Linux x64,
Chrome 159.0.8154.59. CPU and wall times are total ms for 128 updates.

| Node inline | Process CPU | Wall | Wire bytes |
|---|---:|---:|---:|
| 22.24.0 | 399–403 → 345–358 | 388–395 → 336–346 | 41280 |
| 24.18.0 | 450–453 → 366–374 | 413–432 → 342–346 | 41280 |
| 26.15.1 | 431–445 → 342–348 | 407–427 → 333–338 | 41280 |

Node 24 shm took 448–474 → 374–378 CPU ms, 424–450 → 361–362 wall ms
with 24000 PNG bytes either way. Pixel check the base, all eight, then
1, 3 and the base again. All 12 full images matched on each transport.
On a separate 160-update inline run ca229bc sent 5514800 wire bytes and
1e4b7f1 sent 51600. The byte saving comes from placement retention.

For misses copy from (0,i) instead. On Node 26 an initial 128-update
pair suggested a slowdown. Six alternating pairs of 224 updates gave
median CPU 829.5 → 826 ms and wall 785 → 778 ms, 7715456 bytes in either
case. No clear win on misses. In the synthetic pair fixture with both
regions changing, copying the latest raw crop on every miss cost 365–370
vs 346–351 CPU ms for 512 updates on Node 24. Reject that replacement
policy. The chosen cache can miss indefinitely after the first popup
changes. Only a new base makes room for a new entry.

### Mixed-size overlays

At 829060e, the 64 KiB limit still discarded all crops if one was too
large. Keep the ones that fit in order. Require the complete set when
returning to a previous frame. The Kitty test alternates states below
the frame limit with one crop over the budget, checking both the retained
placement and the replacement on the way back.

Use the 800×200 two-band ABBA fixture above but XOR the first 1800 color
bytes of rows 0–39 by index + 1 instead of painting the small moving
block. Keep the stationary center. Across 96 updates the number of
transmits went from 192 to 96 per transport. Inline wire bytes went
from 10970880 to 9259488, file and shm PNG bytes from 8199936 to 6924288.
Node 24 CPU ms were 168–177 → 165–173 inline, 175 → 173–187 file and
174–196 → 174–175 shm. Elapsed ms were 155–162 → 155–158, 163–166 →
160–173 and 161–172 → 162 respectively. No clear CPU or latency win.

## Late motion encodes and backpressure

At f4750ba [Chrome 159 encodes on the thread pool](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2096-L2125).
Its [monotonic timestamp](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L167-L203)
uses the frame's display reference. Compare only values from the same
motion stream. Never compare to Node time or infer order from wall time.
Keep ties and missing values. ACK every late frame. Restart the ordering
check on stream changes and leave idle change detection alone.

Run `node scripts/v8/capture-schedule.mjs . order` with the shell set.
Show a full noisy canvas for one animation frame and hide it over a new
solid color. The baseline displayed all 15 frames and failed the final
PNG comparison. The change displayed eight and passed. Both received
19640152 bytes of Base64. The reversal depends on Chrome scheduling.

Also repeat with a white background, eight flashes at 350 ms intervals
after 300 ms startup, checking the last PNG against the initial white
PNG each time. Fill a Uint32Array over ImageData, seed 123, LCG as in
noisePng, high 24 bits and opaque alpha. Two runs per side in ABBA order
on Node 24.18.0 Linux x64. Wrong images at 350 ms went from 15/16 at
1280×720 and 16/16 each at 1920×1080 and 2560×1440 to zero at all sizes.
At 1080p the Base64 delivered to onFrame went from 67038632 to 413064
bytes per run. This excludes terminal dedup. CPU ranges overlapped.
With a 1280×720 canvas the new runs saw 8 and 5 reversed arrivals.

Recheck [holding ACKs](oss-performance-5.md) with sendLastFrame enabled.
Use 960×540 tiles moving 7 px per animation frame and 12 raw x key
presses after 460 ms, waiting 167 + 11 × (index modulo 5) ms before
each, index starting at 1. Key 12 stops the animation. Use full inline
PNG and decode the marker from each write. Hold on displacement until
the next DA1 or input. At 150 ms service + 25 ms reply this cut CDP
frames from 137 to 83 per run. Both paths made 16 writes. Worst
key-to-simulated-service-completion rose from 431–434 to 476–481 ms.
At 60+20 ms CDP frames stayed at 137–138. All markers arrived. Keep
the existing ACK scheduling.

Record consecutive distinct frames in scripts/e2e/editor.mjs with
Monaco 0.52.2. Replay inline at 80×30 with the same simulated ACKs
as the crop tests. Compare ca229bc and f4750ba output on identical
input. Plain editing gave 87 frames, 98 transmits and 1783645 bytes
both ways. Overlay a fixed 350×420 noise canvas at bottom right
(seed 984 with the flash generator). 85 frames, 95 → 91 transmits,
5544650 → 5529187 bytes. Reconstructed pixels matched throughout.

### When to restart comparisons during editing

Node 24.18.0, cfb51b4, same Monaco captures as above. Keep the existing
policy. Three experiments gave misleading wins on serial replays.

* Charge each base the accumulated crop payload (inline Base64 length
  times 0.75). Try sending a new full image when the charge covers the
  current PNG size and the crop area exceeds its previous maximum.
  At 125 ms per frame plain traffic fell from 1783645 to 1559049 bytes
  but the canvas case rose from 5529187 to 7374837. Suppressing backoff
  for these promotions gave 1119439 and 5451793 respectively. A popup
  about to close can still cost an unnecessary full transmission.
* After the first inline miss on a solid base growing into a larger PNG,
  allow one immediate exact comparison. Keep the original retry deadline
  on failure. Replaying plain frames 1 ms after each ACK, a 40 ms ACK
  increased traffic from 1968153 to 2006999 bytes. With 80 ms ACKs
  traffic fell from 2134999 to 2006775. Subsequent misses move relative
  to completion and editor layout changes.
* Instead try one extra comparison after an initial inline miss where
  Base64 size at least doubled. Replay the canvas sequence as above
  with 20, 40, 80 and 150 ms ACKs. Baseline bytes were 17652120,
  10917274, 7186831 and 5529187. The trial used 3655301 each time.
  This assumes every intermediate frame reaches output.

Record Date.now() on each distinct onFrame callback for three fresh runs.
Draw the canvas before startScreencast. In A and B a 25336-character
editor image preceded the textured canvas. In C the canvas was already
visible. Preserve recorded times but wait for each 20 ms ACK to finish.
A and B fell from 7.82 MB to 3.70–3.72 MB. C stayed at 3.74 MB.

Now replay in real time in separate processes. Schedule sendFrame from
the recorded offsets regardless of pending comparisons or replies.
Serialize stdout service at decimal MB/s, then ACK 20 ms later. Tail is
the last write's simulated service completion minus the last arrival.
CPU covers the Node process including the worker. Single runs illustrate
scheduling sensitivity. They cannot establish small timing differences.

| Capture | MB/s | Writes | Wire bytes | CPU ms | Tail ms |
|---|---:|---:|---:|---:|---:|
| A | 5 | 82 → 82 | 3483962 → 3483962 | 389 → 391 | 52 → 53 |
| A | 20 | 85 → 86 | 4340377 → 3722376 | 585 → 411 | 11 → 11 |
| C | 5 | 84 → 84 | 3495897 → 3497425 | 461 → 491 | 56 → 57 |
| C | 20 | 88 → 88 | 3734311 → 3734311 | 390 → 403 | 12 → 11 |

Add 120 ms after A's first arrival. Both variants sent 3483962 bytes
at 5 MB/s and 3722376 at 20 MB/s. The large apparent savings were
sensitive to worker startup and queue displacement. No repeatable tail
win justified another trigger. Terminal presentation, actual network
delays, ARM64 and OS composition remain unmeasured.

### Blink pointer history

Baseline c1df4a6. [Mouse coalescing](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/common/input/web_mouse_event.cc#L43-L64)
tests modifiers, ID and pointer type. [Blink](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/core/input/pointer_event_manager.cc#L979-L989)
passes both the merged input history and a separate prediction list.
[tldraw 3.15.3](https://github.com/tldraw/tldraw/blob/v3.15.3/packages/tldraw/src/lib/shapes/draw/DrawShapeTool.ts#L6-L11)
opts drawing into [history delivery](https://github.com/tldraw/tldraw/blob/v3.15.3/packages/editor/src/lib/hooks/useCanvasEvents.ts#L55-L64).
This explains why counting only outer pointermove callbacks in the
[earlier experiment](#drag-sampling-under-bursty-reads) missed a benefit.

For an unmodified left drag keep the earlier timestamp if available.
In a single millisecond burst keep report 2 once 3 arrives, replace it
with 4 once 5 arrives and continue at powers of two. Store one position
without linking old samples. The endpoint is always the newest report.
Send both in parallel through the existing viewport queue. Retain the
age and duplicate checks. No listener is installed in user pages.

Use the updated [drawing script](../../test/README.md#canvas-and-svg)
against both trees on Node 24.18.0 x64 and Chrome 159.0.8154.59.
Run BAAB ABBA with --samples at each batch size. Medians of four
separate processes each. Draw the real history on Canvas. Move the SVG
using only outer events. Verify every history point against the input,
the painted endpoint, release and following key. Count move parameter
bytes only. CPU includes the Node harness, excluding Chrome. Key and
release times measure ACKs from the final input write in milliseconds.

| Reports/read | History points | History RMS px | Outer RMS px | CPU ms | Bytes | Frames | Release ms | Key ms |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 87 → 87 | 1.53 → 1.44 | 3.30 → 3.07 | 49.03 → 49.69 | 6957 → 6957 | 32 → 32 | 17.85 → 9.06 | 19.26 → 10.30 |
| 4 | 30 → 60 | 5.15 → 1.27 | 5.15 → 4.63 | 27.92 → 31.47 | 2400 → 4799 | 30 → 30 | 2.48 → 1.87 | 3.85 → 4.31 |
| 8 | 15.5 → 30 | 19.46 → 5.15 | 19.70 → 18.41 | 25.42 → 31.18 | 1239.5 → 2400 | 15 → 15 | 2.02 → 2.18 | 3.59 → 3.84 |

ABBA with ordinary listeners gave RMS 5.15 → 4.63 and 19.70 → 18.55
at 4 and 8. Repeat with --raw. At 8 the candidate delivered 28.5 raw
callbacks, 15 outer callbacks and 30 history points. Raw callbacks
also combine. At one report per read ACKs remain sensitive to frame
phase. Keep the extra CPU and bytes for fidelity on history-aware pages.
These measurements do not establish a general latency or FPS win.

Stress with 1 ms in place of 4 ms per report, BAAB with --samples.
Replacing an older timestamp with a new burst sample gave a regression
at 4 reports (18.09 → 24.91 px). Preserve the earlier timestamp. In the
final runs history RMS at 1/4/8 was 31.06/23.19/18.99 → 28.41/17.80/5.15.
At 4 the following key took 6.91 → 11.37 ms. These small stress samples
include queue stalls. A real tablet, network and tldraw UI were not used.

### Input clock and prediction

[CDP](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/input_handler.cc#L132-L142)
maps Unix time to TimeTicks or uses now. [Blink's queue](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/platform/widget/input/main_thread_event_queue.cc#L385-L386)
gates resampling separately from [updating the predictor](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/platform/widget/input/input_event_prediction.cc#L57-L75).
Repeat --samples ABBA on the new code with B setting timestamp to
the individual queued reports' Date.now() / 1000 for mouseMoved.
Record predicted client coordinates separately. For x in [80,680],
compare y to the original rounded sine at fractional index (x-80)/5.
This measures departure from the curve, independent of prediction time.

At four reports B used 6411–6413 versus 4799 move bytes. Real position
RMS was 1.26–1.27 either way. Predictions missed by 34.66–76.69 px
in A and 44.64–48.01 in B. At one report the respective prediction
errors were 123.79–128.93 and 129.34–147.36 px. At eight reports
neither produced any predictions and history RMS stayed at 5.15.
Terminal arrival timestamps cannot recover device time inside a burst.
Keep Chrome's default clock and avoid adding speculative coordinates.

### Keyboard command count

Baseline 1d039be. [InputHandler](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/input_handler.cc#L1219-L1245)
accepts both keyDown and rawKeyDown. [KeyboardEventManager](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/core/input/keyboard_event_manager.cc#L331-L410)
dispatches keydown, checks cancellation and frame focus, refetches
the target and handles the character within keyDown. Preserve separate
char delivery for U+F700–F7FF because macOS Blink stops before keypress.
Keep multi-unit commits and shortcut handling unchanged.

Use a fresh 800×600 headless page with a focused textarea and an
onkeydown counter. Node 24.18.0 Linux x64, Chrome 159.0.8154.59.
Await dispatchKey with key and text a, code KeyA and keyCode 65.
For legacy send event 0. For reported presses await 1 then 3.
Run 50 warmups then time 500 taps. Assert 550 keydowns and a value
length of 550. Wrap client.send to count JSON.stringify({method,params})
bytes excluding framing, IDs and responses. Use process.cpuUsage for
Node CPU and performance.now for wall time. No screencast here.

The first prototype used 105–111 vs 134–135 CPU ms for legacy and
123–127 vs 153–156 for reported presses. With the reserved range
exception and concurrent tests, reported presses used 158–164 vs
170–181 CPU ms. Wall ranges overlapped. Repeat in separate processes
after the tests, ABBA. Both input modes cut calls from 1500 to 1000
and method plus parameter bytes from 209000 to 158500.

| Mode | CPU ms | Wall ms | Median tap ACK ms | p95 ms |
|---|---:|---:|---:|---:|
| Legacy | 142–143 → 109–120 | 486–502 → 483–491 | 0.918–0.950 → 0.911–0.923 | 1.224–1.287 → 1.221–1.293 |
| Reported | 155 → 127 | 802–806 → 782–791 | 1.567–1.570 → 1.505–1.535 | 1.937–1.967 → 1.904–1.925 |

Compare DOM event sequences and values for lower and upper case,
space, period, Enter, Shift+Enter, Tab, Backspace, keypad 0 and あ.
Repeat with cancellation at keydown, keypress or beforeinput and with
focus moved during keydown. Set the same starting selection in both
fields before each trial. No differences in these 50 checks. Cover
cancellation, same-document focus, repeats, ASCII and shortcuts in the
headless tests. The reserved-range check is a protocol unit test only.

Repeat scripts/e2e/editor.mjs with Monaco 0.52.2 ABBA. All four runs
delivered all 80 edits with median 2 and p95 4 ms. Completion filter
took 12–15 → 12–14 ms and acceptance 22–23 → 21–28 ms. Adopt for CPU
and message savings. No clear editor speedup. Actual IME composition
and macOS were not tested.

### Drawing in three editors through kitty

At 7943edc on Linux x64 in WSL, run two 1280×880×24 Xvfb displays.
Use software GL and isolated empty profiles. Run the real casty CLI on
Node 24.18.0 in kitty 0.41.1 with -c NONE, linux_display_server=x11,
initial_window_width=1260, initial_window_height=850, remember_window_size=no
and font_size=11. The terminal selected shm, 9×18 cells, a 1120×736
CSS viewport and DPR 1.125 on Chrome Headless Shell 159.0.8154.59.
Compare Chrome for Testing 156.0.8078.4 in app mode on the other display
at the same scale and window origin, window size 1120,754, actual CSS
viewport 1120×700. Different Chrome builds, chrome around the page,
pointer resolution and software rendering limit attribution.

Mount Tldraw from tldraw 3.15.3 and Excalidraw from
@excalidraw/excalidraw 0.18.0 on separate loopback pages. Use React
18.3.1, the package CSS, a zero-margin body with a 100vh root and
esbuild 0.25.10 with production conditions. Retain the editor instance
in onMount or excalidrawAPI to read the shape model. Also open the
Photopea website and create a 1280×720 white document at default fit.
Run the built-in draw, free draw and brush tools. The first two are
the official components, without the hosted products' collaboration UI.

Use XTest for every edit. Move to (x0,520), wait 320 ms, press left,
then send 121 absolute positions indexed 0 through 120 and release.
Use (x0,dx) = (210,6), (300,6), (120,4) respectively. Advance x by dx
per position, y = 520 + round(60 sin(i π / 15)). Space updates by
4, 8, 8 and 4 ms on successive strokes. Undo between strokes.
Record the actual send time. After each move flush X and use XGetImage
on the root window at y=434 over 180 rows. Continue polling about every
4 ms for 155 reads after release. Measure when the rightmost dark ink
first reaches each x within one step after the corresponding input.
Use blue below 155 for the first two and at least three pixels below
75 per column for Photopea. This approximates visible horizontal progress
including stroke width and sampling error. It does not measure individual
event delivery, physical monitor latency or exact curve fidelity.

Trace off. Pool four runs (480 positions per editor per path, correlated
samples). Each timing pair is median / p95 in ms. Count changes in the
rightmost ink position separately from screen refreshes.

| Editor | Chrome | casty in kitty | Distinct ink positions at 4 ms, Chrome → casty |
|---|---:|---:|---:|
| tldraw | 17.2 / 25.7 | 101.2 / 132.1 | 30 → 20–21 |
| Excalidraw | 41.4 / 49.8 | 158.4 / 185.7 | 30 → 20–21 |
| Photopea | 17.7 / 33.4 | 117.4 / 150.9 | 31 → 19–21 |

Separately enable CASTY_TRACE_MOUSE=1 and record Date.now() and clientX
on page pointermove with button 1. Convert to display x with DPR.
Across four runs the same distance criterion at the DOM gave per-run
medians of 10–17, 12–17 and 17–21 ms. Pooled visible medians were
103, 156 and 137 ms. These observations point to a substantial delay
after input reaches the page. They do not isolate a single stage.
At 4 ms tldraw stored 121–122 points in Chrome and 43–45 via casty
in the untraced tests. All strokes reached the end. Tight bends still
showed corners. Extra stored points can include app-generated samples.

Both component editors accepted rectangle creation, moving, resizing,
rotation, Japanese clipboard paste, one wheel step of pan and Ctrl+wheel
zoom from 100% to 110%. In Excalidraw move the second point of a
four-point line from (144,-32) to (176,-64) relative to its origin.
Three Ctrl+Z taps and three redo button clicks restored all four points.
In tldraw Ctrl+Shift+Z delivered only modifier events with this kitty
configuration. The toolbar redo restored the stroke. In Photopea apply
the eraser across the stroke. Compare a 596×160 region at (80,438)
away from the cursor. 627 pixels differed. Undo and history reapplication
each matched the corresponding reference exactly. No physical trackpad,
IME composition, pressure input, WAN transport or prolonged work session
was tested. No drawing thresholds or app-specific behavior changed.

### Can page hints get drawing to 30–40 ms?

Repeat the preceding Xvfb test on 75850a0 with a blank document, the
same draw tools and one stroke each at 4 and 8 ms. In a temporary copy,
log Date.now() and the complete PNG at sendFrame entry and outputFrame
entry. Decode offline, scanning the same band minus 18 terminal pixels
for the URL row. Compare the progress of the same x positions at each
stage. Logging the PNGs synchronously adds overhead. The second timing column
is the time at entry to terminal output preparation, before the write.
These are cumulative medians in ms, not additive budgets.

| App and spacing | PNG at casty | Output preparation | Visible in kitty |
|---|---:|---:|---:|
| tldraw 4 ms | 53 | 60 | 106 |
| tldraw 8 ms | 55 | 59 | 97 |
| Excalidraw 4 ms | 90 | 105 | 153 |
| Excalidraw 8 ms | 86 | 102 | 153 |

For tldraw at 8 ms, log incoming PNGs but suppress terminal frames
for 1400 ms from the mouse press. Median arrival was still 41 ms, p95
56 ms. This drops the output workload and all visible progress. It is
only a diagnostic. The arrival time can vary with output load.

Try kitty input_delay=0, repaint_delay=2 and sync_to_monitor=no together.
Visible medians at 4/8 ms were 117/97 ms. In separate trials on top of
these settings, disabling patches gave 116/90, two shm frames in flight
118/106, disabling GPU 114/97, and disabling Chrome's frame rate limit
and GPU vsync 109/105. Setting vblank_mode=0 gave 115/103. No consistent
win approaching the target. Retain the existing defaults.

#### Known region without a hint detector

Use the same local component pages with setupPage at 1260×828 physical
pixels, zoom and native scale 1.125. Check innerWidth/innerHeight are
1120×736. Remove the terminal entirely. Send the same 8 ms stroke as
CDP mouse events at fractional CSS positions (subtract the URL row and
divide by DPR). Send moves without waiting on replies. Use one of:

- Uncapped PNG screencast with immediate ACKs. Warm for 240 ms.
- Serial Page.captureScreenshot with optimizeForSpeed, PNG and
  captureBeyondViewport=false. Start at the press. Use either the
  whole viewport or clip x=160, y=368, width=784, height=160, scale=1.
  Bypass the production viewport queue with sendRaw for this isolated
  fixed-geometry experiment. The clip already covers the entire stroke.

Keep recording 230 ms after release. Decode the PNGs offline. Adjust
for the clip's physical origin (180,414). Use the preceding distance
criterion. Repeat the stream and clip in reverse order. Check the last
ink x and the application's stroke model. Capture callback latency
here excludes input decoding, hint discovery, validation and display.

| App | Stream median / p95 ms | Known clip median / p95 ms | Full screenshot median / p95 ms |
|---|---:|---:|---:|
| tldraw | 26 / 34–39 | 31–34 / 53–56 | 51 / 81 |
| Excalidraw | 73–74 / 84–85 | 58 / 80 | 99 / 139 |

The clip arrived roughly every 50 ms versus 16–17 for streaming. The
stream retained 56–58 updates per trial vs 24 for the clip. Setting
captureBeyondViewport=true in the concurrent clip trial left both
editors with no stroke and missed all 120 positions. Reject that path.
The direct CDP trials establish neither a 30 ms display result nor a
universal Chrome limit.

Prioritize separating terminal presentation cost from capture on a
hardware-accelerated display. A comparison-only hint cannot bypass
Chrome encoding or terminal presentation. Keep real-time page hints
experimental. Revisit clipped reads only if pixel verification, concurrent
input and the loss of update rate can all be accounted for.
