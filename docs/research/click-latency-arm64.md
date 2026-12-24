# When does a faster mouse press change the next frame?

[Linux x64 terminal experiment](click-latency-x64/README.md) · [ARM64 runner](click-latency-arm64.mjs)

The original static patch benchmark submits both button edges together. A page
that paints on click waits for release. Press-side work can finish while the
button is held. A page that paints on mousedown has a different critical path.

## Reproduction

Product de4fac351c270e6aadcd4f51456d4ad17047b49d, Apple M1, macOS 27.2.1,
Node 24.1.0, Chrome Headless Shell 159.0.8154.112, 800 × 600. From the
repository root with dependencies installed, set CASTY_TEST_HEADLESS_SHELL
to select a specific browser or use the managed shell. Each command starts
a separate browser with a temporary profile. JSON lines go to stderr.

```sh
run() { node docs/research/click-latency-arm64.mjs "$@" >/dev/null; }
# suite, rounds, gap ms, offscreen spans, inputs, hold ms, marker
run wire 20 245 0 0 0 repeat 2>wire.jsonl
run query 20 122 30000 1 0 vary 2>query.jsonl
for size in 0 30000; do
  for hold in 0 60; do
    run input 20 245 "$size" 1 "$hold" vary 2>"input-$size-$hold.jsonl"
  done
done
run input 20 100 30000 1 60 down 2>down.jsonl
```

Five baseline warmups, then 20 blocks of five variants. Rotate the start
and reverse traversal on alternate blocks. Jitter the pause by up to 9 ms
between blocks. These are within-process comparisons. A single process per
series and 20 samples per variant give limited precision, particularly for
p95 (19th sorted sample). Keep all timed observations.

Timestamp the first matching screencast callback before decoding its PNG.
Check the marker RGB at (160,110) and one trusted mousedown, mouseup and
click in order with buttons 1, 0 and 0. The repeat fixture alternates colors.
The other fixtures change the green channel every time. The runner uses a
direct CDP client with a warm motion stream. It excludes terminal parsing,
the shared host, Kitty output, physical display and the cold stream switch.
Do not subtract these numbers from Linux terminal measurements. This study
measures latency only. CPU, bytes, throughput and whole-frame equality
remain unmeasured here.

## Where serialization happens

Start the clock before checking for a picker. Dispatch directly through
the CDP client. Count a release as early if its underlying send starts
before the press promise resolves. Times in ms.

| Wire control | Early releases | Release ACK median | PNG median / p95 |
|---|---:|---:|---:|
| Original | 0/20 | 1.49 | 5.71 / 6.77 |
| Skip picker | 0/20 | 1.13 | 5.45 / 6.09 |
| Promise.all on public send | 0/20 | 1.45 | 5.66 / 6.46 |
| Both sends inside one viewport task | 20/20 | 1.19 | 5.68 / 6.04 |
| Same task and skip picker | 20/20 | 0.80 | 5.11 / 7.66 |

The public send method queues pointer events behind the preceding viewport
task. Removing an outer await leaves this ordering intact. Even true overlap
saved 0.30 ms at the release ACK and only 0.03 ms at the median frame in
this run. A fixed target permits an experiment that would be risky with
real press failures, navigation, dialogs, drag ownership and viewport changes.

## Selector order

With 30,000 spans and one input, median probe / PNG times were 1.30 / 6.46
ms for `select:open,input:open`, 1.33 / 6.66 for `:is(select,input):open`
and 0.98 / 6.22 for `:open:is(input,select)`. Only the selector string changes
in the last two controls. Both keep the style check and active shadow/frame
traversal. The result is specific to this Chrome build and DOM. It does
not establish a general selector evaluation order.

### Why focus alone fails

On a fresh document, insert a button named go, a second button named under,
a date input and a single select. In a user-gesture evaluation, attach a
counter to under, call showPicker on the date input from go's click handler,
then focus and click go. Repeat with the select. After 100 ms the active
element was still go, and both the original and open-first queries detected
the picker. Sending the trusted press and release directly at under advanced
the counter from zero to one in both cases. Do not bypass the guard even
when the focused element is a button.

Reproduce on the local fixture with
`CASTY_CHECK_GUARD=1 node docs/research/click-latency-arm64.mjs wire 0`.

## Input queue and button hold

Feed parsed SGR press and release tokens to startInputHandling. Keep the
normal click counter, queue, mouse dispatch and post-release copy path.
The early variant additionally calls noteMotion at the start of the picker
probe. The noCopy variant suppresses page copy retrieval. The clock starts
immediately before release for click feedback and before press for
mousedown feedback. All pages in this table contain one offscreen input.
A zero hold sends both tokens in the same turn. Times are median / p95 ms
to the matching PNG.

| Trigger | Spans | Hold ms | Original | Open first | Skip | Early motion | No copy |
|---|---:|---:|---:|---:|---:|---:|---:|
| click | 0 | 0 | 5.71 / 6.13 | 5.95 / 6.19 | 5.64 / 6.56 | 5.78 / 6.47 | 5.77 / 6.46 |
| click | 0 | 60 | 5.13 / 5.73 | 5.11 / 5.42 | 5.01 / 5.26 | 5.11 / 5.76 | 5.08 / 5.57 |
| click | 30000 | 0 | 6.75 / 7.15 | 6.47 / 6.88 | 5.89 / 6.26 | 6.70 / 7.38 | 6.78 / 7.28 |
| click | 30000 | 60 | 5.06 / 5.24 | 5.11 / 5.61 | 5.14 / 5.59 | 5.04 / 23.61 | 5.06 / 5.45 |
| mousedown | 30000 | 60 | 6.56 / 6.91 | 6.11 / 6.65 | 5.34 / 5.87 | 6.54 / 6.91 | 6.43 / 6.96 |

[All 700 observations](click-latency-arm64.csv) matched the expected
marker and event sequence. All began in motion mode. In the CSV, down_ms
starts at press injection, hold_ms ends at release injection and ack_ms
uses the same origin as frame_ms. The last two are relative to the start
of the probe for wire and query. Early indicates release sent before the
press reply. Miss counts intervening nonmatching frames.

At 60 ms hold, Chrome acknowledged the press before release in all 300
trials. In the mousedown series the matching frame also preceded release
100/100 times. Changing selector order saved 0.45 ms on the large
mousedown fixture and 0.28 ms on the large immediate click. On the small
immediate click the median went up 0.24 ms. With a held click there was
no consistent improvement after release. Compare variants within each
row since the mousedown series uses a shorter inter-trial pause.

Keep the original input path. Retain the selector as a candidate for
large DOMs. Measuring DOM size on every click could itself cost more
than the observed gain. Before proposing a change, repeat on real layouts,
other Chrome versions and a terminal, and check nested pickers and input
ownership. Separate press feedback, release feedback and first updates
after idle in future comparisons.

In a separate exported copy, changing only the selector string in lib/pickers.js
to `:open:is(input,select)` passed all 56 tests in
`CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell node --test test/headless.test.js test/input.test.js`
including the real single-select and date-picker cases.

## What the x64 terminal comparison adds

The [four balanced rounds](click-latency-x64/README.md#primary-results)
showed 19.50 ms for casty and 17.40 ms for TWeb with the two edges injected
together. The Linux [controls](click-latency-x64/README.md#controls)
found 17.40 vs 16.80 ms from release after an 8 ms requested hold, with
the combined shortcuts also at 17.40 ms. The residual 0.60 ms is below
the polling interval. Hold time and terminal scheduling phase both changed.
Delaying input deliberately would cost the user time.

The [separate x64 write-order study](click-latency-x64/wire.md)
confirmed that removing the outer await alone still serialized all 20
mouse pairs. Sending both commands inside one queue task gave a visible
median of 19.60 ms against 20.00 ms in the concurrent control with the
picker check intact. Both orders favored pairing, but two runs and 1 ms
polling leave the magnitude uncertain. On both CPUs the protocol reply
came earlier. Neither experiment demonstrates a reliable user-visible
benefit large enough to accept changed failure behavior.

With changing colors the original gap was 3.00 ms. Reducing kitty input
and repaint delays on the repeating patch improved both tools while leaving
a 2.50 ms gap. Terminal delay is substantial in absolute terms. The trace
alone cannot attribute the difference to either CDP or Electron.

## Switching out of detection mode

[Transition observations](click-latency-switch.csv) use stream.redraw()
before the gap to restore detection mode and request an exact image. This
exercises the real switch without waiting for the inactivity timer. Actual
long idle, pointer traffic, power state and display timing can differ.

```sh
CASTY_REDRAW_FIRST=1 run input 20 155 0 1 0 vary 2>cold-0-vary.jsonl
for marker in down vary; do
  CASTY_REDRAW_FIRST=1 run input 20 155 30000 1 60 "$marker" 2>"cold-30000-$marker.jsonl"
done
for edges in '0 vary' '60 down' '60 vary'; do
  set -- $edges
  run restart 20 115 0 1 "$1" "$2" 2>"restart-$1-$2.jsonl"
  run strategy 10 155 0 1 "$1" "$2" 2>"strategy-$1-$2.jsonl"
done
run delay 20 115 0 1 0 vary 2>delay-0-vary.jsonl
run delay 20 115 0 1 60 down 2>delay-60-down.jsonl
```

On the small immediate click, the original path took 14.59 ms and
received an intermediate frame in all 20 trials. On the large mousedown
fixture, moving noteMotion before the picker check increased the median
from 6.48 to 16.37 ms. Synchronous inspection of the first PNG could itself
delay the next callback, so the three follow-up suites timestamp arrivals
and defer PNG inspection by 75 ms. All three use the small fixture. The
parentheses count trials with at least one earlier nonmatching frame. A
held click may receive that image before release.

Keep the capture barrier and stop request. Intercept only the new motion
stream start. Wait for an edge response with a 4 ms timer as a fallback,
or schedule a timer directly. Requested timer durations are approximate.
Each cell gives the median in ms across 20 trials.

| Trigger | Original | Press ACK | Release ACK | 1 ms | 2 ms |
|---|---:|---:|---:|---:|---:|
| Immediate click | 16.65 (20) | 18.07 (19) | 16.16 (15) | 16.81 (13) | 18.45 (13) |
| Mousedown | 10.97 (13) | 14.27 (15) | 22.76 (9) | 13.15 (16) | 19.27 (11) |
| Click after 60 ms | 5.06 (20) | 5.03 (20) | 5.20 (20) | 5.08 (20) | 5.09 (20) |

| Trigger | Original | 4 ms | 6 ms | 8 ms | 10 ms |
|---|---:|---:|---:|---:|---:|
| Immediate click | 17.83 (19) | 20.04 (9) | 21.47 (8) | 22.23 (7) | 24.09 (2) |
| Mousedown | 11.55 (15) | 17.81 (10) | 21.21 (7) | 24.54 (5) | 24.89 (4) |

Fewer nonmatching frames can coincide with **later** matching frames.
Deferring the stream start for this purpose looks counterproductive.

### Still capture and prior motion

The capture control suppresses motion notifications and keeps normal
input-triggered screenshots. AfterUp also suppresses the forced screenshot
until release acknowledgement. Both retain idle detection and delayed
capture. A screenshot can block a queued release. The lead controls call
noteMotion 8 or 24 ms before injecting the press, modeling an existing
motion signal without moving the pointer or changing the page. These are
opportunity estimates. No future click is known to the program. The current
input path already calls noteMotion on pointer movement.

Medians in ms, 10 trials per cell. Parentheses have the same meaning as above.

| Trigger | Original | Capture | AfterUp | 8 ms lead | 24 ms lead |
|---|---:|---:|---:|---:|---:|
| Immediate click | 16.46 (10) | 65.89 (10) | 32.55 (0) | 6.23 (0) | 5.50 (0) |
| Mousedown | 5.55 (2) | 29.32 (0) | 33.38 (0) | 7.53 (0) | 5.48 (0) |
| Click after 60 ms | 5.21 (10) | 37.47 (10) | 30.01 (0) | 5.14 (0) | 5.21 (0) |

All 950 additional trials passed the same RGB and trusted-event checks.
On immediate clicks, screenshot capture increased the median release ACK
from 1.37 to 17.71 ms. Waiting until release removed that queue cost
(1.26 ms) but the matching PNG still arrived late. A 24 ms lead approached
the warm path on immediate clicks. With a 60 ms hold the press already
provides a lead. Independent mousedown baselines varied from 5.55 to
11.55 ms, so small differences between runs are unreliable.

Retain the existing switch on input. The relevant follow-up is to measure
how often an actual click arrives with no recent pointer movement and both
edges together. Test those cases separately from ordinary motion followed
by a held click. Extending full-rate capture would also need CPU and byte
measurements on busy pages.
