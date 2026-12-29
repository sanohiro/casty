# Frame delivery and input experiments

The [OSS index](../oss-references.md) links the upstream implementations.
These trials start at `d456290` on a Ryzen 9 5950X, Linux x64 under WSL 2,
Node 22.24.0, 24.18.0 and 26.15.1. Other processes were active. Wall
times are noisy. ARM64 checks use QEMU for correctness and generated
code only. No rendering thresholds, dependencies or transports changed.

Use the scripts from this checkout against both trees, with the relevant
Node binary first on PATH. Use a fresh directory for the archive.

```sh
base=$(mktemp -d)
git archive d456290 lib bin package.json | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
export CASTY_TEST_HEADLESS_SHELL=/absolute/path/to/chrome-headless-shell
```

## Pausing an animation during address editing

[FreeRDP Shadow](https://github.com/FreeRDP/FreeRDP/blob/f7bb5b712d625c4213db35ec2b3d2688cf971ff7/server/shadow/shadow_client.c#L3251-L3274)
limits outstanding frames. [Chrome 159](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2019-L2040)
already skips encoding when its window is full. Starting a stream
[changes the session ID and resets the count](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1663-L1669).
A Node 24 CPU profile of two 3.5 s pauses on a lighter canvas showed
mainly idle time (7,251 samples), GC (26) and Buffer string conversion
(22 at the busiest site). Chrome kept sending bursts of invisible images.

Keep the 250 ms check. A lone frame still drains, but a hidden animation
stops getting fresh credit. Input or a redraw after editing releases the
held replies immediately. The timer covers a change in visibility without
either event. A resize that needs a repaint still reports the page as
visible. Skip the forced screenshot at the end of motion while hidden.

```sh
# Run each case against base, candidate, candidate, base.
node scripts/v8/paused.mjs "$root" motion 3100 2
node scripts/v8/paused.mjs "$root" detect 1100 2
node scripts/v8/paused.mjs "$root" input 810 3
node scripts/v8/paused.mjs "$root" visible 900 2
```

Chrome Headless Shell 159.0.8154.59, Node 24, CPUs 17,19,21,23. Medians
of four intervals per revision, six for input. Count screencast events
and Base64 bytes, including frames still in flight. CPU is in ms over
the interval, from process.cpuUsage and Chrome SystemInfo.getProcessInfo.
Resume measures the first onFrame callback after redraw or motion plus
a page change. Check the settled PNG against a separate screenshot.
No terminal, SSH or physical display time is included.

| Case | Frames | MB | Node CPU | Chrome CPU | Resume ms |
|---|---:|---:|---:|---:|---:|
| Motion to detection | 38 → 6 | 21.00 → 2.87 | 163 → 25 | 3,590 → 2,505 | 43.8 → 43.5 |
| Detection only | 15 → 3 | 0.040 → 0.008 | 18 → 9 | 880 → 875 | 50.9 → 54.2 |
| Input during motion | 9 → 3 | 8.58 → 2.86 | 56 → 23 | 1,275 → 1,140 | 43.7 → 52.7 |
| Visible control | 48 → 52.5 | 45.74 → 50.02 | 224 → 216 | 2,420 → 2,075 | 64.1 → 59.0 |

The input delay increase did not repeat in eight more intervals on each
side (42.7 → 40.6 ms). On 22 and 26 the six-interval input results were
40.2 → 40.7 and 35.5 → 40.2 ms. All three versions gave 9 → 3 median
frames in that case. All 76 final PNG comparisons passed. Adopt for less
hidden work. No consistent latency benefit or visible throughput gain
was established. Returning just one acknowledgement per timer tick
still allowed about 15 frames over a 3.2 s pause on the lighter page.

## Stream switching trials

[Moonlight Web](https://github.com/linckosz/moonlight-web/blob/bc508449abdbcc1ae1a7d3fbf3339443d7328939/backend/native-host/src/core/InputAdmit.h#L280-L321)
can advance the images immediately following a press. In casty, test
whether changing CDP command order can reduce the delay until the first
image that actually contains a click. On Node 24 and Chrome 159, alternate
red and blue on click at (200,200) in a 1280×720 viewport. Call noteMotion
and dispatch press and release in order without waiting for the switch.
Check each PNG against the two reference captures. Redraw to return to
detection, wait 115 + (31 × iteration mod 25) ms and repeat. Skip four
warmups per process. No terminal output.

- Submitting the start immediately after the stop without waiting for its
  reply reduced median switch time from 3.1 to 2.2 ms. The correct image
  arrived in 41.2 → 56.7 ms (48 clicks per variant). A version waiting
  for the switch before the press also got worse.
- Yielding one setImmediate before stopping detection allowed pointer
  dispatch to get ahead. Under load, median time to the correct image
  fell 57.9 → 41.0 ms over 64 clicks per variant, but another 96 clicks
  gave 37.5 → 39.3 ms and p95 rose 72.0 → 80.7 ms.

Keep the existing ordering in both cases.
