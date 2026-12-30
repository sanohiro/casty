# Wheel input and full-width PNG updates

Baseline `1bebf32`, Linux x64 on a Ryzen 5950X in WSL 2, Node 22.24.0,
24.18.0 and 26.15.1, Chrome Headless Shell 159.0.8154.59. Run the
same harness with two archived roots as in the
[preceding experiments](oss-performance-5.md). Use fresh processes
without tracing for timings. Host load varied.

## Horizontal wheel reports

[Chromium's queue](https://github.com/chromium/chromium/blob/159.0.8154.59/components/input/mouse_wheel_event_queue.cc#L56-L80)
asks the last queued event whether it can absorb the new one.
[Blink checks fields directly](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/common/input/web_mouse_wheel_event.cc#L29-L56).
Casty needs its own boundaries for direction, modifiers, release,
destination cell and age. Constructing a comma-separated key accounted
for 1,085 of 4,831 CPU samples on Node 24. Compare the original fields
and reuse the vertical wheel's cell comparison. A resize already
removes queued continuous reports. A prototype caching the numeric
cell on each event saved CPU in 17 of 18 fixed-position pairs but
added two fields and enlarged the optimized function.

Run six rotating pairs per Node version (CPUs 12, 16 and 20 respectively).
With 16 reports per read and 16,000 reads, the simulated connection
received 1,001 horizontal events totaling 300,300 px from 3,072,000
input bytes. No terminal output. Medians per report follow.

| Node | Wall ns | CPU ns | CPU wins | Million reports/s |
|---|---:|---:|---:|---:|
| 22 | 701 → 531 | 707 → 535 | 5/6 | 1.43 → 1.88 |
| 24 | 689 → 515 | 693 → 518 | 5/6 | 1.45 → 1.94 |
| 26 | 769 → 606 | 773 → 611 | 6/6 | 1.30 → 1.65 |

In the initial 8,500-read trial, fixed-position CPU fell in 18/18
pairs and same-cell Ghostty pixel motion in 15/18. Reversing direction
every report (1,100 reads) forced all 17,600 dispatches. Node 24
CPU rose 13.86 → 14.40 µs per report. Hover, vertical wheel and key
controls varied. A 17% increase for Node 26 vertical wheels reversed
to a 1% decrease at 16,000 reads. No broad speedup inferred.

On Node 24 feed eight reads per run on an 800 × 600 page, alternating
versions in ABBA order. In each read send 16 right ticks, two left,
then Shift+right at (5,6). A non-passive listener cancels each event
and changes a rectangle's color. All runs delivered 24 trusted events
at (45,90) with deltas 300, −200, 100 in each group. The final PNGs
matched. Polling every 4 ms for the third event gave about 100 ms per
group in both builds. At 300 reports/s even saving 175 ns per report
amounts to about 0.005% of one core.

```sh
node --cpu-prof --cpu-prof-interval=80 scripts/v8/input-queue.mjs "$base" side 60000 mac
for mode in side wheel hover single; do
  node scripts/v8/input-queue.mjs "$root" "$mode" 16000 mac
done
node scripts/v8/input-queue.mjs "$root" pixel 8500 mac
node scripts/v8/input-queue.mjs "$root" turn 1100 mac
node --no-concurrent-recompilation --trace-opt --print-opt-code --print-opt-code-filter=queueInput \
  scripts/v8/input-queue.mjs "$root" side 4200 mac
```

TurboFan compiled `queueInput` on each version on x64 and QEMU ARM64.
On x64 the optimized code no longer called ArrayPrototypeJoin.
Node 24 instruction sizes fell 14,248 → 13,456 bytes on x64 and
12,568 → 11,880 on ARM64. The emulated runs check behavior and
generated code only.

## Stop comparing a full-width strip once it cannot fit

[Xpra](https://github.com/Xpra-org/xpra/blob/v6.3.2/xpra/server/window/compress.py#L1961-L1989)
can choose a full repaint from the cost of the changed rectangles
before merging them. [Neat VNC](https://github.com/any1/neatvnc/blob/v0.9.0/src/damage-refinery.c#L105-L160)
groups changes by tiles. For casty, compare whole cell rows exactly
in native Buffer code when the grid forces a full-width crop. Two
adjacent changed cell rows cannot contain a two-cell vertical gap
between their changes. Even if the last row only cancels an Up
difference, the preceding cell rows still count. If these alone exceed
the existing area limit, every possible split or merge requires a full
image. Otherwise continue the normal exact comparison.

On Node 24, profile the Worker at a 100 µs interval over 95 forced
comparisons of the central panel below. Of 2,600 samples, 1,121 were
in zlib's processChunkSync, 498 on the Up accumulation line and 382
in compareOffset. The input thread was idle for 2,536 of 2,732 samples.
An initial shortcut after processing each changed scanline saved less
work. Inline CPU on Node 24 was unchanged at 4.31 ms in six pairs
of 20 updates. Testing consecutive cell rows at the start of a band
can skip both edge finding and delta accumulation.

### Real file writes

```sh
# Compare each archived root with the same current harness.
taskset -c 12,14 node scripts/v8/local-png.mjs "$root" strip 1707 80
```

Draw a 1024 × 840 panel of 4 px color tiles on a 1707 × 960 gray
canvas. Use a 128 × 48 terminal grid. Chrome emits Up-filtered PNGs.
Replay four backgrounds through the Worker and file writer. The seed
and eight checked updates totalled 2,053,889 bytes in each build.
The timed replay advances the arrival clock by 400 ms and simulates
a 32 ms DA1 to isolate comparison attempts. On Node 24 in four
rotating pairs with the same saved PNGs, CPU fell 2.77 → 1.75 ms
and wall time 2.73 → 1.70 ms per update (367 → 588 updates/s,
p95 3.10 → 2.40 ms). Regenerating the PNGs each run with the command
above also reduced mean wall time in both ABBA pairs. With 16 ms
between the preceding simulated reply and the next input, only 3 of
80 frames reached the Worker due to backoff. These rates exclude
capture, actual terminal processing, network and display.

### Worker controls

For isolated comparisons, post the seed string once and cycle the four
predecoded PNG buffers. Transfer a dedicated buffer and check its
contents on every return. Send the original Base64 length. Run eight
warmups and 48 timed messages per process. Medians over six pairs per
Node, on CPUs 12/14, 16/18 and 20/30 respectively. The local, slow
local and inline flags select existing 25%, 37.5% and 50% limits.
Every panel update was a full replacement before and after.

| Node | Local CPU ms | Slow local CPU ms | Inline CPU ms | Inline round trip p95 ms |
|---|---:|---:|---:|---:|
| 22 | 6.50 → 4.10 | 7.20 → 3.88 | 6.72 → 4.47 | 9.36 → 6.43 |
| 24 | 5.08 → 3.60 | 5.07 → 3.20 | 5.53 → 3.18 | 8.30 → 5.04 |
| 26 | 6.84 → 3.35 | 5.51 → 3.24 | 6.62 → 3.23 | 8.98 → 4.60 |

All 54 pairs reduced CPU on this panel. Full-screen changes already
caught by sampling, unchanged frames, a small white label, 569 columns
(exact division) and a 144 px tall panel showed mixed results. In the
short panel case Node 22 CPU rose 4.78 → 6.06 ms in the concurrent
run. Repeating separately on CPUs 4/6 with 80 updates and 12 pairs
gave 2.45 ms in both builds, seven wins. No general speedup for
successful crops.

Check generated code with `--no-concurrent-recompilation --trace-opt
--print-opt-code --print-opt-code-filter=compare` inherited by the
Worker, using 569 columns, eight warmups and eight updates. Select the
function with parameters starting `base, frame, cols, rows`. Both
revisions reached TurboFan on all three Node versions on x64 and
emulated ARM64. On Node 24 the listing grew 11,880 → 12,040 bytes on
x64 and 10,440 → 10,536 on ARM64.

### Correctness

Each x64 version matched the old Worker in 1,416 comparisons, including
every rectangle, crop byte and returned input. Use 120 Chrome cases
(five scenes × four updates × two grids × three transports) and 1,296
synthetic cases. For the latter vary None/Up, height 64/96/160, width
161, columns 1/20/21, rows 8/16/height/7, change density and cancellation
of Up differences. Across both groups there were 1,228 full updates,
78 empty results and 110 nonempty patch sets per version.

`node --test --test-concurrency=5` with the local Chrome and kitty
binaries passed 469 tests on each x64 version, with three macOS skips.
`python3 scripts/e2e/tty-input.py` passed with and without tmux wrapping.
QEMU ARM64 passed the fractional-grid and exact-limit tests on all
three versions and delivered the same horizontal delta in the 550-read
control. No native ARM64 timing or actual SSH display measurement.

## Avoiding unused horizontal wheel observers

Baseline `c560666`. [Xpra](https://github.com/Xpra-org/xpra/blob/v6.3.2/xpra/client/base/client.py#L574-L616)
keeps pending pointer positions separate from priority traffic.
[Chrome](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/input_handler.cc#L1439-L1447)
waits for fresh compositor state before dispatching a wheel so a newly
installed listener can see it. Casty already discards the listener result
if a key or other interrupting action is queued. Check before installing
it too. Keep the check after dispatch for arrivals during the wait.
Hover and horizontal reversals alone still permit an edge check.

Use Node 24 on CPUs 2,4,6,8 with a fresh shell per run, 800×600 at 1×,
`setupPage` and `startInputHandling` (10×20 cells, streamingMotion true,
stub stdout, no capture). Use a 600×400 div and 60,000 empty spans.
Cancel wheel events with a non-passive listener, record deltaX and keys
and change the div color on keydown. After two animation frames, inject
16 stdin reads of five SGR 67 presses at cell (5,6), optionally one 66,
then `a` in the same read. Wait 12 ms after each rawKeyDown reply.
Verify [300, a] or [300, -100, a] each time.

| Read | Edge probes per run | CDP request bytes | Node CPU ms | Read to key ACK ms |
|---|---:|---:|---:|---:|
| Right + key | 16 → 0 | 37,072 → 8,384 | 45.95 → 39.35 | 21.23 → 21.13 |
| Right + left + key | 32 → 0 | 67,488 → 10,096 | 78.66 → 74.31 | 54.96 → 54.37 |

ABBA, median CPU per process, pooled median latency excluding the first
read. Count serialized method and params only, excluding IDs, responses
and framing. Four earlier pairs with the check inline gave 35.69 → 28.71
and 61.80 → 55.41 ms. Only the traffic reduction was consistent in size.
A cold baseline without the two animation frames took about 160 ms on
the first read and lost a reversal to the existing 150 ms expiry. Keep
the expiry unchanged. This exercise isolates input, with no terminal
throughput or display latency measurement.

## Checking native pickers before a press

[Blink's SelectorQuery::Execute](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/core/css/selector_query.cc#L416-L428)
takes the slow path for a top-level selector list. Match the same
elements in tree order with `:open:is(select,input)`. Retain the CSS
appearance check and traversal of focused roots. An open details
element before a select must be ignored. Check the real date picker
and keyboard-opened select with `node --test test/headless.test.js`.

Compare against `c560666` in the same shell on Node 24. In a single
Runtime.evaluate loop, time the complete pickerCheck with performance.now
on each body below. Alternate order over six trials, take the upper
median in microseconds per call. Use 5,000 calls for empty and small,
60 otherwise. The split control queries select:open first. On a hit
it repeats the original query to preserve order, otherwise it queries
input:open.

| Body | Original | Single selector | Split |
|---|---:|---:|---:|
| Empty | 0.20 | 0.18 | 0.18 |
| 40 divs with input and select | 3.60 | 1.82 | 2.52 |
| 60,000 spans | 1,210 | 670 | 298 |
| 8,000 labels with input | 418 | 195 | 252 |
| 1,500 divs with bold text, input, span, select and option | 280 | 163 | 222 |

Splitting wins on spans but costs more on forms and adds a second
lookup. Keep the single selector. The other selector list in tab
metadata only searches the head when attaching observers, outside
the pointer path. Leave it alone.

### From stdin to a PNG

Use the wheel setup on CPUs 24,26,28,30. Click a single button or the
div before 60,000 spans, setting the background to rgb(n,88,110) on
click n. Inject 38 left press/release pairs at (5,6) per process,
waiting 6 ms after release ACK. Repeat with Page.captureScreenshot
after each release, before the 6 ms delay. Run ABBA twice per scene,
pool the final 36 clicks per process. Times below are p50 / p95 ms from
stdin to sending mousePressed or receiving the requested PNG.

| Scene | Press without capture | Press with capture | PNG response |
|---|---:|---:|---:|
| Button | 2.32 / 3.96 → 1.62 / 2.71 | 1.43 / 1.81 → 1.44 / 1.73 | 43.76 / 44.82 → 43.72 / 44.96 |
| Spans | 5.20 / 10.07 → 3.97 / 6.39 | 2.63 / 3.19 → 2.39 / 2.87 | 45.13 / 61.54 → 44.51 / 61.82 |

The first series overlapped other tests. In the capture series each
large-page candidate run had a lower median time to press than every
baseline run. PNG medians varied from 44 to 60 ms per process. No
clear gain in frame latency. All 608 PNGs matched the reference bytes
at the corresponding click, including 38 distinct pictures per scene.
Check pixel (50,50) for the expected counter on the large page. Forced
screenshots do not measure screencast scheduling or terminal presentation.

Repeat the large page with a running PNG screencast (4096 caps).
Wait for the first frame and 50 ms. ACK each event immediately. Record
its arrival time before decoding and accept the first frame with the
expected RGB at (50,50). Wait for both the match and release ACK before
the 6 ms delay. All 304 clicks matched. Compare pixels here because a
screenshot byte string did not match the first streamed update.
Press p50 / p95 was 2.35 / 4.55 → 2.01 / 4.01 ms. Matching frame arrival
was 26.71 / 41.79 → 25.96 / 39.54 ms. Process medians overlap (26.19–26.96
vs 25.61–26.82 ms). This excludes stream startup, terminal I/O and display.

### Combined input checks

Running all three versions concurrently with `node --test --test-concurrency=4`
and the local shell and kitty passed 468 tests per version with three
macOS skips and two failures checking hover color during continuous
motion. Run `node --test test/hover.test.js` separately. Both cases passed
on the Node 24 baseline and on all three versions with the changes.
After moving the selector comment outside the serialized function,
`node --test --test-concurrency=1 test/input-transitions.test.js test/headless.test.js`
passed all 110 on each version. No changed timers or rendering thresholds.

## Releasing a held key during horizontal scrolling

Baseline `299ede0`. [Chromium](https://github.com/chromium/chromium/blob/159.0.8154.59/components/input/input_router_impl.cc#L154-L169)
stops a fling before forwarding a keyboard event. In casty the analogous
wait is for a page wheel listener to decide whether history navigation
is possible. A Kitty release bypassed the interruption used by other
keys. Interrupt that decision for keys held by the page. Keep dispatch
ordered behind the wheel ACK. An already queued release still suppresses
the probe. Ignore any edge result arriving after interruption.

On the Node 24 setup above, enable Kitty flags 31, use a blank page
and register a capture-phase non-passive window wheel listener before
input. Always preventDefault, optionally stopImmediatePropagation to
hide the wheel from the later edge listener. In 12 rounds per process
send CSI 119u, wait for char ACK, send SGR 67 at (5,6), wait for wheel
ACK plus 5 ms, send CSI 119;1:3u and wait for keyUp ACK plus 12 ms.
Verify the page log repeats keydown w, deltaX 100, keyup w. Run ABBA
with a fresh browser per condition. Pool all 24 releases per variant.

| Propagation | Release to ACK p50 / p95 ms | Median Node CPU ms per run |
|---|---:|---:|
| Stopped | 186.99 / 191.29 → 1.24 / 1.43 | 29.70 → 27.22 |
| Normal | 1.16 / 1.31 → 1.19 / 1.47 | 25.72 → 28.16 |

All runs sent 27,804 serialized method and params bytes. The gain is
avoiding the remainder of the 200 ms observer deadline. No evidence of
a general CPU or throughput gain. The test uses synthetic terminal
input with real Chrome and no frame output.

## Keeping a swipe with its original tab

[kitty](https://github.com/kovidgoyal/kitty/blob/v0.42.2/kitty/mouse.c#L994-L1011)
checks the destination window and screen during momentum scrolling.
[Firefox APZ](https://github.com/mozilla-firefox/firefox/blob/FIREFOX_140_0_RELEASE/gfx/layers/apz/src/InputQueue.cpp#L343-L364)
checks whether a wheel transaction can still accept events.
SGR has no momentum phase. Casty can still invalidate accumulated edge
ticks and asynchronous decisions on a tab change, document replacement,
dialog or crash. Keep the latch for a gesture that already navigated.
Check again after the history lookup and after starting motion capture.
Explicit back and forward commands bypass these checks. A navigation
already sent to Chrome cannot be recalled.

Reproduce with Node 24 and Chrome as above, comparing `299ede0` with
both input changes. Set location.hash to first then second, waiting
50 ms after each. Inject four left wheel reports (SGR 66 at cell 5,6)
in one read. Hold the result of Page.getNavigationHistory for 30 ms
after Chrome replies. During the hold, call setActive(false) and then
setActive(true) on the tab input. Check location.hash after 150 ms.

| Trial | Original | Updated |
|---|---|---|
| Switch away and back | #first, one navigation | #second, no navigation |
| Remain active | #first, one navigation | #first, one navigation |

The test simulates tab activation while using actual browser history.
The input transition tests also cover three prior ticks, a pending
edge reply and document.open(). No change to axis or gesture timing.

### Combined checks

On Linux x64 with the same shell, repeat the stopped propagation case
once per variant (12 releases) with both changes. Median release ACK
latency was 186.95 → 1.14 ms on Node 22 and 188.22 → 1.24 ms on Node 26.
Run `node --test --test-concurrency=4` with the local shell and kitty on
Node 24 (472 passed, three macOS skips). Limit the same command to
`test/input*.test.js test/headless.test.js` on Node 22 and 26 (143 passed
each). No physical trackpad, remote display or native ARM64 measurements.

## Paste during a blocked horizontal edge check

Baseline `b5cf763`. [xterm.js](https://github.com/xtermjs/xterm.js/blob/32553b413592d236a386b905e8331444df1f0364/src/browser/Clipboard.ts#L46-L59)
brackets a paste before sending it. In casty a completed paste takes a
different queue path from a key. Interrupt the optional edge check when
the paste is queued. Keep partial input, destination binding, the wheel
ACK and paste ordering unchanged.

Use the Node 24 release setup above, focusing a textarea in an 800×600
page. Set the actual main frame from Page.getFrameTree to exercise
the isolated paste world. Prevent default on both directions. Optionally
stopImmediatePropagation on positive deltaX only. Inject SGR 67 at
(5,6), wait for its ACK plus 5 ms, read the page event count, then
inject bracketed text `ok`. Poll the count via Runtime.evaluate with
3 ms sleeps until the next event or 260 ms, then wait 30 ms. Repeat
eight times per process in ABBA order with fresh Chrome processes.
Check alternating wheel and input events and exactly eight copies of
the text. All runs passed.

Median time from paste injection to detecting the page event (16 samples
each) was 190.26 → 4.67 ms with propagation stopped, 4.60 → 4.91 ms
normally. Input requests took 30,208 method and params bytes per run,
excluding test probes. Polling affects the latency floor and CPU, so
these are neither CPU nor terminal presentation measurements.

## Reversing before a horizontal swipe can navigate

[Moonlight](https://github.com/moonlight-stream/moonlight-common-c/blob/44e770af3c04c440bca21856785bde3e936bf163/src/InputStream.c#L1137-L1154)
resets unsent fractional movement on reversal for certain hosts. Casty
must deliver both directions. Only the history edge decision for a
short swipe becomes redundant when the next report will reverse it.
Check before installing a listener, during dispatch and while waiting
for the result. Include prior ticks and the merged count when checking
whether this report could reach the existing four-tick threshold. Keep
the decision in that case. Ignore release reports, invalid coordinates
and the tab strip as evidence of reversal.

Repeat the paste trial against `b5cf763`, replacing paste with SGR 66.
Verify +100 then -100 on each round. When the page blocked the positive
wheel listener, waiting for its 200 ms timeout aged the negative report
past the 150 ms queue limit. No timeouts or thresholds changed.

| Propagation | Reversals received | Median time to observe reversal | Request bytes per run |
|---|---:|---:|---:|
| Stopped on +100 | 0/16 → 16/16 | no event → 29.10 ms | 15,192 → 30,400 |
| Normal | 16/16 → 16/16 | 28.97 → 29.41 ms | 30,400 → 30,400 |

The extra traffic restores the missing wheel. The 260 ms test deadline
is not a baseline latency. As a separate control, press the left button
before the positive wheel and release it instead of reversing. All eight
releases reached the page on each revision. The ordinary button path
already interrupts the listener. Repeated reports in the same direction
can still wait when their edge decisions matter. The remedy applies
only to an adjacent reversal below the threshold.

Compare HistorySwipe against the baseline on Node 24. For previous
direction −1/0/1 and new direction −1/1, start on the page at time zero,
set ticks to 0/1/2/3/4/10 and vary the navigation latch. Update after
0/249/250/251 ms on the page or bar. Accumulate 1/2/3/4/12 ticks with
each edge result. All 5,760 return values and resulting states matched.
Node 22 and 26 also delivered all eight reversals and all eight pastes
in one stopped-propagation run each with both changes.

With the same test commands as the preceding combined checks, Node 24
passed 476 tests with three macOS skips. Node 22 and 26 passed all 147
input and headless tests each. Linux x64, synthetic SGR and real Chrome.

## Repeated horizontal wheels with stopped propagation

Baseline `4ee03dd`. [Blink stops dispatching listeners on the same
target](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/core/dom/events/event_target.cc#L1073-L1080)
after stopImmediatePropagation. A page can therefore prevent casty's
temporary window capture listener from ever seeing the wheel. Each
200 ms wait can combine more reports than the 300 px dispatch cap
allows. Simply trusting the CDP ACK would lose the composed path and
the final cancellation state.

Register a passive window listener before page scripts in the top
document. When armed by a probe, a matching trusted wheel moves its
fallback to the next task. The ordinary listener cancels that fallback
during dispatch and checks defaultPrevented after propagation as before.
Only that listener can return true. Keep the original timeout if there
is no matching event. An already loaded document without the guard,
or a document.open() that installs a blocking listener before the guard
can be reattached, can still hit the original timeout.

### Reproduction

Use the same Linux x64 Node 24 input harness and Chrome version as
above. Navigate a fresh page to a data URL with a 5000×10000 CSS px
body. For horizontal trials install a non-passive capture listener on
window that logs deltaX and prevents default. Optionally also call
stopImmediatePropagation. For the vertical control install no page
wheel handler. Wait two animation frames. Send 24 separate SGR 67
(or 65 for vertical) presses at (5,6), 50 ms apart, then allow 450 ms
to drain. Run ABBA, one browser per condition. Pool probe durations
from Runtime.evaluate submission to reply. Count serialized method
and params bytes for input only, excluding setup and measurement.
CPU is the median Node process CPU per run, excluding Chrome.

| Page | Events dispatched | Total CSS px | Median probe ms | CPU ms | CDP bytes |
|---|---:|---:|---:|---:|---:|
| Propagation stopped | 7 → 24 | 1,900 → 2,400 | 201.82 → 26.75 | 14.09 → 21.53 | 13,293 → 48,288 |
| Default prevented | 24 → 24 | 2,400 → 2,400 | 22.00 → 21.24 | 23.27 → 20.93 | 45,576 → 48,288 |
| Vertical | 24 → 24 | 2,400 → 2,400 | none | 18.99 → 16.42 | 2,544 → 2,544 |

Horizontal totals are deltas received by the page. Vertical totals
are actual scrollY. No history lookups in any run. The additional
horizontal traffic includes 113 more bytes per probe. The vertical
control had median wheel ACK times of 12.47 → 12.87 ms. This sample
cannot establish a general CPU or latency improvement. One additional
stopped run on each of Node 22 and 26 delivered 24 reports totaling
2,400 px each. No physical trackpad or terminal presentation timing.

A stress run of 100 reports 4 ms apart with propagation stopped
delivered 700 → 4,000 of the requested 10,000 px (3 → 14 events).
The existing delta cap still limits very fast input. Keep it to bound
jumps after a stall. On Node 24, four left edge checks on about:blank
and four after document.open()/write()/close() all returned true on
an empty document. The headless regression also checks that an
immediately stopped wheel returns false before the 200 ms fallback
fires and the following unobstructed wheel returns true.

With the preceding test commands, Node 24 passed 477 tests with three
macOS skips. Node 22 and 26 passed all 148 input and headless tests each.

## Sustained wheel input at 4 ms intervals

Baseline `680927c` on the same Linux x64 host and Chrome. The 4,000 px
stress result above used **notch** mode. The same reports at 20 px per
line already delivered 2,000 of 2,000 px. Keep line mode unchanged.

[Moonlight splits large scrolls for hosts with a per-event limit](https://github.com/moonlight-stream/moonlight-common-c/blob/44e770af3c04c440bca21856785bde3e936bf163/src/InputStream.c#L1136-L1178).
[Chrome injects an end phase after forwarding each wheel](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/input_handler.cc#L718-L751).
With a blocking listener, a single dispatch often took 33 ms. At
100 px every 4 ms the pending amount routinely exceeded the 300 px cap.
Three concurrent commands delivered the full distance in a prototype
but Chrome combined two into a 400 px DOM event. Reject that variant.

Allow one extra command, each capped at 300 px, only when matching
unmodified notch input continues across reads during a successful
matching dispatch that took at most 150 ms. Require a lone pending
report. Keep one command after stalls, on isolated bursts and when a
key is waiting. Never carry distance forward after sending the pair.
Both commands use one committed viewport. Hold later pointer work and
resizes through both replies, including on error. Horizontal navigation
requires both wheel events to reach a boundary without cancellation.
The four-tick threshold and the stale report deadline are unchanged.

### Measurements with a running screencast

Use Node 24 on CPUs 20,22,24,26, the preceding 800×600 input setup and
a fresh browser per run. Make the data page body 30,000 px square with
a repeating 45 degree black to white gradient every 37 px. Start a PNG
screencast with 4096 caps and immediate ACKs. After 60 ms inject 100
separate SGR 67 or 65 presses at (5,6) with 4 ms sleeps. Then inject
CSI 119u and wait 340 ms. Measure time from that key to sending
rawKeyDown. Verify keydown last and no history lookup. For ordinary
speed use 12 reports with 50 ms sleeps. Use a passive capture listener
to log deltas, except on stopped runs where it also prevents default
and stops immediate propagation. Run ABBA. Values are medians of two
processes per version. Other tests ran concurrently.

| Case | CSS px | PNG events | Key ms | Node CPU ms | Wheel bytes |
|---|---:|---:|---:|---:|---:|
| Horizontal | 4,000 → 9,900 | 15 → 28.5 | 17.19 → 19.74 | 40.78 → 75.66 | 1,484 → 4,558 |
| Vertical | 7,700 → 9,750 | 28.5 → 30 | 24.14 → 23.14 | 64.67 → 83.24 | 2,915 → 4,346 |
| Horizontal, stopped | 4,000 → 9,600 | 1 → 1 | 31.26 → 26.55 | 26.14 → 30.50 | 1,484 → 4,717 |
| Horizontal, stopped, line | 2,000 → 2,000 | 1 → 1 | 32.51 → 33.34 | 29.08 → 26.26 | 1,482 → 1,482 |
| Horizontal, 50 ms | 1,200 → 1,200 | 13 → 13 | 1.08 → 1.05 | 36.12 → 34.62 | 1,272 → 1,272 |

CSS px is scrollX or scrollY except on stopped runs, where it is the
sum of received deltas. Bytes count serialized mouseWheel method and
params only. More distance costs CPU and traffic. The following key can
take longer. Comparing PNG event counts cannot establish terminal FPS
or input-to-display latency. No physical trackpad, SSH or ARM64 timing.

In a separate run block the first wheel handler for 240 ms, on each
axis with default prevented, using Node 22, 24 and 26. All six runs
sent a single 300 px command on recovery. Pairs resumed only after
the following successful dispatch. No observed DOM delta exceeded
300 px in these trials. Chrome retains control over event coalescing.

Node 24 passed 480 tests with three macOS skips. Node 22 and 26 passed
169 tests each with the input, headless, viewport and CDP suites. In a
separate Node 24 check reject either of two sendRaw calls and hold the
other. A queued mouse press waited for the remaining reply in both cases.
