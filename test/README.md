# Testing casty

Use Node.js 22 or later. Run `npm install` from the repository root, then run the test suite.

```sh
npm test
```

[Linux Chrome compatibility](../.github/workflows/linux-chrome.yml) runs on
pull requests, every Monday at 03:23 UTC and on manual dispatch. Each job
uses the managed installer to fetch the latest stable Chrome Headless Shell
on Linux x64 and runs the suite on Node.js 22 or the latest LTS. The job
summary records both versions. Native Kitty and macOS tests remain separate.

For [HTTP Basic authentication](../docs/http-basic-auth.md), run the following
with a disposable browser profile created by the test. The loopback server
checks cancellation, a redirect, and a new tab that submits a form and
retries with the original POST body.

```sh
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell node --test test/http-auth.test.js test/input-transitions.test.js test/urlbar.test.js
```

For navigation failures, run the following with a disposable profile.
A loopback HTTP server closes the connection on a link click. The test
checks the error, Back, a blocked port entered in the address bar and a
successful return to the local page. The HTTPS test needs OpenSSL.

```sh
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell node --test test/navigation-errors.test.js test/certificate.test.js test/input-transitions.test.js
```

Run `python3 scripts/e2e/tty-input.py` on Linux or macOS to simulate slow
inline output. It sends 512 KiB through a PTY drained by up to 4096 bytes
every 2 ms, injects input after output starts and checks ordering during
resize, cleanup and frame replacement. It tests plain and tmux-wrapped bytes
without a running multiplexer. The time measures stdin delivery to Node,
excluding Chrome and terminal painting. On Linux x64 with Node 22, 24 and
26 the original single write took 268–274 ms to admit input. Five sliced
runs per configuration had a median of 4.4 ms.

Run `node scripts/e2e/input.mjs` with a managed shell or
`CASTY_TEST_HEADLESS_SHELL` to time 120 overlapping W/D key events in
each of four scenarios. A disposable local Chrome page timestamps the
events. The script checks key order and counts, records total wheel delta,
and reports the time from decoded input to the page handler. It excludes
terminal I/O and display latency. P95 and P99 require 20 and 100 valid
samples respectively. The same thresholds apply in the actions and
transport benchmark JSON.

Linux x64, Chrome 159, 1280×720 animated canvas, one 100 px wheel tick
after each key event, approximately 60 ticks/s. A Node 24 baseline
delivered 6400 of 12000 px with 166 ms P95. Coalescing matching ticks
across plain letter releases preserved all 12000 px, with P95 of 64,
55 and 59 ms for Node 22, 24 and 26 respectively. Each runtime delivered
all keys in order. These figures depend on renderer load and scheduling.

### Monaco Editor

Run `node scripts/e2e/editor.mjs /path/to/monaco-editor/min/vs` with
a trusted local copy of monaco-editor 0.52.2 (AMD build). For example,
unpack `npm pack --ignore-scripts monaco-editor@0.52.2` in a temporary
directory and pass its `package/min/vs` path. No project install is
required. The script serves the assets on loopback for the trial and
uses a disposable browser profile.

Check JavaScript member suggestions, Down and Enter, Ctrl+Space and
Escape. Reopen with a dot, type `wi`, then send Tab and `; //日本語`
without pausing. Only the final Japanese newline trial disables quick
and word-based suggestions. Use default casty key bindings. Append
`--direct-dot` to bypass the input queue for both dots via dispatchKey.
Timings cover decoded input to the suggestion DOM (polled every 5 ms)
or Monaco model change. Compare `rowMsByTrigger` (focused row with layout)
with the later `visible` class. See [video, capture and completion trials](../docs/v8/interactive-latency.md)
for reproduction and limits. The test also checks the final IME coordinates and
a running screencast. During the Japanese burst, `watch.requestBytes`
counts the JSON method and params of caret requests, excluding setup,
replies and transport headers. `watch.rowMs` measures from Enter to
the first reported position on that row. OS composition, terminal drawing
and remote language servers are outside this test.
See [caret and frame replay results](../docs/v8/oss-performance-7.md#caret-traffic-input-bursts-and-editor-frame-replay).

### Canvas and SVG

Set `CASTY_TEST_HEADLESS_SHELL` to an absolute shell path. Run
`node scripts/e2e/drawing.mjs . 1`, replacing the dot with another
checkout containing its dependencies to compare revisions. Repeat with
4 and 8 reports per read. The script sends a pixel press, waits 45 ms,
then sends 120 moves in batches spaced by 4 ms times the batch size.
A PNG screencast is acknowledged immediately. Check a painted Canvas
endpoint, monotonic trusted drag positions, SVG coordinates, release
and the next key. RMS compares the interpolated stroke with the original
sine wave at all 120 x positions. See the [results](../docs/v8/oss-performance-7.md#canvas-strokes-and-svg-drags).

Add `--samples` to draw with the real positions returned by
`getCoalescedEvents()` on a temporary local file page. Compare
`sampleRms` with `rms` computed from the outer pointermove events.
`predicted` counts predictions separately. Add `--raw` to also count
pointerrawupdate callbacks. Test that listener separately since it can
change dispatch timing. See [Blink input measurements](../docs/v8/oss-performance-7.md#blink-pointer-history).

For release testing, run the suite on Node.js 22, 24 and 26 with the browser and Kitty checks enabled as described below.

The hover integration tests automatically use an installed casty-managed headless
shell. To select another shell, set `CASTY_TEST_HEADLESS_SHELL`:

```sh
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell node --test test/hover.test.js
```

Set an explicit shell path to include navigation, hints, tabs, multi-window
and media integration tests.

```sh
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell npm test
```

On macOS and Linux, browser tests skip when their required shell is unavailable.
The tests do not download a browser. To include the native Kitty parser test,
set `CASTY_TEST_KITTY` to the kitty executable. For example, on macOS run

```sh
CASTY_TEST_KITTY=/Applications/kitty.app/Contents/MacOS/kitty \
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell npm test
```

The parser test checks six chunked transfers, one visible image after each
transfer, reuse of two image IDs and release of both images on screen clear.
It runs without opening a terminal window.

The hover tests feed synthetic SGR pixel and cell reports into the production
input handler, run the production CDP command queue and capture loop against a
real Chromium process, and inspect the pixels in the emitted Kitty frames.
Both inline and file transfers are exercised. Cases cover enlarged startup,
shrinking and restoring cell sizes, stationary and continuous hover, delayed
hover painting, split mouse reports, clicks, drag selection, and wheel scrolling
in both directions without changing the scroll distance. Screencast
notifications are also suppressed to check that input-driven refreshes work.
The native Ghostty motion code `34` is exercised without a preceding press,
alongside standard code `35`; input tests preserve real button holds and releases.
Stationary hover is checked on rows 2 and 5 of a seven-row list through repeated
captures after enlargement, shrinkage, and reset. Compositor metadata is checked
as well as image pixels: taking a screenshot must not switch the viewport size.
Viewport queue tests also check that input waits for both metrics and visible
size updates, and that navigation restores the complete viewport.

With an explicit shell, the tab regression also runs the CLI in an isolated
profile. It decodes every inline page frame while opening, switching and
closing two solid-color pages, and checks for a cleared display or an
intermediate blank frame. The test also exercises background links, tabs
opened by Chrome, per-tab confirmations, favicons, and bottom-row clicks.

The multi-window regression starts two CLIs simultaneously with the same
profile. It checks site storage, popup ownership, simultaneous middle-clicks
on identical links, conflicting bookmark edits, and Chrome's lifetime when
a terminal quits or disconnects unexpectedly.

These tests check the input-to-image bridge. Native terminal mouse reporting and
Kitty rendering still require a check in the target terminal on its actual OS.

To diagnose a native hover failure, launch the local build with:

```sh
CASTY_TRACE_MOUSE=1 ./bin/casty https://github.com/sanohiro/casty
```

The startup message shows a temporary `casty-mouse-*.jsonl` file. It records
terminal mouse reports, mapped pointer coordinates, CDP completion, capture
timings, and frame transmission. Keyboard input and page contents are not
recorded. Reproduce the problem, including font-size changes, then quit with
Ctrl+Q before inspecting the log. Tracing is disabled by default.

In motion mode, compare `timings.castIntervalMs` across Chrome versions.
Each `cast-frame.intervalMs` measures the gap between callbacks on the
same stream using Node's monotonic clock. The first frame after a stream
switch has no interval. Gaps include any time without page changes.

`timings.castTimestampOffsetMs` summarizes signed `cast-frame.offsetMs`
values (formerly `ageMs`). It replaces `castAgeMs`, which discarded
negative values. Use it only to debug metadata. [Chrome 140](https://github.com/chromium/chromium/blob/140.0.7339.207/content/browser/devtools/protocol/page_handler.cc#L174)
samples wall time when building the metadata. [Chrome 159](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L169-L202)
uses a frame reference time that may reflect an upcoming display deadline.
Subtracting this timestamp from receipt time can give negative values.

`frame-sent.queueMs` measures the latest frame's wait before preparation.
`prepareMs` includes comparison and output submission. Inline writes may
continue asynchronously. `frame-ack.wait` times each outstanding frame
from submission to its DA1 reply in order. None measures display time.
`npm run bench:transport` reports these distributions and intervals between
submissions under `timings`. P95 needs 20 samples and P99 needs 100.

An earlier test used a local 800 × 600 page changing its background
on each animation frame with tracing enabled. It started in motion mode,
let detection resume and called `noteMotion()` at 3.2 s, stopping 600 ms later.
With playback detection off on Linux x64 and Node 24.18.0, both runs recorded
156 motion frames and 154 intervals across two streams.

| Headless Shell | Median receive interval | Median timestamp offset |
|---|---:|---:|
| 140.0.7339.207 | 16.64 ms | +4 ms |
| 159.0.8154.59 | 16.71 ms | −10 ms |

Add `CASTY_TRACE_PERFORMANCE=1` to the command above to sample Chrome's
Performance domain about once per second on the active stream. Compare
`page-performance` events with `frame-sent` and `frame-ack`. Duration
fields are interval deltas in milliseconds and may overlap. Heap bytes
and DOM node counts are snapshots. Counter resets start a new baseline.
The sampler stops on stream cleanup or unsupported CDP commands.
Leave this off for normal timing runs.

To save diagnostics in a shared checkout, create a log directory and select it
with `CASTY_TRACE_DIR`:

```sh
mkdir -p .local-logs
CASTY_TRACE_MOUSE=1 CASTY_TRACE_DIR="$PWD/.local-logs" ./bin/casty https://github.com/sanohiro/casty 2>.local-logs/bcon.log
```

The stderr log and `casty-mouse-*.jsonl` trace are both saved in `.local-logs/`,
which is ignored by Git. Standard output remains attached to the terminal.

## Video playback diagnostics

From a source checkout with `npm install` completed, leave only the affected
tab open in casty. Run this command at the repository root as the same user
who started casty. Keep the video open for the ten-second sample.

```sh
node scripts/diagnose-playback.mjs
```

Check `.local-logs/playback-*.json` for codec support, playback state,
media errors and Linux audio output. The script does not navigate the page.
For PulseAudio, run `pactl info` as the same user to check connectivity.

## End-to-end check in a real terminal (macOS)

```sh
npm run e2e -- [--terminal NAME] [outDir]
npm run bench:transport -- [--terminal NAME] [--runs N] [outDir]
npm run bench:actions -- [--terminal NAME] [--reps N] [outDir]
npm run e2e:checks -- [--terminal NAME] [--only name,...] [outDir]
```

Choose `ghostty` (default), `kitty`, `wezterm`, `iterm` or `rio`. Install the
managed headless shell first by running `./bin/casty` once. The local harness
links to `~/.casty/browsers`. For example, run `npm run e2e:checks -- --terminal kitty`.

`e2e` opens a terminal window running casty on a local test page and checks,
from captures of that window only: the startup frame and selected transport, a
click, scrolling without blank frames, resize, address-bar navigation, and
quit. `bench:transport` runs casty with `CASTY_TRANSPORT=inline` and `file`
alternately on a photo-like page and reports idle wheel-to-frame time, frame
rate, and input lag while scrolling. `bench:actions` times hover, clicks,
typing, PageUp/PageDown, hints, link navigation and back on a light, a
photo-like and a busy (animated) page, split into input delivery (the page
reports its event handler time) and the first frame after it.
`e2e:checks` checks correctness: clicks land where targets are drawn (located
in a capture of the window; error in CSS px) when idle, while frames come from
the motion stream, after scrolling, resizing, kitty font size changes and
back; drag selection, double click, copy, OSC 52 paste, a slider; hints
(including more than 49 links, input focus and Esc); and the address bar
(search, Japanese, long URLs, bookmarks, edit keys, click to place the cursor,
paste/copy, emoji, resize while editing). In kitty it also reads the screen
text over remote control.

Local runs serve test pages locally and use a throwaway HOME with a separate
profile, configuration and bookmarks. The checks save and restore clipboard
text. OSC 52 reads depend on the terminal and its permissions.

Input is injected through a pty relay (`scripts/e2e/relay.py`), so no
Accessibility permission is needed and no keystrokes reach other apps. The
terminal running the script needs the Screen Recording permission. The window
takes focus while the check runs. Screenshots and reports go to `outDir`.

### macOS Retina checks on 2.x

Baseline `881382a` and iTerm2 retests used an M1 Mac with its Retina display, macOS
27.2.1, Node 24.1.0 and Chrome Headless Shell 159.0.8154.59. Run `e2e`
and `e2e:checks -- --only accuracy` for each terminal. The latter injects
PTY reports at targets located in window captures. It excludes physical
mouse reporting. The limit is 1.6 CSS px per axis.

| Terminal | Auto transfer | Basic checks | Accuracy checks | Max error (CSS px) |
|---|---|---:|---:|---:|
| Ghostty 1.4.0 | shm | 7/7 | 5/5 | 0.7 |
| kitty 0.45.0 | shm | 7/7 | 8/8 | 0.7 |
| WezTerm 20240203 | file | 7/7 | 5/5 | 0.4 |
| iTerm2 3.7.10 | shm | 7/7 | 0/5 → 5/5 | 4.7 → 0.2 |

The arrows show the iTerm2 results before and after the fixes.

With the shell, native kitty and macOS shm checks enabled,
`node --test --test-concurrency=3` passed 329 tests and skipped 11
Linux checks. Two default-concurrency runs timed out once each, first
closing a popup and then observing config creation. The tab suite passed
in isolation. The config timeout also reproduced in isolation on
unmodified `881382a`. The final run after the comparison changes used
Headless Shell 159.0.8154.112 with the same concurrency and options.
It passed 334 tests, skipped 11 and had no failures.

- At zoom 2.25, the image and text both started 10 device pixels from
  the left edge. Clicks used to land 4.4–4.7 CSS px to the right.
  After the fix, all 30 targets passed across idle, motion, scroll,
  resize and history navigation. The file and inline idle retests also
  stayed within 0.2 CSS px (five and six visible targets respectively).
- With local tmux 3.8a, capture the window every 65 ms during startup
  and check the PTY output. A late DA1 reply used to appear as
  `^[[?64;1;2;4;6;17;18;21;22;52c` before the first page. The reply
  still arrived after the fix and no longer echoed.
- Run `npm run bench:actions -- --terminal iterm --reps 1 --verify`.
  Cold clicks on light and heavy pages previously missed both the
  frame and visual samples. All six clicks across light, heavy and busy
  pages now have both samples. Check for a `frame-sent` patch with
  zero images and zero payload bytes when removing the last overlays.

For a local inline comparison, draw a 1000 × 540 canvas of 5 px colored
tiles and three separated 50 CSS px squares. Change green to red, blue
and back to green. Direct and local tmux captures matched full redraws
pixel for pixel in the page interior. Red and blue each used three patches
(13,628–13,632 base64 bytes versus 751,800–751,804). Keep SSH checks separate.

On the baseline, enable adaptive resolution without tmux and pan for 3.5 s.
The render scale changed from 1 to 0.75 to 0.5 and returned to 1.
All four corners stayed filled at half scale. The viewport stayed at
880 × 551 CSS px, DPR 2.25, and repeated clicks reported (824, 471).
The idle page interior matched the initial capture within one RGB level.

### Retina throughput under output pressure

For the current policy see [Recovery from a late comparison](#recovery-from-a-late-comparison).
The initial throughput and CPU measurements below predate that change.

On the same M1, run `python3 scripts/e2e/retina.py` with the managed
shell or `CASTY_TEST_HEADLESS_SHELL`. Use `--runs 2` to repeat in reverse
order. Each four-second scene moves a 48 × 48 square every 33 ms. The
pan also moves a 900 × 200 block of random pixels. The CSS viewport is
800 × 600 at DPR 2. Both features are switched through their environment
variables. Chrome and casty choose the render scale during the run.

The PTY counts DA1 replies sent back to casty and reads inline bytes
including command framing. At 40 Mbit/s it adds 10 ms before replying.
The uncapped reader adds no delay. These are single runs without SSH,
terminal decoding or display timing.

| PTY | Partial | Adaptive | Square replies / MB | Pan replies / MB | Pan scale |
|---|---|---|---:|---:|---|
| 40 Mbit/s | Off | Off | 25 / 19.62 | 25 / 19.65 | 100% |
| 40 Mbit/s | On | Off | 119 / 0.081 | 24 / 19.14 | 100% |
| 40 Mbit/s | On | On | 119 / 0.081 | 94 / 19.36 | 100 → 75 → 50 → 100% |
| Uncapped | Off | Off | 114 / 88.67 | 120 / 93.47 | 100% |
| Uncapped | On | Off | 115 / 21.06 | 119 / 92.69 | 100% |
| Uncapped | On | On | 120 / 0.081 | 119 / 92.80 | 100% |

The square stayed at native resolution throughout. On the uncapped PTY,
88 of 115 and 120 of 120 updates used patches in the two partial runs.
The difference in bytes occurred without a scale change.

Run `python3 scripts/e2e/retina.py --recovery --runs 2` to lift the
40 Mbit/s limit and reply delay two seconds into an eight-second pan.
Both runs reached 75% at 213–221 ms and 50% at 331–342 ms from input.
After lifting the limit they returned to 75% in 1.36–1.45 s and 100%
in 2.89–2.98 s while still moving. The second run briefly dropped to
75% again at 7.36 s and recovered at 8.28 s from input.

For comparison, run the same canvas in Ghostty 1.4.0 using the macOS
harness with shm, a 16 pt font and an 816 × 574 CSS viewport at DPR 2.
Send `s` for the square and `p` for the pan, moving the pointer every
400 ms to keep motion mode active. Count `frame-ack` events for four
seconds after each key. MB here estimates binary PNG data in shared
memory from `frame-sent.bytes × 0.75`. Only names go through the PTY.

| Partial | Adaptive | Square replies / MB | Pan replies / MB | Square patches |
|---|---|---:|---:|---:|
| Off | Off | 119 / 67.44 | 119 / 67.54 | 0/120 |
| On | Off | 119 / 57.96 | 119 / 66.98 | 18/119 |
| On | On | 120 / 8.25 | 120 / 67.54 | 120/120 |

No pending frames were replaced. The pan took a median 4 ms to acknowledge
in all three runs and stayed at full resolution. These single runs show
variation in patch use on fast output. They cannot establish a throughput
gain from adaptive resolution on local shm.

### Continuous updates without input

On the M1, repeat the 40 Mbit/s inline PTY test with partial updates
enabled. Run each animation for seven seconds without pointer reports.
Count replies and PTY bytes from seconds three through seven, after
the two-second input hold expires. These are individual runs.

| Playback detection | Adaptive resolution | Square replies / MB | Pan replies / MB |
|---|---|---:|---:|
| Previous inline default, off | Off | 61 / 0.042 | 25 / 19.67 |
| On | Off | 121 / 0.082 | 25 / 19.62 |
| On | On | 122 / 0.081 | 103 / 19.90 |

With detection enabled, both scenes kept streaming beyond the input
hold. Only the adaptive pan reduced resolution, reaching 75% at 210 ms
and 50% at 343 ms. It returned to native resolution at 7.38 s.
Faster links can carry more data when streaming continues. In a separate
200 Mbit/s pan with adaptive resolution off, enabling detection increased
replies from 61 to 112 and traffic from 47.09 to 87.20 MB.

In two further runs per setting (off/on, then on/off), sample cumulative
CPU time with macOS `ps` at seconds three and seven. Sum the differences
for the casty sender and the Chrome process tree for the temporary
profile, including the window host when identified. The six sampled
PIDs stayed stable within each interval. The PTY reader and any real
terminal rendering are excluded. Playback detection stayed on.

| Scene | Adaptive | CPU seconds per 4 s | PTY replies | MB |
|---|---|---:|---:|---:|
| Pan | Off | 3.33, 3.33 | 22, 23 | 17.71, 18.05 |
| Pan | On | 1.33, 1.39 | 102, 101 | 19.73, 19.42 |
| Square | Off | 3.62, 3.62 | 89, 83 | 5.50, 5.11 |
| Square | On | 3.64, 3.64 | 121, 121 | 0.082, 0.081 |

Only the adaptive pan changed scale (100% → 75% → 50% → 100%).
The square stayed at native resolution in every run. The two off runs
sent seven and six full frames among the patches, unlike the preceding
square trial. The reason for this variation is unresolved. These samples
do not measure mobile decoding cost, battery use or displayed FPS.

### Default adaptive resolution on the M1

Repeat the four-second CPU sample above using a fresh profile with
`CASTY_ADAPTIVE_RESOLUTION` unset (default on), then compare with an
explicit `0`. Use a 16 px cell width and 100% page zoom. Test both
40 Mbit/s and an unthrottled PTY. In the latter case the reader adds
no artificial delay, but local output can still stall.

| Link | Scene | CPU seconds off → default | Replies off → default | MB off → default |
|---|---|---:|---:|---:|
| 40 Mbit/s | Pan | 3.32 → 1.30 | 25 → 102 | 19.41 → 19.70 |
| 40 Mbit/s | Square | 3.55 → 3.34 | 121 → 92 | 0.082 → 1.158 |
| Unthrottled, isolated | Pan | 3.44 → 3.44 | 121 → 121 | 94.25 → 94.20 |
| Unthrottled, isolated | Square | 3.59 → 3.68 | 122 → 117 | 0.082 → 3.181 |

The unthrottled repeat ran after all tests finished, default first.
Both scenes stayed at native resolution. Four full frames accounted
for the extra square traffic even without a scale change. In an earlier
unthrottled trial overlapping other tests, the default briefly reached
75% in both scenes. CPU seconds went from 3.41 to 3.37 for the pan and
3.57 to 3.72 for the square. These individual runs cannot establish
a consistent CPU penalty or a cause for the extra full frames.

At 40 Mbit/s the default pan dropped to 50% at 412 ms. The square also dropped
to 50% late in this trial (6.69 s) and returned to native at 7.42 s.
Scale changes require full frames, which can cost more than patching
a small moving area. Both cases recovered after motion ended.

### Native scale with adaptive resolution on and off

Repeat the unthrottled square alone on the M1 with partial updates on.
Run ON, OFF, OFF, ON twice, restarting casty for each trial. In a temporary
copy, time the call to `adapt` with `performance.now()` and trace the
partial update eligibility and retry timer when sending a full frame.
All eight trials stayed at native scale for the entire animation.

| Adaptive | Replies in seconds 3–7 | Sender and Chrome CPU seconds | Full frames in sample |
|---|---|---|---|
| On | 121, 121, 121, 121 | 3.58, 3.67, 3.68, 3.61 | 0, 0, 0, 0 |
| Off | 117, 122, 122, 121 | 3.65, 3.58, 3.57, 3.66 | 31, 0, 0, 0 |

The first 180 adaptation calls per ON trial took 0.304–0.337 ms total
per trial including timing overhead. In the 117-reply OFF trial, two
screencast arrivals were 139 ms apart. The later frame superseded a
pending comparison, triggering a one-second pause in patch comparisons
and 31 full frames (24.17 MB total traffic). The trace does not explain
the original stall or identify the cause of the earlier four full frames.
These trials show no consistent slowdown from enabling adaptation at
native scale. They do not measure terminal presentation latency.

### Recovery from a late comparison

Run `python3 scripts/e2e/retina.py --steady --runs 2` on the M1 with
Headless Shell 159.0.8154.112. Each run uses a new profile per setting,
partial updates enabled and no pointer reports. The second run reverses
the settings. Count inline bytes and simulated replies from seconds
three through seven. On macOS the script samples `ps` CPU seconds for
the sender, its detached host and their descendants at both boundaries.
Check `changedPids` before comparing samples. These counts exclude the
PTY reader, terminal rendering and SSH.

With no injected delay, two runs per setting gave the following ranges.
The process sets were stable. The square used only partial updates at
native resolution. Only the 40 Mbit/s adaptive pan reduced resolution.

| Link | Scene | Replies off → on | MB off → on | CPU seconds off → on |
|---|---|---:|---:|---:|
| 40 Mbit/s | Square | 120–121 → 121 | 0.081–0.082 → 0.081–0.082 | 3.52–3.75 → 3.55–3.56 |
| 40 Mbit/s | Pan | 25 → 99–102 | 19.37–19.52 → 19.15–19.67 | 3.25–3.45 → 1.30–1.37 |
| Unthrottled | Square | 121 → 121 | 0.081–0.086 → 0.081 | 3.48–3.59 → 3.54–3.65 |
| Unthrottled | Pan | 121 → 121–122 | 94.25–94.30 → 94.22–95.03 | 3.50 → 3.55–3.63 |

In a separate `--recovery` run the pan returned from 50% to 75% at
1.35 s and to 100% at 2.88 s after lifting the limit. The small CPU
differences at native resolution need more trials to separate them
from run-to-run variation.

To reproduce a single late comparison, use disposable copies of the old
and new senders with the same script. In `lib/png-patch.js` initialize
`let count = 0` outside the message handler and insert the following
immediately before `const frame = decode(data)` in both copies.

```js
if (++count === 122) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 110);
```

Measure the square alone with adaptive resolution on. At 40 Mbit/s run
old, new, new, old. Compare with one unthrottled pair. The old sender
paused comparisons for one second on the first missed deadline.

| Link | Sender | Replies | Full frames | MB | CPU seconds | Minimum scale |
|---|---|---:|---:|---:|---:|---:|
| 40 Mbit/s | Old | 106–107 | 21 | 5.836–5.975 | 2.17–2.30 | 50% |
| 40 Mbit/s | New | 119 | 0 | 0.081 | 3.53–3.69 | 100% |
| Unthrottled | Old | 120 | 30 | 23.398 | 3.52 | 100% |
| Unthrottled | New | 121 | 3 | 2.417 | 3.49 | 100% |

At 40 Mbit/s the previous full reply took longer than the delayed
comparison. Keeping the patch saved bandwidth and maintained full
detail, with more CPU spent rendering at native resolution. On the
unthrottled PTY, sending a full frame was faster. The sender resumed
patching as soon as the worker drained the obsolete result.

For sustained misses, delay every comparison from number 122 by 50 ms.
On the unthrottled PTY the new sender backed off for 500, 1000 and
2000 ms and delivered 116 replies versus 119 previously. At 40 Mbit/s
patches still beat full writes (82 versus 83 replies, all patches).
Check `frame-skipped` and `patch-backoff` with `CASTY_TRACE_MOUSE=1`.

### Inside tmux

To check focus reports, press a mouse button in the page, switch panes
using a tmux key binding and release in the other pane. Check the first
pane for a single release without a click. With tmux 3.5a and 3.7c in a
Linux PTY, switching panes emitted focus out and in only with
`set -s focus-events on`. The casty input handler released the held button
once with that setting (mock CDP). Chrome pointer capture is covered by
`test/headless.test.js`.

`--wrap tmux` (checks and actions) runs casty in a private tmux server with
`allow-passthrough on`; `--tmux-conf 'set -g x y; ...'` adds options, e.g.
`set -s set-clipboard on; set -s get-clipboard request` for OSC 52 reads on
tmux 3.7 or later. See [tmux setup](../README.md#tmux) for earlier versions.
Verified: Ghostty and kitty, status line off or at the bottom. A status line
on top draws correctly, but the checks' screen analysis does not handle it.

### Over SSH

`--wrap ssh` runs casty on another machine (`--wrap ssh-tmux`: inside tmux
there), configured by `CASTY_E2E_SSH`, `CASTY_E2E_SSH_KEY`,
`CASTY_E2E_SSH_KNOWN_HOSTS`, `CASTY_E2E_SSH_SHARE=/local=/remote` (a folder
both sides see, for logs and traces), optional `CASTY_E2E_SSH_WORK` (a folder
inside it) and `CASTY_E2E_SSH_HOSTIP` (this machine as the remote sees it; the
test pages are served there). The remote HOME is a copy in its /tmp. Alt goes
as an ESC prefix (a terminal set to send Option as Alt).

## bcon in a Parallels VM (manual driver)

The guest mounts `~/Projects` as `~/prj`, so it runs this working tree.
Keys come from the host via `prlctl send-key-event` (see bcon's
`tests/automation/prl_checks.py`); screens via `prlctl capture`.

To check history navigation through the VM window, use a bcon build with
side-button and horizontal scroll support. Open three linked pages so a
double navigation is visible. For example, start with the command below,
follow “Browse the first website”, then “hypermedia”.

```sh
CASTY_TRANSPORT=inline ./bin/casty http://info.cern.ch/
```

From the third page, the mouse's Back button should show “World Wide Web”,
and Forward should return to “What is HyperText”. Repeat with a horizontal
scroll over the page and over the address bar. Check both the URL and the
heading after each gesture. Right-click the address bar and select Back to
check the menu. macOS-generated scroll events exercise the Parallels input
path. Use a physical trackpad to check how finger lift and momentum feel.

For the mouse, `scripts/e2e/bcon-mouse.py` runs in the guest and creates a
uinput absolute pointer, which bcon reads through libinput like a real mouse.
Start it once on the bcon VT (root only to create the device, then it drops to
the invoking user):

```sh
sudo -b python3 -I -B ~/prj/casty/scripts/e2e/bcon-mouse.py ~/prj/bcon/work/prl/mouse
```

The host appends commands (`move X Y`, `down`, `up`, `wheel N`, `sleep MS`,
`quit`) to `mouse/cmd` and waits for the count in `mouse/ack`. Page state can
be read with a second CDP client started in the guest next to casty, and
timings from `CASTY_TRACE_MOUSE=1`.

## bcon in QEMU

Use an x86-64 Linux host with bcon's QEMU test dependencies, a standalone
Node.js 22+ binary on PATH that runs in Debian 13, and an npm install of
casty. The benchmark also needs FFmpeg with libvpx. The runner looks for
`../bcon` or the checkout named by `BCON_DIR`. Prepare bcon's cached guest
once following its `tests/automation/README.md`. For the default layout run

```sh
(cd ../bcon && tests/automation/qemu/test --only casty)
npm run e2e:bcon
npm run e2e:bcon -- --ime file shm
npm run bench:bcon
npm run bench:bcon -- file shm shm file
```

The optional `--ime` case needs Fcitx5 and Mozc in the guest. It clicks
inside two fields near their lower edges, where cell centres would miss.
Check both preedit and conversion at the caret and both submitted values.

Each invocation builds release bcon and boots a disposable overlay with
external networking disabled. Only the overlay enables bcon's
`allow_kitty_remote`. The runner uploads the working tree, ws and host Node
binary and uses the guest's Chromium Headless Shell. Both commands accept a
sequence of transports and default to `file shm`. They verify the selected
transport in bcon's log and check for leftover shared memory after exit.
For `file`, expect a path under `/dev/shm/casty-*/` and a regular file read.
For `shm`, expect a POSIX name such as `/casty-…`. Both use tmpfs on Linux.
Screenshots, logs and benchmark JSON go under `work/qemu-*/`.

The interaction test clicks a form, submits text, checks the HTTP request
and verifies the displayed page after back and forward navigation.

The benchmark plays a local 1280×720 VP8 WebM at 60 fps in a 1000×720
viewport. It decodes a counter and its complement from QEMU screenshots,
counting distinct frames observed during four seconds of video. Sampling
can miss displayed frames. Check the elapsed host time alongside the count
to detect slow playback. A separate test alternates two pre-encoded JPEGs
with 30 warmups and 300 timed transfers. `send` measures casty's synchronous
sendFrame call including base64 decoding. `ack` measures from the same start
until the terminal's DA1 reply. DA1 confirms parsing and does not measure
physical display latency.

### Example measurements

KVM, four vCPUs, bcon 2685d8c, Node 24.18.0 and Chromium 156.0.8078.149.
The control used the same transport code with `lib/browser.js` from b12bfa2.
The updated runs used the order `file shm shm file`.

| Capture | Transfer | Frames observed out of 240 | Median JPEG send | Median DA1 round trip |
|---|---|---:|---:|---:|
| Control | file | 78 | 220 µs | 6.89 ms |
| Control | shm | 79 | 215 µs | 6.99 ms |
| Sustained JPEG stream | file | 239, 240 | 281, 254 µs | 7.64, 7.44 ms |
| Sustained JPEG stream | shm | 240, 240 | 320, 302 µs | 8.08, 7.86 ms |

Keeping the direct stream active during playback delivered almost every
frame in this fixture. Shared memory showed no consistent speed advantage.
These results cover synthetic video in the guest. YouTube, other resolutions
and other terminals can have different bottlenecks.

### Linux desktop terminals in QEMU

The same bcon checkout provides the Weston test environment for Ghostty,
WezTerm, kitty and Rio. The first run downloads and caches the desktop
guest layers if absent. Each terminal runs the local casty checkout and
guest Chromium in its own disposable Linux VM with software rendering.

```sh
npm run e2e:linux
npm run bench:linux
# Select specific terminals or repeat a transport
bash scripts/qemu/run.sh --term kitty ghostty
bash scripts/qemu/run.sh --bench shm file shm --term rio
```

By default each desktop terminal runs twice. The runner checks casty's
`frame-sent` traces for the requested `file` and `shm` modes. An explicit
`auto` run on these Linux images expects `shm`.
An unexpected fallback fails the test. The interaction test checks a form
submission, the HTTP request and back navigation using QEMU screen captures.
For a Rio release check, run `bash scripts/qemu/run.sh file shm auto inline --term rio`.
Check the red form and blue result on screen. The URL and HTTP request
can change while the page stays blank. With Japanese input, check the
uncommitted text separately from the candidate popup and the final field
value on both light and dark fields. Repeat with TERM_PROGRAM unset.

With no overrides, check that `casty doctor` reports **Page image layer**
as `normal` (`native` on bcon), even in a Japanese locale. Repeat with
`casty doctor --image-layer auto`. With `auto`, a terminal
can report both background z values via Kitty feature queries. Check
kitty 0.51.1 for explicit support and kitty 0.41.1 and WezTerm 20240203
for the terminal-name fallback. Check that `--image-layer normal` wins
over `CASTY_IMAGE_LAYER=background` and leaves saved settings unchanged.

In `auto`, Rio 0.5.32 and 0.6.0 should use `normal` and show composition
on the address bar. Linux Vulkan and Windows wgpu can omit images below
cell backgrounds. Windows wgpu also covers grid text with images at z=-2.
To test field composition on Windows Rio 0.5.32, use an isolated Rio
configuration with `use-cpu = true` under `[renderer]` and start
`casty --image-layer background`. Check the preedit background in
kitty too. In local tmux with inline transfer, switch the attached client
between kitty and Rio at the same size and check the page after each switch.

The benchmark uses the same numbered video as the console test. Desktop
terminals use PNG, so the bcon-specific JPEG replay is omitted. Results in
`work/qemu-*/<terminal>/` include the version, terminal grid, selected
transport and, for playback, the observed frame numbers and timestamps.
Compare results from an otherwise idle host. Guest software rendering and
screen sampling can both limit the observed rate.

One sequential run with the sustained PNG stream on Linux, four KVM vCPUs,
Chromium 156.0.8078.149 and a 1024×768 virtual display yielded the following
counts. Each rate is the number of distinct visible frames divided by four
seconds of source video. Both transports passed form submission and back
navigation in all four terminals.

| Terminal | Grid | Auto (file) | Shared memory |
|---|---:|---:|---:|
| Ghostty 1.4.0 | 102×40 | 29.00 fps | 30.75 fps |
| WezTerm 20240203 | 100×39 | 17.25 fps | 16.75 fps |
| kitty 0.41.1 | 102×40 | 26.50 fps | 27.75 fps |
| Rio 0.5.32 | 100×37 | 51.00 fps | 53.50 fps |

A single run cannot establish a transport speedup. The terminal grids,
renderers and capture formats also differ from the bcon console test.

## macOS shared memory

On an Intel or Apple Silicon Mac with Node 22+ and Python 3, run

```sh
npm install --ignore-scripts --include=optional
CASTY_TEST_MAC_SHM=1 node --test test/mac-shm.test.js
```

The test reopens the probe and a 1 MiB unaligned payload from Python via
`shm_open` and `mmap`. It verifies the bytes and checks both terminal-side
unlink and sender cleanup. Python is used only for this independent reader.
The PR workflow runs the test on both Mac architectures.

To test an actual local terminal, try the same page with both commands.

```sh
CASTY_TRANSPORT=file ./bin/casty https://example.org
CASTY_TRANSPORT=shm ./bin/casty https://example.org
```

Check the startup diagnostic for `transport=shm`. If needed, enable
`CASTY_TRACE_MOUSE=1` and check the `transport` field of `frame-sent`.
Try a scroll, a tab switch, a resize and a video. Record the Mac architecture,
Node and terminal versions, selected transport and any blank or stale frames.
A successful fallback to inline or file does not verify shared memory support.
Use `CASTY_TRANSPORT=auto` to test selection at startup. Direct SSH and SSH with
tmux force inline even for explicit file or shm. Only Herdr and Zellij use the local rules over SSH.
With a simulated `SSH_CONNECTION` on macOS, casty selected `shm` in Herdr
0.9.5 and `file` in Zellij 0.46.1. Both sent inline Kitty graphics to kitty
0.45.0, as verified by capturing the outer PTY stream.

### Apple M1 terminal results

Tested casty `c9c97e5` on macOS 27.2.1 with Node 24.1.0 and Chrome Headless
Shell 159.0.8154.59. All five terminals passed startup, click, scrolling
without blank frames in the samples, resize and restore, address bar navigation
and quit with both modes listed below. Window captures also showed the video
in a new tab and the original canvas after switching back.

WezTerm replied `ERROR:Device not configured (os error 6)` to the shared
memory probe. The inline row is an explicit comparison. With the current
startup policy, `auto` selected file for all 19 frames in the WezTerm
interaction test and shared memory in the other four terminals. Forced
`shm` exited with status 1 in WezTerm before opening a page.
Each run checked the startup diagnostic
and the transport of every sent frame.

| Terminal | Terminal pixels | Mode | Scroll fps | Video fps | Input lag | Frame files |
|---|---:|---|---:|---:|---:|---:|
| iTerm2 3.7.9 | 2200×1408 | `file` | 9.9 | 13.2 | 75 ms | 263.9 MB |
|  | 2200×1408 | `shm` | 9.2 | 14.0 | 62 ms | 0.0 MB |
| Ghostty 1.4.0 | 1568×990 | `file` | 19.0 | 20.0 | 32 ms | 257.5 MB |
|  | 1568×990 | `shm` | 19.3 | 19.8 | 35 ms | 0.0 MB |
| kitty 0.45.0 | 1870×1056 | `file` | 11.2 | 15.5 | 59 ms | 204.0 MB |
|  | 1870×1056 | `shm` | 12.2 | 15.2 | 45 ms | 0.0 MB |
| WezTerm 20240203-110809-5046fc22 | 1870×1184 | `file` | 4.7 | 10.5 | 47 ms | 115.1 MB |
|  | 1870×1184 | `inline` | 5.2 | 10.2 | 98 ms | 0.0 MB |
| Rio 0.5.32 | 1776×1056 | `file` | 18.9 | 18.7 | 38 ms | 284.1 MB |
|  | 1776×1056 | `shm` | 19.2 | 19.5 | 40 ms | 0.0 MB |

Each row is one run. Compare modes within a terminal since the same requested
110×32 grid produced different pixel sizes. Scroll and video rates count PNG
frames sent by casty over separate four-second intervals. The Linux tests
above count distinct frames visible on screen. The scroll test sends a wheel
report every 50 ms over a noisy canvas. Input lag is the median time from
injecting a click to casty processing its mouse report while scrolling.
The video test opens a local 1280×720, 30 fps VP8 clip in a new tab and
allows three seconds for startup before counting frames.

Shared memory avoids writing each PNG to a temporary file. The frame files column
estimates the PNG data written across the entire run, including startup and
tab switches, from the base64 lengths in `frame-sent` traces. It excludes
browser caches, logs and other writes. Physical SSD writes and drive wear
were not measured. These short runs cannot establish a consistent speedup.

#### Reproduce the Mac measurements

Use the [real terminal setup](#end-to-end-check-in-a-real-terminal-macos)
and FFmpeg with libvpx. Set `terminal` to `iterm`, `ghostty`, `kitty`,
`wezterm` or `rio`. Use a fresh output directory for each trial.

```sh
terminal=kitty
out=$(mktemp -d)
ffmpeg -loglevel error -f lavfi -i testsrc2=size=1280x720:rate=30 -t 5 \
  -c:v libvpx -threads 3 -deadline realtime -cpu-used 8 -b:v 2M "$out/test.webm"
node scripts/e2e/run.mjs --terminal "$terminal" --transport file "$out/file"
node scripts/e2e/run.mjs --terminal "$terminal" --transport shm "$out/shm"
node scripts/e2e/bench.mjs --terminal "$terminal" --runs 1 \
  --transports file,shm --video "$out/test.webm" "$out/bench"
```

For the tested WezTerm build, replace `--transport shm` with
`--transport auto --expect file` and use `--transports file,inline` for timing.
On the other four builds, use `--transport auto --expect shm` to test selection.
The benchmark rejects unexpected transfer changes. With `--video` it skips
the idle wheel trials. Inspect the saved `-video.png` and `-back.png` captures
for the test pattern and the restored canvas.

## Adaptive motion resolution

Open `casty://settings` with a fresh profile. Expand **Advanced settings**.
Verify that **Adaptive resolution** is checked by default.
Uncheck it and save. Verify that `adaptiveResolution` is the JSON boolean
`false` and stays unchecked on reload.
Open another window with `CASTY_ADAPTIVE_RESOLUTION=1`. The original
window keeps its launch setting and the checkbox still shows the saved
value. Restore defaults and save to remove the key.

Compare `CASTY_ADAPTIVE_RESOLUTION=0` and `CASTY_ADAPTIVE_RESOLUTION=1`
with `CASTY_TRACE_MOUSE=1`
with cells at least 12 px wide and page zoom at 100%. Look for `cast-resolution` events. Verify the
first stationary capture against a native PNG. Keep the CSS viewport,
devicePixelRatio and click coordinates fixed throughout.

The following historical PNG surface measurements predate the 1.5×
terminal scale threshold. The original 9 × 18 cells no longer qualify.
To exercise the same effective zoom, use 12 × 24 cells and 75% page
zoom in a 1440 × 900 window on Linux with kitty under Xvfb.
Run the moving canvas from `scripts/e2e/compare.py`
with `--large --pan --fine --reps 20` and adaptation enabled. Compare
the previous adaptive cap with the new surface at the same DPR of 1.125.
Count visible changes over three seconds and time clicks to visible feedback.

| Chrome Headless Shell | Median click latency, cap → surface | Visible changes/s, cap → surface |
|---|---:|---:|
| 159.0.8154.59 | 100.6–118.6 → 96.9 ms | 44–46 → 53.3 |
| 140.0.7339.207 | 130.2 → 81.9 ms | 43 → 53.7 |

These are individual local runs (two cap runs on 159). Separately force
three pending frame replacements during animation and stop on the original
scene. Both shells produced 1440 × 882 → 1280 × 783 → 1440 × 882 images.
Widget rounding accounts for the one-pixel height difference from the
1280 × 784 CSS viewport. Verify no page resize, clicks on the same target
at (1275, 779) throughout, and byte-identical initial and final PNGs.

### Earlier screencast cap measurements

On Linux with Chrome Headless Shell 159, use an 800 × 600 CSS viewport at
DPR 2. Pan a 1600 × 1200 canvas by five pixels every 33 ms for 3.05 s.
Queue inline writes at the stated bandwidth and acknowledge each 10 ms
after transmission. Count replies within 3.1 s, including the first frame.
These measurements include capture and exclude terminal rendering and SSH.

| Scene | Simulated link | Default replies | Adaptive replies | Image widths in px |
|---|---:|---:|---:|---|
| 900 × 200 region of random RGB pixels | 40 Mbit/s | 19 | 63 | 1600 → 1200 → 800 → 1600 |
| Flat colored rectangles | 20 Mbit/s | 71 | 70 | 1600 → 1200 → 800 → 1600 |
| Flat colored rectangles | 1 Gbit/s | — | 93 | 1600 |

Resampling the rectangles increased their PNG size. The sender returned
to native resolution within 50 ms of the first reduced frame. In all runs,
clicking (790, 590) hit the bottom-right target and the final PNG matched
the native screenshot. Separately display all three sizes on the same
100 × 40 cell grid in kitty 0.41.1 under Xvfb and sample all four corners.
All three filled the grid. See the [macOS Retina checks](#macos-retina-checks-on-2x).

### Motion, queue pressure and scale recovery

Compare with `c7d9e0d` on Linux x64 with Chrome Headless Shell 159 and
Node 24.18.0. Use the 40 Mbit/s simulation above, 100 × 40 cells, the
900 × 200 noise region and a moving 24 × 24 square. Freeze the pan at
1.5 s but keep the square moving through 4.5 s. Count DA1 replies and
bytes submitted within the run. CPU is sender process time, excluding
Chrome. Two runs per case gave these ranges.

| Case | Replies | MB sent | CPU ms |
|---|---:|---:|---:|
| Mixed, previous | 106 | 22.59 | 345–358 |
| Mixed, stable-scale patches | 120–121 | 10.40–10.56 | 510–582 |
| Pan for 3 s, previous | 67 | 15.05–15.06 | 191–210 |
| Pan for 3 s, stable-scale patches | 67 | 15.06 | 252–283 |

In a separate 5.3 s run, reconstruct each overlay set over its most recent
full PNG at the original grid coordinates. Check every pixel against the
source before terminal scaling. All 107 updates matched at widths 800,
1200 and 1600. Check the final idle frame against a native screenshot.

Other scheduling experiments used simulated output and real Chrome.

- Pan a 1280 × 720 canvas of colored tiles at animation speed for 2.4 s.
  Consume the latest frame every 55 ms. Delaying CDP acknowledgements
  by 100 ms after a drop reduced submissions from 43 to 40. Delaying for
  110 ms after three drops gave 34. With 110 ms output intervals, all
  delivered 21 but P95 age at submission rose from 8–9 to 49–84 ms.
  Keep immediate acknowledgements.
- Waiting another 200 ms after a scale switch to let queued frames drain
  reduced replies from 77 to 67 over 2.9 s at 90 Mbit/s. Requiring four
  drops in the last eight changed frames also gave 67. Keep the existing
  drop history without an extra settling delay.
- In the high-DPI pan, try suppressing downscaling after two replies
  within 15% of a startup latency estimate. With 90 ms fixed delay and
  250 Mbit/s over 2.6 s, changing the estimate from 90 to 120 ms raised
  output from 15.73 to 34.35 MB and reduced replies from 50 to 42.
  Avoid treating a single startup measurement as a fixed link cost.

## Partial PNG updates

Use `CASTY_TRANSPORT=inline CASTY_TRACE_MOUSE=1 ./bin/casty URL` with a
detailed background and a small changing region. Repeat with `file` and
`shm` locally, forcing PNG on bcon. Compare with `CASTY_PARTIAL=0`.
For each `frame-sent`, check `patch`, `images`, `bytes` and `fullBytes`.
Both sizes are base64 equivalents before command framing. File and shm
write binary images and send only names over the TTY. A return to the
base can use just placement deletions. Check scroll, resize, tab changes,
a slow reader and exit for stale or missing pixels. Repeat through tmux
with passthrough enabled.

Check viewport movement and recovery on a detailed page.

- Scroll the root by one pixel, then change a small square 100 ms later.
  Expect a full frame followed by a patch. Repeat with arrow keys and
  PageDown. A nested scroller or a canceled wheel that changes only the
  square should remain eligible for patches.
- Change a single pixel while idle. Compare the displayed frame to a PNG
  screenshot after 335 ms. Check that captures stop when the page rests.
- Open the address bar during motion and change the page underneath it.
  Cancel with Ctrl+C and Esc separately. Check the new frame appears
  before the two-second motion timeout. Repeat with /shot.
- Swap equal-sized tmux panes without sending SIGWINCH. Check the old
  image disappears and the next patch lands inside the moved pane.

In Linux QEMU, change a 100 × 100 CSS px square on a 750 × 500 canvas of
colored rectangles from green to red, blue, green and red. Check its color
after each update and compare the page interior to full-frame captures.
The ranges cover nonempty patches over loopback SSH, both directly and with
tmux 3.5a on the server. Full payloads were 168,656–170,292 bytes.

| Terminal | SSH | SSH + tmux | Patch payload (bytes) | Notes |
|---|---|---|---:|---|
| bcon 1.11.0 | Passed | Passed | 2,116–2,120 | Restored base |
| Ghostty 1.4.0 | Passed | Passed | 23,516–23,692 | Up to one level of RGB rounding |
| kitty 0.41.1 | Passed | Passed | 23,516–23,692 | Up to one level of RGB rounding |
| Rio 0.5.32 | Passed | Passed | 2,116–2,120 | Restored base |
| WezTerm 20240203 | Passed | Passed | 2,888–23,528 | Restored base |
| iTerm2 | Pending | Pending | — | [Local Retina results](#macos-retina-checks-on-2x) |
| [Rex](https://www.superlogical.com/rex/docs/what-is-rex) | Pending | Pending | — | Check local and remote servers, detach/reattach, resizing, keyboard flags and mouse coordinates |
| [bunterm](https://github.com/jjtseng93/buninu-linux/blob/9c61f826ae3cc3301b83943c84e09970e8aa73dc/initramfs/lib/bunterm/images.js) | Pending | Pending | — | Check the Buninu client and Android input on hardware |

Repeat on the five Linux terminals with three 40 × 40 CSS px squares
at (55, 75), (510, 75) and (220, 320). All 60 nonempty updates sent
three images each across file, shm, local tmux with shm and SSH to tmux
with inline. File and shm matched the full-frame page interior within one
RGB level on Ghostty and kitty and exactly on the other three. The two
tmux paths matched each other exactly at their common pane size.

### Choosing three patches for scattered changes

Compare the PNG worker at `7bc2929` with the bounded band search. The idea
of charging for extra rectangle area comes from [Guacamole's surface
updates](https://github.com/apache/guacamole-server/blob/main/src/common/surface.c).
Here the number of placements stays capped at three. Avoid combining
nearby bands when three already fit. In one replay a 4096-pixel allowance
raised the estimated size of three small changes from 1610 to 1924 bytes.

On Linux x64, Node 24.18.0 and Chrome Headless Shell 159, capture a 1920 ×
1080 canvas at DPR 1 using fast PNG. Fill it with 6 px squares in row order
using the high 24 bits of a 32-bit LCG (seed 3, multiplier 1664525, increment
1013904223). Restore this base before each of eight variants. Draw orange
32 px squares shifted right by 3 px times the zero-based variant index.

- HUD starts at (1520,20), (1520,120), (1520,220), (400,600), (40,980).
- Row starts at (10,400), (940,400), (1840,400).
- Twelve changes start at y = 10 + 90i. Use x = 60 for the first five,
  1030 for the next three and 1550 for the last four.
- For a camera pan shift the original canvas up by 7 to 14 px instead,
  leaving the bottom strip unchanged. No CDP root scroll is involved.

Use 10 × 20 cells, alternate worker order, discard eight warmups, then
reseed on the first of 40 timed inline requests. Cycle the variants.
Estimate mean bytes as base64 length plus 96 per patch or the original
base64 length for a full frame. Times are median worker round trips in ms.

| Scene | Previous bytes | New bytes | Previous ms | New ms |
|---|---:|---:|---:|---:|
| HUD | 343289 | 3336 | 2.31 | 2.53 |
| Row | 14147 | 1678 | 2.70 | 2.63 |
| Twelve changes | 343083 | 8995 | 2.42 | 2.75 |
| Camera pan | 344651 | 344651 | 4.82 | 2.04 |

For a sender replay, let the base settle for 250 ms. Feed 60 updates at
30 Hz over a simulated 30 Mbit/s serial queue with a 20 ms reply delay.
Count DA1 replies within two seconds. HUD rose from 21 to 60, with sender
CPU rising from 51 to 240 ms as more comparisons ran. Row stayed at 60
and output fell from 849311 to 96257 bytes. Camera pan stayed at 21 and
CPU fell from 84 to 44 ms. These runs exclude SSH and the display.

### Retaining unchanged overlays

Use the same canvas and eight variants. Shift two 360 × 160 regions
starting at (20,20) and (1400,860) right by 10 px relative to the base.
Move one orange square from (640,500) as above. For the control, add the
variant index to both region shifts. Replay inline at 5 Mbit/s with 20 ms
reply delay after the write and 750 ms for the initial frame to settle.
Exclude the base and count bytes written and replies within two seconds.
Run in ABBA order against 53267bd.

| Scene | Previous bytes | Retaining overlays | Replies before → after |
|---|---:|---:|---:|
| Fixed regions, moving square | 1,246,689–1,268,277 | 51,858 | 57 → 60 |
| All moving | 1,256,701 | 1,256,425–1,256,721 | 55 → 55 |

The sender still prepares the crops. CPU time for the fixed regions was
266–277 ms before and 271–284 ms after. This simulated link excludes
SSH encryption and terminal rendering. The approach is inspired by
[terminal-browser's live patches](https://github.com/zenbu-labs/terminal-browser/blob/ee7d73e5062ee868da2510fcde5531f4a59c0295/pixel/engine/crates/pixel-kitty/src/present/transmit_strategy.rs).

### Worker and local transport measurements

Use the [game and UI replay](#game-and-ui-replay) inputs below. On Linux
x64 with Node 24.18.0, seed the worker once, cycle the 32 variants, discard
eight warm-ups and time 64 inline worker round trips at 1920 × 1080. Send
every candidate directly to the worker to exclude automatic backoff.
Compare with the single-rectangle worker at `6ffd00e`. Measure decode,
comparison and cropping separately with `performance.now()`. All columns
are medians in milliseconds. Crop includes deflate and PNG assembly.
Totals also include messaging and base64 handling.

| Scene | Previous total | New total | Decode | Compare | Crop |
|---|---:|---:|---:|---:|---:|
| Typing at the bottom | 2.37 | 1.67 | 0.95 | 0.27 | 0.14 |
| Moving square | 3.09 | 2.80 | 1.98 | 0.30 | 0.12 |
| Square and score | 5.84 | 2.76 | 1.96 | 0.29 | 0.14 |
| Square, score and health | 2.33 | 2.92 | 1.97 | 0.31 | 0.19 |
| Camera pan | 2.29 | 2.58 | 2.01 | 0.01 | 0.00 |
| Scattered particles | 2.47 | 3.46 | 1.99 | 1.06 | 0.00 |

For square, score and health, the previous worker returned the full
frame. Three crops reduced the median base64 payload from 412,636 to
3,740 bytes. Both workers returned full frames for the pan and particles.
At 3840 × 2160, decoding alone took 8.22 ms for the moving square.

With automatic cutoffs enabled, replay the 90 updates at 60 Hz in kitty
under Xvfb as below. For square and score the DA1 count in 1.5 s rose
from 52 to 90 over file and 53 to 90 over shm. Sender CPU rose from 50 to
482 ms and 46 to 466 ms respectively, excluding kitty. Camera pans kept
the original PNG and the same counts of 53 and 52. DA1 measures parser
progress. Display refresh is outside this test.

Repeat all 13 scenes in the bunterm harness below with pixel readback.
All 52 sequences matched Chrome at both sizes over file and inline.
In a separate file run without readback, square and score at 1080p took
13.74 ms full and 8.84 ms automatic through Skia flush. Mean combined
CPU time fell from 12.75 to 5.84 ms and mean PNG data from 308,519 to
1,477 bytes. At 720 × 1280 the same scene took 7.43 and 6.95 ms.
The smaller maze stayed on full frames over file.

Simulate inline at 30 Mbit/s with a 20 ms reply delay. Count replies
within 1.5 s at 30 Hz. At 1080p, square and score rose from 13 to 45,
as did the variant with health. Camera pan and scattered particles
stayed at 13 with no patches. For the 720 × 1280 maze at 10 Hz, both
modes delivered 32 updates. Total output including the base fell from
974 to 81 kB and sender CPU rose from 13 to 74 ms. This excludes SSH
encryption and receiver work.

To check comparison backoff on a slow link, replay 120 updates at 30 Hz
over the simulated inline link above. Count worker messages carrying a
candidate PNG, including the final queued frame. Exclude the initial base.
Compare against `0849872`. Replies count only the first four seconds.

| 1080p scene | Link | Comparisons before | Comparisons after | Replies in both runs |
|---|---:|---:|---:|---:|
| Camera pan | 10 Mbit/s | 14 | 4 | 12 |
| Camera pan | 30 Mbit/s | 4 | 4 | 36 |
| Square and score | 10 Mbit/s | 120 | 120 | 120 |
| Square and score | 30 Mbit/s | 120 | 120 | 120 |

The pan used full frames throughout. Every square and score update used
patches. The slow pan left about 330 ms between writes while Chrome frames
arrived every 33 ms. The queue must preserve the comparison backoff across
these delays and allow a new comparison after 250 ms of source inactivity.
In three paired runs of the 10 Mbit/s pan on Linux x64 with Node 24.18.0,
median sender CPU time fell from 120 to 90 ms. Measure `process.cpuUsage()`
from the first update through the final reply, excluding the initial base.

### Recovery from continuous motion

Replay 20 pan frames followed by 30 frames of each scene at 33.5 ms
intervals. Use 1920 × 1080 PNGs on a 192 × 54 grid. Simulate inline
serialization at 30 Mbit/s with a further 20 ms per reply. Starting
670 ms after the first pan frame, count bytes written and replies received
for 980 ms. Measure time to the first patch from the same boundary.
Sample Linux x64 runs on Node 24.18.0 compared with `b60c32d` follow.

| Scene | First patch, ms (before → after) | MB written | Replies |
|---|---:|---:|---:|
| Small sprite | None → 100 | 3.79 → 0.36 | 9 → 26 |
| Top-row score | 926 → 193 | 3.44 → 0.76 | 9 → 24 |
| Embedded video | 944 → 106 | 3.55 → 1.86 | 9 → 26 |
| Banner | 937 → 200 | 3.50 → 1.47 | 9 → 24 |
| Continued pan | None → none | 3.80 → 3.80 | 9 → 9 |

This excludes real SSH and terminal rendering. Earlier comparisons cost
CPU. For the video case, process CPU time over the entire 1650 ms rose
from 58 to 188 ms. For continued pan it was 38 and 37 ms.

To isolate worker transfer costs, cycle eight score frames in separate
processes for base64 strings and a dedicated transferable buffer. Warm up
32 messages and time 80 more. Across three runs per mode, median round
trip time at 3840 × 2160 fell from 11.44 to 10.81 ms. This includes
base64 decoding, inflation, comparison and preparing inline crops.

### Inline replay and CDP checks

This earlier single-rectangle sender benchmark excludes capture, SSH encryption
and terminal rendering. On Linux x64 with Node 24.18.0, capture RGB PNGs
from Chrome Headless Shell 159.0.8154.59 with `optimizeForSpeed`. Draw a
detailed canvas and vary a 20 × 15 CSS px rectangle at DPR 1.25. Preload
a base and 13 variants, use 10 × 20 px cells, send the base and wait
200 ms. Cycle the variants at 60 Hz for two seconds. Model stdout as a
serial queue at 100 Mbit/s and call `frameAcknowledged` 20 ms after each
write finishes. Count replies within the two seconds, excluding the base.
Measure process CPU time and peak RSS growth from before the base until
300 ms after replay. The peak includes the worker and allocator overhead.

| Image | Mode | Updates acknowledged / 120 | CPU time | Peak RSS growth |
|---|---|---:|---:|---:|
| 1920 × 1080 | Full | 34 | 56 ms | 56 MiB |
| 1920 × 1080 | Automatic | 119 | 584 ms | 45 MiB |
| 3840 × 2160 | Full | 16 | 64 ms | 38 MiB |
| 3840 × 2160 | Automatic | 118 | 1,379 ms | 70 MiB |

With immediate replies and unlimited bandwidth, both modes delivered all
120 updates at both sizes. Replaying 1080p with the viewport movement
flag set also delivered all 120 without patches. Recheck on slower CPUs
and with real links before extrapolating these results.

### Video and broad changes

Replay actual Chrome 159 PNG screencast frames over the same simulated
link at 30 Hz for two seconds. Use a 1920 × 1080 viewport in physical
pixels, a static detailed canvas and a looping VP9 video (640 × 360
FFmpeg testsrc2 with temporal noise, scaled to each size). Cycle 13
variants after the base. Bytes include the base and queued writes.
These are sender measurements, excluding playback and terminal rendering.

| Video pixels | Mode | Replies / 60 | Patches | Output | CPU time | Peak RSS growth |
|---|---|---:|---:|---:|---:|---:|
| 640 × 360 | Full | 30 | 0 | 27.31 MB | 48 ms | 56 MiB |
| 640 × 360 | Automatic | 59 | 60 | 9.63 MB | 617 ms | 71 MiB |
| 1280 × 720 | Full | 26 | 0 | 27.06 MB | 44 ms | 55 MiB |
| 1280 × 720 | Automatic | 49 | 51 | 24.42 MB | 1045 ms | 96 MiB |
| 1920 × 1080 | Full | 35 | 0 | 26.92 MB | 44 ms | 57 MiB |
| 1920 × 1080 | Automatic | 35 | 0 | 26.53 MB | 132 ms | 95 MiB |

For a separate worker benchmark, alternate two broad canvas changes,
discard six warm-up requests and time 40 worker round trips. Scanning
from both edges reduced median rejection time from 6.50 to 2.94 ms
at 1080p and from 21.99 to 8.08 ms at 4K. Each comparison still inflates
the entire input PNG. Small crops at 4K took 13.10 ms versus 10.64 ms
in this run and 10.52 ms versus 10.22 ms in a repeat. Repeat on target
hardware before tuning the thresholds.

### Game and UI replay

The figures in this section compare the earlier single-rectangle worker
with separate prototypes for local PNGs, split rectangles and transparency.
The fork's raw BGRA/RGBA path and the
[jsmdcui maze TUI](https://github.com/jjtseng93/jsmdcui/blob/main/cdp-maze.js)
run separately from casty's Chrome PNG path.

Use Chrome Headless Shell 159.0.8154.59 at DPR 1 with a deterministic
canvas. Capture a base and 32 steps with `captureScreenshot` and
`optimizeForSpeed`. Move a 32 px square 5 px per step on a detailed
background, optionally changing a score in the upper right and health in
the lower left. Also try a flat maze with a status line, typing, blinking,
ten moving objects in a central area, scattered particles, a moving panel
covering 26%, camera panning, scroll and a transition to a static camera.

- **Split** at gaps of at least two cell rows with no outstanding PNG Up
  deltas. Send up to three opaque cell-aligned rectangles above one base.
  Fall back to full above 50% combined area.
- **Transparent** uses one cell-aligned RGBA crop, with pixels equal to
  the base set to transparent black. Replace the previous overlay on each
  update. Both prototypes lowered the minimum base64 size from 32 to 8 KiB.

On Linux x64 (Ryzen 9 5950X, Node 24.18.0), replay through jsgotty 1.4.3's
Kitty parser and bunterm's [parser extension](https://github.com/jjtseng93/buninu-linux/blob/9c61f826ae3cc3301b83943c84e09970e8aa73dc/initramfs/lib/bunterm/raw-protocol.js),
xterm headless, ImageStore and [CanvasKit renderer](https://github.com/jjtseng93/buninu-linux/blob/9c61f826ae3cc3301b83943c84e09970e8aa73dc/initramfs/lib/bunterm/renderer.js).
Use an alternate screen and an offscreen surface with 10 × 20 px cells.
The probe accepted files under /dev/shm and rejected POSIX shm. Pixel
readback matched Chrome at every step of 124 replay sequences across
file and inline at 720 × 1280 and 1920 × 1080. Excludes Bun, Android,
the physical framebuffer and the terminal's presentation timer.

Time a separate file run from sender entry through Skia flush, one update
at a time, with a warm worker, no readback and the fast-link and crop-time
cutoffs disabled. For a moving square plus score at 1920 × 1080, report
mean bytes per update, median elapsed time and mean combined process CPU
time. Terminal bytes include the commands and encoded file paths.

| Strategy | PNG bytes | Terminal bytes | Elapsed | CPU |
|---|---:|---:|---:|---:|
| Full | 308,519 | 116 | 13.59 ms | 12.57 ms |
| One rectangle | 117,162 | 120 | 13.87 ms | 13.80 ms |
| Split | 1,667 | 234 | 8.18 ms | 8.02 ms |
| Transparent | 14,042 | 120 | 58.11 ms | 58.63 ms |

At 720 × 1280 the same split reduced time from 7.53 to 6.43 ms.
For the maze, bytes fell from 22,034 to 1,105 but time rose from 5.99
to 6.42 ms. The moving panel took 8.75 ms split versus 6.98 ms full.
For a 1280 × 721 image scaled to 1280 × 720 even a small horizontal
change forced a full-height strip and took 59.52 ms versus 55.12 ms full.

Separately, replay the 1080p frames in kitty 0.41.1 under Xvfb with
software rendering, a 192 × 56 grid and adaptive cutoffs enabled.
Cycle 90 updates at 60 Hz. Count DA1 replies in 1.5 s after the base.
These are median parser acknowledgements across three runs, not display FPS.

| Scene | File full | File split | Shm full | Shm split |
|---|---:|---:|---:|---:|
| Moving square | 52 | 90 | 53 | 90 |
| Square and score | 53 | 90 | 52 | 90 |
| Camera pan | 52 | 52 | 53 | 52 |

For square and score over shm, sender CPU rose from 47 to 535 ms over
the run, excluding kitty. For camera pan it rose from 45 to 92 ms.
Keep the original PNG available for broad changes.

For a simulated 30 Mbit/s inline link with 20 ms added reply delay, cycle
45 updates at 30 Hz. At 1080p, square plus score delivered 13 full, 35
single-rectangle, 45 split or 45 transparent replies within 1.5 s.
The simulation excludes receiver work. With particles scattered across
the screen, transparency improved simulated replies from 13 to 44 but
took 146 ms per update in a separate bunterm file run. At 10 Hz, the
portrait maze delivered all 32 updates with either strategy. Splitting
reduced inline traffic including the base from 974 to 82 kB and increased
sender CPU from 13 to 111 ms. The single-rectangle sender skipped this
small PNG because of the 32 KiB base64 cutoff.

Related work includes [dynamic region detection](https://backoffice.biblio.ugent.be/download/3004076/3004095),
[TurboVNC's comparison tradeoffs](https://github.com/TurboVNC/turbovnc/blob/main/doc/performance.txt)
and [desktui's cell-aligned tiles over shared memory](https://github.com/mishushakov/desktui/blob/505a831a8a4c66b94b202b76f1dfcfd61bc50bd5/RENDERING.md).

### Page-side damage hints

Run `node scripts/e2e/damage.mjs` with a managed headless shell or set
`CASTY_TEST_HEADLESS_SHELL`. Replay a local fixture twice, enabling
lifecycle events and isolated DOM, scroll and paint observers on the
second run. Compare each final frame against the control. The script
reports changed pixels outside current and previously observed bounds.
See [results and limitations](../docs/v8/oss-performance-7.md#page-hints-and-the-first-nonblank-frame).

### Viz damage over CDP

Run `node scripts/e2e/viz-damage.mjs` with the same shell selection.
The isolated fixture records the `viz` trace category while receiving PNG
frames. Compare the two sequences separately. A display draw and a captured
frame have no guaranteed one-to-one correspondence.

Linux x64, Node 24.18.0, Headless Shell 159.0.8154.59, three runs at DPR 1.
Rectangles use pixel coordinates and dimensions.

| Operation | Changed PNG bounds | Viz root damage |
|---|---|---|
| First canvas fill | 37,41 53x27 | 0,0 480x320 |
| Second canvas fill | 110,41 53x27 | 109,40 55x29 |
| Translate by 13 px | 31,147 63x30 | 31,147 63x30 |

Four PNGs including the initial frame arrived before any trace events.
All three rectangles arrived after `Tracing.end`, when the
[handler selects the trace endpoint](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/tracing_handler.cc#L970-L997).
Use this for offline diagnostics only. The
[display rectangle](https://github.com/chromium/chromium/blob/159.0.8154.59/components/viz/service/display/direct_renderer.cc#L333-L335)
can differ from the [capture update rectangle](https://github.com/chromium/chromium/blob/159.0.8154.59/components/viz/service/frame_sinks/video_capture/frame_sink_video_capturer_impl.cc#L1031-L1049),
which accounts for changes accumulated between captures and output scaling.

### LayerTree coverage

After page load send `LayerTree.enable` and start a PNG screencast.
Repeat with `DOM.enable` and `DOM.getDocument`. Each action produced a
screencast frame. The table shows `layerPainted` events or clip sizes.

| Action | Headless Shell 140.0.7339.207 | Headless Shell 159.0.8154.59 |
|---|---|---|
| Change background | 4 events including 981 × 6270 | 0 |
| Translate a composited layer or draw on canvas | 0 | 0 |
| Scroll an inner pane 80 px | 19 × 150 scrollbar only | 0 |
| Scroll the page 80 px | 19 × 750 scrollbar only | 0 |
| Animate the background for 30 frames | 0 | 0 |

Both builds reported the page scroll in `scrollOffsetY`. Nested scrolling
left it unchanged. Chrome 159 emitted 30 layer tree changes (about 61 KB
of JSON) during the animation. In this build the
[compositor clears update rectangles before notifying the client](https://github.com/chromium/chromium/blob/159.0.8154.59/cc/trees/layer_tree_host.cc#L441-L472)
and the [inspector checks for nonempty rectangles](https://github.com/chromium/chromium/blob/159.0.8154.59/third_party/blink/renderer/core/inspector/inspector_layer_tree_agent.cc#L261-L294).
This is consistent with the missing events. See also Chrome's
[RenderingNG architecture](https://developer.chrome.com/docs/chromium/renderingng-architecture)
for the separation of painting and compositing.

## Held keys

Linux QEMU, Chrome Headless Shell 156.0.8078.149. Record `keydown` and
`keyup` in a page, including `event.key` and `event.repeat`. Hold W, press
D after 200 ms, release W after another 850 ms, then release D 180 ms later.
Expect one initial press per key, repeating D events, then one release for
each key in order. Repeat over loopback OpenSSH with a PTY. The startup
diagnostic reports the negotiated `keyboardFlags` mask.

| Terminal | Direct | SSH | Notes |
|---|---|---|---|
| bcon 1.11.0 | Passed | Passed | 31 |
| kitty 0.41.1 | Passed | Passed | 31 |
| Ghostty 1.4.0 | Passed | Passed | 31, repeated presses normalized by casty |
| Rio 0.5.32 | Passed | Passed | 31 |
| WezTerm 20240203 | Passed | Passed | 31 with `enable_kitty_keyboard = true`, repeated presses normalized by casty |

With tmux 3.5a or WezTerm 20240203 at its default settings the mask was
zero. Check ordinary typing and shortcuts there. Extended Enter mappings
in tmux do not provide physical release events.

### 2.x QEMU release check

On 2026-12-23 we used Debian 13 under KVM at 1024 × 768, Node 24.18.0,
Chromium Headless Shell 156.0.8078.149 and bcon checkout `61b5140`.
Run `bash scripts/qemu/run.sh --term bcon kitty ghostty wezterm rio`
for form submission, history and transfer checks. Each requested
transport passed, including cleanup after exit.

For the additional checks use PNG over shared memory. Send Shift+Enter,
Ctrl+Enter and Enter. Press Right, press Ctrl, release Right and release
Ctrl. Repeat the W/D hold above. Verify modifiers, repeats and independent
releases in the page. Type Alt+L, `/zo`, Tab, `125`, Enter and check
`innerWidth`. Change three separated squares from green to red, blue and
back to green. Verify all three pixels in screen captures and check for
patch image counts of 3, 3 and 0 in the trace.

| Terminal | File / shm | Keys | Zoom in CSS px | Three patches | Setup |
|---|---|---|---|---|---|
| bcon 1.11.0 | Pass / pass | Pass | 800 → 640 | Pass | Default keys |
| Ghostty 1.4.0 | Pass / pass | Pass | 816 → 654 | Pass | `keybind = ctrl+enter=unbind` |
| kitty 0.41.1 | Pass / pass | Pass | 816 → 654 | Pass | Default keys |
| Rio 0.5.32 | Pass / pass | Pass | 800 → 640 | Pass | Default keys |
| WezTerm 20240203 | Pass / pass | Pass | 800 → 640 | Pass | `enable_kitty_keyboard = true` |

Separately, set kitty to 16 × 32 px cells and force inline PNG. Move a
full-viewport canvas of random RGB pixels for 5.5 seconds, then fill it
blue. The trace showed motion scales of 0.75 and 0.5 at DPR 2. The idle
screen showed the blue fill. Adaptive scaling was only tested in kitty.

### Partial keyboard support

The [bunterm encoder](https://github.com/jjtseng93/buninu-linux/blob/9c61f826ae3cc3301b83943c84e09970e8aa73dc/initramfs/lib/bunterm/kitty-keyboard.cjs)
returned 11 when asked for 31. In a local harness with the encoder's Android
option enabled, feed its output to casty with a focused Chrome textarea.
Press W, press D, repeat D, release W, release D, then type Shift+A. The
observed text was `wddA`, with independent key releases and one repeat.
This exercised the encoder on Linux. Android hardware, IMEs and the full
Buninu environment were not tested.

## DOOM

Run `casty https://js-dos.com/games/doom.exe.html` in kitty outside tmux.
Wait for the title screen. Press Esc and then Enter three times for a new
game in the first episode. Click **Fullscreen** on the page. Check that the
whole status bar is visible, including the ammo counters at the right.
Walk with ↑, then hold → and left Ctrl together. The view should rotate
and the ammo count should decrease. Release both and check that both stop.
Press Esc to leave fullscreen and check that the page fits again.

On Linux x64 with kitty 0.41.1 on Xvfb, Chrome Headless Shell 159.0.8154.59,
Node 24.18.0, local shm and adaptive resolution off, we sampled the center
240 × 128 pixels of the terminal about every 4 ms during two five-second
turns per size. The second turn added FFmpeg X11 capture at 60 Hz and
H.264 encoding (libx264 veryfast, CRF 18, null output).

| Window in pixels | Visible changes/s | With encoder | p95 gap with encoder |
|---|---:|---:|---:|
| 1008 × 774 | 29.6 | 30.6 | 51 ms |
| 1296 × 990 | 30.6 | 29.8 | 54 ms |

These short samples count visible changes in the terminal. They do not
measure input latency or game engine FPS. All transfers during the turns
were full frames. For a recording, 1008 × 648 with 9 × 18 cells leaves a
16:10 game area under the address bar. This js-dos build had both music
and sound effects disabled in its bundled game configuration.

At 1008 × 648 a continuous 30-second turn produced 34.0, 34.0 and 33.5
visible changes/s in successive ten-second intervals. In a separate
1296 × 990 run with adaptive resolution enabled, turning and firing
together under encoder load yielded 29.9 changes/s over 12 seconds.
Resolution stayed at full size during that sample.

For a latency check, inject left Ctrl via XTest and poll the units digit
of the ammo counter every 2 ms. Release 50 ms after the digit changes
and wait 550 ms before repeating. At 1008 × 648 the median of ten shots
was 250.5 ms standing still and 218.5 ms while turning. This includes
emulation and weapon timing. A control page that toggled the same area
on keydown took 22 ms at rest and 66 ms with a continuously animated
canvas. These measurements exclude physical keyboard and monitor delay.

## Modified Enter in tmux

Open a multiline text field. Shift+Enter should insert a newline. In a page
that handles Ctrl+Enter, check that it triggers the shortcut. Check Esc and
Ctrl+Q as well. If both combinations act like Enter, try outside tmux first.

On Linux in QEMU, send Shift+Enter, Ctrl+Enter and Enter using QMP and
record the page's `keydown` events with `shiftKey` and `ctrlKey`. Repeat
directly, over loopback OpenSSH with a PTY, and with tmux on each side
of SSH. Use `set -g allow-passthrough on` and `set -s extended-keys on`
in `~/.tmux.conf`. The two SSH orders gave the same results on tmux 3.5a.

| Terminal | Direct or SSH | With tmux | Changes that delivered all three Enter variants through tmux |
|---|---|---|---|
| bcon 1.11.0 | All distinct | All Enter | Start the client with `tmux -T extkeys` |
| kitty 0.41.1 | All distinct | All Enter | Use the kitty mappings below |
| Ghostty 1.4.0 | Shift distinct, Ctrl intercepted | Shift distinct, Ctrl intercepted | Set `keybind = ctrl+enter=unbind` and use `tmux -T extkeys` |
| Rio 0.5.32 | All distinct | All Enter | Use the Rio mappings below |
| WezTerm 20240203 | All Enter | All Enter | Use `tmux -T extkeys` |

In WezTerm, `enable_kitty_keyboard = true` distinguished all three keys
outside tmux. Inside tmux the setting alone made no difference. Ctrl+I
still arrived as Tab in all tested tmux configurations. Check Esc and
Ctrl+Q after changing the settings.

Use a dedicated terminal configuration for these mappings. They change
what other applications in that terminal receive too.

**kitty** (`kitty.conf`, also tested with tmux 3.7c in both xterm and csi-u formats)

```conf
map shift+enter send_text all \x1b[13;2u
map ctrl+enter send_text all \x1b[13;5u
```

**Rio** (`config.toml`, merge these entries into any existing bindings)

```toml
[bindings]
keys = [
    { key = "Enter", with = "shift", esc = "\u001b[13;2u" },
    { key = "Enter", with = "control", esc = "\u001b[13;5u" },
]
```

Use `control` in Rio 0.5.32. With `ctrl`, plain Enter sent Ctrl+Enter.

## SSH and multiplexers

Linux, kitty 0.41.1 under Xvfb, OpenSSH with a PTY over loopback, Node.js
24.18.0 and Chrome Headless Shell 159.0.8154.59. Each cell records the
observed page display, Shift+Enter delivery and casty image transfer mode.

| Multiplexer | SSH → multiplexer → casty | Multiplexer → SSH → casty | Setup |
|---|---|---|---|
| tmux 3.5a, 3.7c | Both passed, inline | Both passed, inline | [Modified Enter settings](#modified-enter-in-tmux) and graphics passthrough |
| Zellij 0.46.1 | Both passed, file | Both passed, inline | Default kitty settings |
| Herdr 0.9.5 | Both passed, shm | Both passed, inline | Default kitty settings |
| zmx 1.0.2 | Both passed, inline | Both passed, inline | Default kitty settings |

Run each order in a fresh session. Check the startup diagnostic for
`transport`. Open a page that changes its background on keydown according to
`event.shiftKey`. Send Shift+Enter through the outer terminal and check the
rendered color. For tmux, use a right split with the status line on top,
then resize it. The page should stay below the address bar in that split.
Without the extra keyboard settings, kitty through tmux displayed the page
but delivered plain Enter.

In the second column of results, XTVERSION reported tmux with its version,
Zellij(4601), libghostty and kitty(0.41.1), respectively. Only the tmux
response triggers passthrough. Neither the Herdr nor the zmx reply uniquely
identifies the multiplexer.

Run `npm run bench:actions -- --reps 25 --verify` on macOS to sample
the clicked button in window screenshots. Visible times include screenshot
overhead and are upper bounds. Other frame times measure writes and may
include unrelated animation. P95 requires 20 successful samples per row.
Use the JSON output directory for sample and miss counts.

## Click-to-display comparison on Linux

Compare casty with [TWeb](https://github.com/keyolk/tweb) first. Include
[terminal-browser](https://github.com/zenbu-labs/terminal-browser) and
[kittybrowser](https://github.com/graiz/kittybrowser) for a wider comparison.
Use a dedicated 24-bit Xvfb display. The script moves the pointer, changes
focus and clicks. Install Python 3, X11 and Xtst libraries, xdotool, kitty
and the browsers being measured. Use tmux with passthrough for the second path.

```sh
export BENCH_CASTY="node $PWD/bin/casty.js --headless-shell /absolute/path/to/chrome-headless-shell"
# Quick check. Omit browser names to run all four.
xvfb-run -a python3 scripts/e2e/compare.py --reps 3 casty tweb
for args in '' '--patch' '--tmux' '--tmux --patch'; do
  xvfb-run -a python3 scripts/e2e/compare.py $args
done > timings.jsonl
```

Defaults are `casty`, `tweb open`, `terminal-browser open` and `kb`.
Override the command prefixes using `BENCH_CASTY`, `BENCH_TWEB`,
`BENCH_TERMINAL_BROWSER` and `BENCH_KITTYBROWSER`. The URL is appended.
Put executables on PATH and configure external engines by absolute path.
Each browser gets a temporary home and XDG directories, a fresh 800×600
kitty window and, with `--tmux`, a private server with mouse and passthrough
enabled and no status row. Browser commands run without DISPLAY or a session
bus address. Preinstall engines to avoid a download during startup.

The loopback page switches blue and red on every click, across the viewport
or in a 32vw × 48vh rectangle (15.36% of the viewport). The latter describes
the page change. Each browser chooses its transfer strategy. After two warmups
the script waits 250 ms between trials and times 20 XTest clicks through the
first expected pixel at (200, 200) in the kitty window. XGetImage polling
every 4 ms adds sampling delay. No startup time or physical monitor scanout
is included. A missing marker invalidates that row. JSON lines include
samples in ms and nearest-rank P95 for at least 20 trials.

### Example measurements

Linux x86-64 on WSL 2, Xvfb 1200×900, kitty 0.41.1, tmux 3.7c.
casty used Chrome Headless Shell 159.0.8154.59. TWeb used Electron
43.2.0 with headless Ozone and GPU disabled. terminal-browser used
`PIXEL_DISABLE_GPU=1`. kittybrowser used Chrome for Testing 156.0.8078.4
with GPU disabled and the basic password store. Browser sandboxing was
disabled for TWeb and kittybrowser in this test environment.
Each cell shows median / P95 in ms. Small differences within one polling
interval are inconclusive. This single run measures simple color changes.
It cannot predict scrolling, games, SSH bandwidth or CPU usage.

| Browser | Direct full | Direct patch | tmux full | tmux patch |
|---|---:|---:|---:|---:|
| casty 4831007 | 25.9 / 26.2 | 25.65 / 26.3 | 25.6 / 26.7 | 25.85 / 26.7 |
| TWeb 0.1.57 | 21.8 / 26.4 | 17.1 / 21.3 | 25.9 / 26.6 | 23.7 / 26.2 |
| terminal-browser 0.19.0 | 17.2 / 21.4 | 18.0 / 18.5 | Unmeasured | Unmeasured |
| kittybrowser 0.4.0 | 25.5 / 27.1 | 26.65 / 27.1 | Unmeasured | Unmeasured |

For both unmeasured browsers through tmux, the initial blue marker was
missing after 28 seconds. This leaves their latency unknown in this setup.
The largest observed gap between casty and TWeb occurred on direct patch
updates. Repeating with `--patch --reps 40 tweb casty` in reverse order
gave TWeb 17.2 / 17.5 ms and casty 25.7 / 26.5 ms. Use the casty action
benchmark to investigate input, capture and write times separately.

### Runtime and frame delivery

Repeat the Linux comparison above with the same 800×600 kitty and Chrome
159. The optional fine mode polls every 1 ms and varies the pause between
trials from 240 to 260 ms in a reproducible order to sample different
parts of the refresh cycle. Keep the same mode for every browser.

```sh
xvfb-run -a python3 scripts/e2e/compare.py --fine --patch --reps 40 casty tweb
```

The table separates three measurements. Startup is a fresh process loading
the CLI and its imports up to validation of a deliberately missing external
shell. Alternate `NODE_DISABLE_COMPILE_CACHE=1` and automatic caching in an
isolated temp directory. Drop two warmups and take the median of 25 runs per setting.
The first cache fill can cost more. This excludes launching Chrome.
Packing measures a 4 MiB Base64 string split into 4096-byte inline chunks
without tmux. Compare the old and new packing functions with identical
input and output, alternating order over nine batches of 12 iterations.
The click column uses the fine-mode command above, one run per runtime.
All times are milliseconds. The baseline is 5d8dc92.

| Runtime | Startup disabled → warm | Inline packing before → after | Direct small change median / P95 |
|---|---:|---:|---:|
| Node 22.24.0 | 72.25 → 66.88 | 1.20 → 0.63 | 22.1 / 23.2 |
| Node 24.18.0 | 66.23 → 61.34 | 1.39 → 0.70 | 22.1 / 23.2 |
| Node 26.15.1 | 66.50 → 61.13 | 1.54 → 0.85 | 23.35 / 27.1 |
| TWeb 0.1.57 | — | — | 17.45 / 18.2 |

Node 22.0.0 lacked the cache API and ran without it. Bun 1.5.0 exposed it
and the same CLI load check took about 23 ms with either setting. This
limited compatibility check does not establish full Bun support.

With tmux the 4 MiB packing time on Node 24 fell from 1.43 to 0.77 ms.
The sender avoids a second 4 MiB buffer in this case. These are CPU-side
measurements before writing to a PTY. Smaller payloads varied more, including
a 1 MiB run on Node 22 where packing rose from 0.17 to 0.18 ms.
For CDP, parse a JSON screencast event holding 15,336 Base64 characters
from a Buffer. On Node 24 parsing the entire message took about 5 µs
versus 2 µs for parsing only the envelope and reading the payload directly.

The original Node 24 direct click result in fine mode was 21.9 / 23.0 ms.
This local shared-memory workload showed no measurable gain. In a separate
36-click diagnostic run with `CASTY_TRACE_MOUSE=1`, mouse report to release
response averaged 3.5 ms, then 6.1 ms to the screencast frame and 0.2 ms
to the output write. The observed pixel followed about 12 ms later.
Disabling the frame limit or GPU vsync gave no consistent improvement.
Running all compositor stages before drawing raised median latency to
37.2 ms. None of those Chrome switches are enabled by casty.

Reversing the order gave TWeb 17.6 / 18.1 ms and casty 22.9 / 23.7 ms.
For a terminal-side control, running kitty with temporary options
`-o input_delay=1 -o repaint_delay=3` gave TWeb 15.85 / 16.9 ms and casty
20.05 / 22.4 ms. Lower delays can increase CPU usage. These overrides
apply only to that diagnostic run.

For an inline-only check on the same machine, use
`CASTY_TRANSPORT=inline`, `TWEB_FRAME_TRANSPORT=direct` and
`TWEB_SHM_FRAMES=0`. Verify the transfer in each engine's log. With
casty mouse diagnostics enabled, the baseline gave 21.5 / 26.7 ms,
the new sender 21.4 / 28.2 ms and TWeb 18.4 / 19.2 ms. This tiny patch
test did not establish an end-to-end speedup. It excludes SSH and
network delay.

### Returning to an earlier frame

Run the same Linux X11 click test with repeated and changing colors. The
`--vary` control changes green on each click while leaving the red and
blue detection thresholds unchanged. Use an X screen larger than the
terminal for `--large`.

```sh
for args in '' '--vary' '--large'; do
  xvfb-run -a -s '-screen 0 1600x1000x24' python3 scripts/e2e/compare.py \
    --fine --patch --reps 40 $args casty tweb
done
```

Direct kitty 0.41.1 on Xvfb, Chrome Headless Shell 159, Node 24.18.0.
Values are click-to-pixel median / P95 in ms after two warm-ups.
Use the new harness with the baseline entry point at 1f43838.

| Window and stimulus | Clicks | Baseline | With reuse | TWeb 0.1.57 |
|---|---:|---:|---:|---:|
| 800×600 alternating | 40 | 21.9 / 22.9 | 19.6 / 20.3 | 17.35 / 18.5 |
| 800×600 varying | 40 | 22.0 / 22.8 | 22.0 / 23.0 | 17.3 / 17.7 |
| 1440×900 alternating | 32 | 35.8 / 45.9 | 32.4 / 35.3 | 31.7 / 32.9 |

The small-window runs tested placement reuse. The larger test also needed
cached crops. Placement reuse alone gave 35.9 / 46.1 ms there.
In 32-click diagnostics the aggregate process CPU time per click went
from 56.6 to 54.1 ms at 800×600 and from 143.4 to 135.0 ms at 1440×900.
These estimates sum user and system ticks in /proc for processes sharing
the isolated test HOME at both sample boundaries, including kitty and
Chrome. They exclude Xvfb and short-lived processes. These samples
do not establish a gain for video, scrolling or other continuously
changing images.

A 40-click rerun with both optimizations enabled gave 19.95 / 20.9 ms
for alternating colors and 22.1 / 23.3 ms for varying colors at 800×600.
At 1440×900 alternating colors gave 31.95 / 33.1 ms.

### Continuous animation and input latency

Use the same X11 setup with an isolated HOME. The page updates green on
each requestAnimationFrame. Clicks switch red and blue independently.
After the last click, poll a pixel every millisecond for three seconds
and count visible green changes. This samples the displayed animation.
It cannot count identical frames or detect changes outside that pixel.

```sh
for size in '' '--large'; do
  xvfb-run -a -s '-screen 0 1600x1000x24' python3 scripts/e2e/compare.py \
    --fine --patch --motion $size --reps 24 casty tweb
  BENCH_TWEB='tweb open --frame-rate 60 --no-adaptive-frame-rate' \
    xvfb-run -a -s '-screen 0 1600x1000x24' python3 scripts/e2e/compare.py \
    --fine --patch --motion $size --reps 24 tweb
done
```

Linux Xvfb and direct kitty 0.41.1 with Node 24.18.0 and Headless Shell
159 for casty. TWeb 0.1.57 used headless Electron with GPU disabled.
Each cell gives median / P95 click-to-pixel milliseconds and observed
green changes per second. Two warm-up clicks precede each sample.

| Configuration | 800×600 | 1440×900 |
|---|---:|---:|
| casty 4c86be1 | 36.05 / 41.5 · 60 | 83.7 / 95.9 · 56.7 |
| casty with overlapping comparison and terminal input | 32.65 / 40.1 · 60 | 59.45 / 64.9 · 60 |
| TWeb default | 41.75 / 49.3 · 30 | 54.15 / 82.8 · 18.3 |
| TWeb fixed 60 limit | 42.75 / 54.6 · 60 | 81.65 / 93.3 · 42.7 |

To test worker startup under contention, insert
`Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 70)` at
the start of lib/png-patch.js in both disposable checkouts. Use the
1440×900 motion test with 20 measured clicks and mouse tracing. On the
same Linux setup with a timestamped marker, e1dc3a5 sent 0 patches in
338 outputs and missed six comparisons. Reusing the worker after a
late result gave 358 patches in 364 outputs. Median click-to-pixel
went from 75.6 to 60.05 ms and visible changes from 53.3 to 60/s.
This deliberately delays each worker startup. It measures recovery
and does not predict a speedup with a warm worker.

For isolated clicks use `--vary` in place of `--motion`. With 32 clicks,
casty went from 22.4 / 23.5 to 20.5 / 21.0 at 800×600 and from
34.75 / 37.3 to 32.3 / 33.7 at 1440×900. TWeb defaults gave 17.4 / 17.9
and 31.85 / 32.8 over 24 clicks. Changing the entire 800×600 window
instead gave casty 22.8 / 24.0 before and 22.7 / 27.6 after.
Alternating two states with single-crop placement reuse gave 19.9 / 20.8
and 31.8 / 34.2. This test uses flat colors. Do not extrapolate to
photographic video, remote terminals or macOS.

For a more expensive workload replace `--patch --motion` with `--pan`.
The same patch covers a deterministic canvas of 8×8 colored squares
translated by five CSS pixels on every animation tick. The marker still
samples the patch, so this measures responsiveness under load rather
than the correctness of every background pixel. At 1440×900 over 24 clicks
casty gave 121.25 / 134.8 ms and 44 visible changes/s. TWeb with a fixed
60 limit gave 127.85 / 147.7 ms and 33.7 changes/s.

For a Chrome queue experiment, set `maxFramesInFlight` and
`sendLastFrame: true` on the motion stream only. Compare against the
unchanged Chrome settings on the same build. On the 1440×900 animated
patch, the control, one and two in-flight frames gave 59.0 / 79.5,
57.2 / 65.7 and 59.0 / 94.8 ms respectively. All showed 60 changes/s.
On the panning scene one in-flight frame gave 116.25 / 131.4 ms and
45 changes/s.

In a separate 1920×1080 replay, time a single PNG worker round trip over
32 distinct frames twice after eight warm-ups. Compare against 4c86be1
with the same full base. Skipping identical 512-byte blocks for sparse
Up deltas reduced the median for scattered particles from 3.44 to 2.89 ms.
A dense moving panel went from 6.71 to 7.00 ms. Both cases produced the
same payload sizes as before.

The full-window P95 increase above did not repeat in an isolated 48-click
run. At 800×600 with `--fine --vary` the baseline gave 22.6 / 23.5 ms
and the final sender gave 22.25 / 23.4 ms. Treat full-window performance
as unchanged.

A stress run changed the large terminal to 2560×1600, the X screen to
2720×1740 and the sample pixel to (440, 340) to keep it in the patch.
Over 16 clicks with `--pan`, the original Chrome queue and a one-frame
queue both delivered 14.3 visible changes/s. Median latency rose from
296.95 to 316.8 ms with one frame. Keep the browser defaults.

### CDP transport and background targets

Linux, Node 24.18.0, Chrome Headless Shell 140.0.7339.207 and
159.0.8154.59. Inspect each running browser's /json/protocol.
Use a temporary profile and isolated local test pages for each run.

* With the same 159 target attached over a flattened WebSocket session
  and JSON pipe, alternate order for 160 calls after eight warm-ups.
  Median Browser.getVersion was 1.12 / 0.20 ms and evaluating the native
  picker check was 1.38 / 0.45 ms (WebSocket / pipe). For 24 fast PNG
  screenshots the medians were 33.39 / 33.21 ms.
* Model the actual process boundary with a separate Node child using
  the direct page WebSocket for screencast delivery in both cases.
  On an 800×600 page change the body color on each click. Alternate
  direct input with a WindowConnection Unix socket hop to the host's
  JSON pipe. Time the picker check, press and release in sequence until
  receipt of a changed PNG. Over three 40-click runs per path on 159
  after eight warm-ups, direct medians were 9.09, 9.08 and 9.10 ms.
  Relayed medians were 8.90, 8.99 and 9.15 ms. This excludes terminal output.
* For a binary check launch with the CBOR pipe mode. At 800×600 the
  WebSocket screenshot had 14,176 Base64 characters. Both the CBOR
  screenshot and the screencast contained the same 10,630 PNG bytes
  after decoding the reference, on both versions. This measures payload
  size only. It does not remove Chrome's PNG encoding.
* In casty on 159 start a requestAnimationFrame counter and open a new
  tab. Read the original counter over its direct session for one second
  per state. Foreground, background, minimized and restored gave
  60, 60, 0 and 60 callbacks. Separately create two page targets with
  different window IDs. Run a 2 ms busy loop per animation callback
  and a 10 ms timer on the first. Sample Performance.getMetrics over
  one second after each window state change. TaskDuration deltas for
  normal, minimized and normal were 133, 1 and 133 ms on 159 and
  129, 2 and 134 ms on 140. The timer still ran 100 times per second
  and the second page stayed visible. These are synthetic page task
  times, not total browser CPU usage.
* Check freezing separately. On both versions active, Target.activateTarget
  and a screencast restart left the page hidden after freezing. Focus
  emulation restored animation while enabled. Minimizing then restoring
  the window also restored it. On a visible test page, touchStart and
  touchEnd reached the DOM and a synthetic dragEnter, dragOver, drop
  sequence delivered the selected local file name. No upload was made.

With `minimizeBackgroundTabs` enabled, repeat the Ctrl+T counter test
and switch back using Alt+Up. On Headless Shell 140 and 159 the callback
counts were 60, 0 and 60 per second. Both reported hidden in the background.
Only 159 reported loss of focus. Check visibility rather than focus alone.

For a local CBOR comparison, run a 1920×1080 target in Chrome 159 with
both endpoints enabled. Fill a canvas with seeded opaque colored squares.
Alternate order for 24 fast PNG screenshots after four warm-ups. Compare
a direct page WebSocket plus Base64 decoding with a host reading CBOR
and sending the binary PNG over a Unix socket to a separate Node process.
Verify the bytes are identical outside the timed region.

| Square side | PNG bytes | Direct median / P95 ms | CBOR relay median / P95 ms |
|---|---:|---:|---:|
| 100 px | 35,974 | 50.19 / 51.13 | 49.75 / 50.79 |
| 8 px | 167,962 | 50.58 / 51.65 | 49.40 / 51.39 |
| 2 px | 1,878,716 | 64.03 / 74.48 | 55.23 / 65.64 |

This prototype extracted a single known response shape. It omitted
general CBOR routing, terminal output, concurrent tabs and inline encoding.
Keep the WebSocket path until a streaming comparison covers those costs.

### Fractional cell strips

On Linux with Chrome Headless Shell 159 and kitty under Xvfb, use the
1440 × 900 animated patch comparison with a horizontal CSS gradient
(`linear-gradient(to right,#125,#de9)`) filling the viewport. In disposable
copies fix the motion surface to one pixel per CSS pixel at DPR 1.125.
At 1280 × 783 on 160 × 49 cells, a 32vw × 48vh panel requires a 52-column
strip covering all rows. Keep mouse tracing on for both copies. Run the
candidate, baseline, baseline and candidate with 14 clicks per run and
three seconds of marker sampling. The 25% local cutoff gave 39.7 and 38.3
visible changes/s with median clicks of 137.0 and 131.2 ms. Allowing 37.5%
after slow full replies gave 58.3 and 50.6 changes/s with 104.3 and
112.1 ms. These runs isolate the reduced surface and exclude scale changes.

### Short hover bursts

In the 1440 × 900 kitty/Xvfb patch test, change the panel color when
`mousemove` crosses CSS x=530. After about 250 ms at rest, inject two
XTest movements 4 ms apart, first within the current side and then
across the boundary. Alternate directions and time the second movement
until the new color appears. Over 20 crossings after two warmups on
Chrome Headless Shell 159, the original 16 ms throttle gave median
41.2 and 41.0 ms. Allowing a single early follow-up gave 34.05 and
33.4 ms in reverse-paired runs. The deterministic input test checks
the sustained interval and coalescing independently of X11 timing.

### 2.x release comparison on Linux

On 2026-12-23 we repeated the direct test on WSL 2 x86-64 with Node
24.18.0, kitty 0.41.1 at 800 × 600 on Xvfb and the browser engines and
flags from [Example measurements](#example-measurements). Run each command
on a dedicated display with the executables configured as above.

```sh
for scene in '--patch' '--patch --motion' '--pan'; do
  python3 scripts/e2e/compare.py --fine --reps 20 $scene casty tweb terminal-browser kittybrowser
done
```

Each cell shows median / P95 click-to-display time in ms. The last number
in each animated column counts visible green-channel changes per second
at the sampled pixel over a separate three seconds. The pan test moves
a textured background behind the animated rectangle.

| Browser | Static patch | Animated patch | Panning background |
|---|---:|---:|---:|
| casty 873233e | 19.45 / 20.6 | 29.15 / 38.3 · 60 | 37.15 / 42.6 · 60 |
| [TWeb 0.1.57](https://github.com/keyolk/tweb/releases/tag/v0.1.57) | 18.5 / 18.8 | 33.8 / 48.3 · 30 | 94.7 / 112.9 · 28.3 |
| [terminal-browser 0.19.0](https://github.com/zenbu-labs/terminal-browser/releases/tag/v0.19.0) | 14.65 / 15.0 | 24.25 / 29.9 · 60 | 43.35 / 53.7 · 60 |
| [kittybrowser 0.4.0](https://github.com/graiz/KittyBrowser/releases/tag/v0.4.0) | 22.85 / 27.7 | 39.65 / 43.8 · 19 | 40.05 / 44.1 · 19 |

All 240 timed clicks produced the expected color. This was a single
pass in table order with 1 ms polling. The results exclude startup,
SSH, tmux and physical display latency. Game frame rates can differ.

### Select menu timing on 2.x

On 873233e with Linux, Node 24.18.0 and Chrome Headless Shell
159.0.8154.59, focus a fresh single-select element with two options.
Send Space as CDP `rawKeyDown`, `char` and `keyUp`. Check
`client.nativePickerOpen()` before sending Escape. A native popup is
outside the screencast. Repeat 40 times for each delay between
`rawKeyDown` and `char`, leaving 35 ms after Escape.

| Dispatch | Native popups out of 40 |
|---|---:|
| Normal pipelined dispatch | 0 |
| Separate commands with 1 ms delay | 3 |
| 4 ms delay | 16 |
| 8 ms delay | 22 |
| 16 ms delay | 40 |

The first animation frame can remove the temporary picker style before
the character opens the menu. Reapplying it on trusted keypress produced
0 native popups in each of the five runs above (200 attempts total).
Delaying only the key release by 60 ms on Node 22.24.0 produced 0 native
popups in 40 attempts. These injected delays test event ordering. They
do not estimate how often this affects interactive use.

### 2.x video pause and stability check

Run kitty 0.41.1 under Xvfb on Linux with Node 24.18.0 and Chrome
Headless Shell 159.0.8154.59. Use separate displays and profiles for
each build and transport. Force `CASTY_TRANSPORT=shm` or `inline`
locally. The four runs overlap and do not include SSH latency.

Loop a muted 960×540, 30 fps H.264 test pattern over local HTTP.
Every 20 seconds, scroll down and back, enlarge the window from
1008×648 to 1296×810, open a second tab, switch both ways, close it,
restore the window size, pause and resume. On pause, change a green
marker to cyan in the same key handler. Poll the terminal pixels every
12 ms after xdotool returns. Check the other transitions with color
markers and sample a video region for motion and stillness.

| Build | Transport | Pause median | p95 | Maximum | Over 1 s |
|---|---|---:|---:|---:|---:|
| a23bd01 | shm | 2071 ms | 2096 ms | 2147 ms | 159/180 |
| a23bd01 | inline | 2057 ms | 2087 ms | 2177 ms | 172/180 |
| Early pause check | shm | 299 ms | 323 ms | 343 ms | 0/180 |
| Early pause check | inline | 324 ms | 356 ms | 568 ms | 0/180 |

Each run completed 180 cycles in one hour. All sent updates received
acknowledgements. In-flight captures sometimes reported `Connection closed`
when closing the second tab. The original tab always reappeared.
Chrome stayed at six processes at each paused sample. All runs exited
cleanly without leftover casty processes, endpoints or shared memory.

With the early check, median CLI private dirty memory at minutes
10–15, 30–35 and 55–60 was 83.6, 88.6 and 88.1 MiB for shm and
80.0, 84.1 and 84.9 MiB for inline. Host memory rose by 1.4 and
1.0 MiB respectively between the first and last windows.

## PNG Up replay

Run the pixel regression from the product checkout after installing dependencies.

```sh
node --test --test-name-pattern='Up crops retain exact pixels' test/kitty.test.js
```

For the original measurements use a separate checkout of
[archive/v8-2.0.1-results](https://github.com/sanohiro/casty/tree/61c1077967e45303fa18e31c740a5485d2253594). Keep the baseline and PR 119 commits
available. See [the Kitty and dynamic replay procedure](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/test/README.md#dynamic-pages-and-kitty)
and [the visible input control](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/visible.md). The latter opens
Kitty windows and injects clicks into private PTYs. Local replay needs
macOS, Kitty and Chrome. Public page contents change between visits.
For offline checks from the archive root, run the following.

```sh
python3 -B scripts/v8/dynamic-report.py docs/v8/data/dynamic/m1
python3 -B scripts/v8/visible-report.py < docs/v8/data/dynamic/m1/visible.jsonl
```
