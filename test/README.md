# Testing casty

Use Node.js 22 or later. Run `npm install` from the repository root, then run the test suite.

```sh
npm test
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

## Profiling JavaScript

Pick a repeatable action such as scrolling a fixed page, blinking a caret
or holding keys during animation. Record the revision, OS, CPU, Node and
V8 versions, terminal, transport, viewport, DPR and workload. From the
repository root, run the window in a graphics-capable terminal and quit
with Ctrl+Q after repeating the action.

```sh
profiles=$(mktemp -d)
echo "$profiles"
node -p '[process.version, process.versions.v8, process.platform, process.arch]'
node --cpu-prof --cpu-prof-dir="$profiles" bin/casty.js about:blank
```

Open the `.cpuprofile` files in DevTools Performance. Identify the process and thread before interpreting samples. A window
profile may omit the PNG worker. See the separate worker replay below. The detached browser host and Chrome
need separate measurements. Samples in a synchronous write can include
blocked time. Check process CPU time alongside elapsed time.

For allocation questions repeat with `--heap-prof --heap-prof-dir="$profiles"`
in place of the CPU flags. Track RSS and external Buffer memory too.
Use `--trace-opt --trace-deopt` on a standalone replay with captured output
when a hot function warrants it. Trace output can corrupt a terminal stream.

Compare without profiling flags. Warm up, alternate baseline and candidate
order over several fresh processes and report the median and variability.
Check output equivalence and input ordering. Compare small and full updates,
CPU per frame, retained memory and p95 input latency as applicable. Confirm
user-visible claims in a real terminal. Record regressions and untested paths.

### Replaying the V8 experiments

[Field notes](../docs/v8/README.md) · [日本語](../docs/v8/README.ja.md)

From the repository root with Python 3 and Node 24, use two temporary
copies of the measured revision. The inline patch is experimental.

```sh
lab=$(mktemp -d)
mkdir "$lab/base"
git archive b0774960215e2ded4a014acd49fe7033bfb70cd4 | tar -x -C "$lab/base"
cp -R "$lab/base" "$lab/trial"
git -C "$lab/trial" apply "$PWD/scripts/v8/inline.patch"
python3 scripts/v8/tty-test.py "$lab/base" "$lab/trial" > "$lab/tty.jsonl"
python3 scripts/v8/worker-study.py "$lab/base" "$lab/study" > "$lab/worker.jsonl"
```

Append `--no-profile` to the worker command on Node versions without
`Worker.startCpuProfile` (including 24.1.0). The study traces both object
layouts separately, then times three alternating pairs without tracing.
Each uses 37 cursor positions, six reseeds and 1,980 updates, excluding
the first 100 from timing. The Linux worker profile used Node 24.24.0.

The PTY reader checks output hashes. After 16 warmups each process sends
400 frames near 256 KiB and 200 near 1 MiB in separate runs. The sender
simulates acknowledgements after writing. Compare medians across runs,
excluding the slow-reader check. CPU is user plus system time per frame.
The M1 used macOS 27.2.1 and Node 24.1.0 with five pairs. Linux x64 used
a Xeon Platinum 8573C and Node 24.24.0 with eight pairs, pinning the
reader and sender separately. Choose available CPU IDs on Linux.

```sh
CASTY_BENCH_CPU=1 taskset -c 0 python3 scripts/v8/tty-test.py "$lab/base" "$lab/trial" --rounds 8
```

Use the same temporary baseline for the M1 input and image experiments.
The history variant adds a gate to the central probe. Only the last
completed area check updates the gate. Seeding resets it.

```sh
for variant in input png history; do cp -R "$lab/base" "$lab/$variant"; done
git -C "$lab/input" apply "$PWD/scripts/v8/input.patch"
git -C "$lab/png" apply "$PWD/scripts/v8/png.patch"
git -C "$lab/history" apply "$PWD/scripts/v8/png.patch" "$PWD/scripts/v8/history.patch"
node scripts/v8/input-compare.mjs "$lab/base" "$lab/input" 10
node scripts/v8/differential.mjs "$lab/base" "$lab/png"
for run in 1 2 3 4 5; do
  node scripts/v8/compare-center.mjs "$lab/base" "$lab/png"
  node scripts/v8/compare-center.mjs "$lab/base" "$lab/png" --reverse
done
node scripts/v8/compare-center.mjs "$lab/base" "$lab/png" "$lab/history"
```

Fixed scenes use 1920 × 1080 Up PNGs on a 160 × 45 grid. Mixed runs
cycle through seven images each of 1280 × 720 and 4 × 24 changes.
After one warmup, rotate worker order over six rounds. Report the median
of 24-frame means, checking identical patch output across all three workers.

### Portable ARM64 and x64 comparison

[Research plan](../docs/v8/plan.md) · [日本語](../docs/v8/plan.ja.md)

**On the destination**, start at the root of the GitHub research checkout.
Use `research/v8-x64` on Intel and `research/v8-arm64` on Apple Silicon.
The [kit](../kit/README.md) is already tracked in both branches.
Only Node is required. Verify the physical CPU and use a native build.
The driver rejects detected macOS Rosetta timing runs. VM and emulator
identification on other platforms is left to the operator. Use separate
result directories and leave NODE_OPTIONS unset. Run one job at a time.

```sh
node -p '[require("os").cpus()[0].model,process.arch,process.version,process.versions.v8]'
# First use x64 Node 24.1.0 on Intel.
node kit/cross.mjs --native docs/v8/data/cross/intel-24
node kit/cross.mjs --compare docs/v8/data/cross/m1-24 docs/v8/data/cross/intel-24
# Switch PATH to x64 Node 26.15.1 on the same host.
node kit/cross.mjs --native docs/v8/data/cross/intel-26
node kit/cross.mjs --compare docs/v8/data/cross/m1-26 docs/v8/data/cross/intel-26
```

**Return results through GitHub.** Use new suffixes for reruns. Add the
CPU, virtualization status, baseline commit, observations, regressions and
next questions to the PR. Review the generated files for personal paths
before publishing. For the two initial Intel runs, from the x64 branch:

```sh
git add docs/v8/data/cross/intel-24 docs/v8/data/cross/intel-26
git diff --cached --stat
git commit -m "Record native Intel x64 V8 comparisons on Node 24 and 26"
git push origin research/v8-x64
gh pr create --base research/v8 --head research/v8-x64
```

The GitHub web UI can open the same PR. After integration, merge
`origin/research/v8` into the other working branch before its next run.
Keep the output folders with the matching SHA256SUMS. The driver verifies
the kit and refuses to combine different manifest identifiers. If a Node
build differs, record it as a separate condition. Check zlib too. Compare
baseline and trial medians in ms alongside the median paired percent
change (negative means faster) and the count of faster pairs. Repeat the
whole run in fresh directories to check small effects or order sensitivity.

The dispatch test rotates four implementations over 12 rounds per size.
Each batch covers 64 MiB plus one block with alternating byte order. The
report pairs packedFlag with packedDispatch. Worker timing sends a seed
and 23 candidates from each 24-frame scene, divides batch time by 23 and
checks patches for deep equality. Two warmups precede eight rotations of
base, reuseCrop and probeCrop. The four scenes change the photo once, every
sixth, every second and every frame while moving another marker continuously.
These are forced comparisons. Follow with [paced parser replay](#two-ads-updating-at-different-rates)
and [real terminal checks](#end-to-end-check-in-a-real-terminal-macos) for display claims.

Separate profile runs clone input buffers and visit scenes in directory
name order. The timer transfers ownership and uses the order above.
Use profiles to locate work, not to break down the timed batches.
Listings disable OSR only during code inspection. The feedback example
records deoptimizations in first after early-only or mixed hits.
Use `node kit/cross.mjs --code-only inspection` for translated builds.
This saves code and deopt reasons and produces no timing table.

**To rebuild the kit**, start at the repository root with Python 3,
installed casty dependencies, the Git object for b077496, a headless
shell and the [MDN clip and checksum](#screen-change-replay).
Use a fresh shell with CASTY_TEST_HEADLESS_SHELL set as in
[Live Chrome comparison](#live-chrome-comparison). Reuse the original
`$bench/cadence` if available. Only capture once for both machines.

```sh
# Skip capture when reusing the original inputs.
CADENCE=1 node scripts/v8/scenes.mjs "$bench/cadence" "$bench/flower.webm"
python3 scripts/v8/portable-crops.py "$bench/cadence" "$bench/kit"
diff -u docs/v8/data/cross/SHA256SUMS "$bench/kit/SHA256SUMS"
```

The kit contains 96 PNGs rendered on a canvas using a still from the
CC0 flower clip, worker sources, Node scripts and the license. No browser
profile is needed. If regenerated PNGs or sources differ, make a new
reference run on the first machine and transfer the same kit to the
second. To use a kit directly, replace `kit/` in the commands above
with the path to that directory. The research branches include
the field notes, archived runs and experiment sources.

### Stream allocation and compressed samples

[Findings](../docs/v8/allocation.ja.md). Use a full clone with the inputs
and runtime setup from [the eight studies](#evaluate-the-eight-studies).
The source for each series matters. 7566160 contains the stream trials,
988cfc1 adds five None-filter counterexamples and shifted samples, 5232c81
adds the border trials and 840cd10 fixes the two-factor warm-up. Fetch the
pinned x64 harness from PR 108 before running the latter. The archived
timings used the probe at 840cd10 before the Base64 length correction.
Use that revision for reproducing those timings. Use the corrected version
for the adjacent-pair audit. Use 26591a3 for the four-way replay
and on-demand seed trial, 397a5ac for the prediction and gap trials,
and the research branch tip for all analysis scripts. Run one timing
job at a time with fresh output paths. Keep the inputs fixed between
methods. Fresh browser captures can differ from the archived hashes.

```bash
git fetch origin refs/pull/108/head
lab=$(mktemp -d)
out="$lab/results"
mkdir "$out"
# For a standalone portable run in a disposable directory, use
# bash scripts/v8/allocation-lab.sh "$out" "$NODE24" "$NODE26"
# For a full run keep the fixtures for subsequent steps.
for builder in continue_lab evaluation allocation phase edge_phase factor; do
  python3 -B "scripts/v8/$builder.py" "$lab"
done
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
"$NODE24" scripts/v8/phase-fixtures.mjs "$lab/test"
(cd "$lab/test" && shasum -a 256 */*.png) > "$out/inputs.sha256"

# Reuse a fixed corpus if available. Otherwise create it once.
bash scripts/v8/evaluation-scenes.sh "$lab/corpus"
bash scripts/v8/phase-audit.sh "$lab" "$out"
node scripts/v8/tail-audit.mjs "$lab" "$out/audit.jsonl" > "$out/tail.jsonl"
FRAME_GAPS=1 node scripts/v8/phase-audit.mjs "$lab"/{corpus/normal,CROPS,PANELS,MIX_SCENES,HOLD_PHASES} > "$out/gaps.jsonl"
node scripts/v8/distance-audit.mjs "$lab" "$out"/{audit,gaps}.jsonl > "$out/distance.jsonl"
bash scripts/v8/panel-check.sh "$lab" "$out"
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  v=$(node -p 'process.versions.node.split(".")[0]')
  for mode in "$PWD/kit/base" "$lab"/{evalDensity,poolSeed,phaseLate}; do
    PROFILE_FRONT=1 SCENES=allRows,topOnly,after14 PROFILE_WORKER="$mode/lib/png-patch.js" \
      node scripts/v8/profile-scenes.mjs "$lab/test" "$out/prof$v-${mode##*/}" > "$out/profile$v-${mode##*/}.jsonl"
  done
  bash scripts/v8/allocation-run.sh "$lab" "$out"
  bash scripts/v8/allocation-replay.sh "$lab" "$out"
  bash scripts/v8/phase-run.sh "$lab" "$out"
  FRONT_FUNCTION=input python3 -B scripts/v8/front-code.py "$lab" evalDensity poolSeed
  FRONT_FUNCTION=nearby python3 -B scripts/v8/front-code.py "$lab" phaseLate
  mv "$lab"/code"$v"-* "$out/"
  bash scripts/v8/edge-run.sh "$lab" "$out"
  bash scripts/v8/factor-run.sh "$lab" "$out"
  bash scripts/v8/factor-replay.sh "$lab" "$out"
  bash scripts/v8/reseed-run.sh "$lab" "$out"
  bash scripts/v8/predict-run.sh "$lab" "$out"
done
```

To recompute summaries without running a benchmark, use the following.

```bash
out=docs/v8/data/allocation/m1
python3 -B scripts/v8/allocation-check.py
python3 -B scripts/v8/allocation-report.py "$out"
python3 -B scripts/v8/factor-report.py "$out"
python3 -B scripts/v8/evaluation-report.py "$out"/{broad,mix,compare-edge,combined,reseed,predict}{24,26}.jsonl
```

The comparison columns follow the argument order in allocation-run.sh,
phase-run.sh and edge-run.sh after kit/base. For the four combinations
use evalDensity, release, poolSeed and combinedRelease. Each timed process
compares 46 pairs after eight warm-ups. The rare case sends an explicit
seed every 23 updates. A skipped comparison can still cache the current
compressed candidate, so an explicit seed count is not a stream count.

### CDP loopback and canvas redraws

[Results](../docs/v8/cdp-receive.ja.md). Use the Chrome and Node
setup for the allocation studies. The lab below is a new disposable
directory. Point the film link at the original corpus. The generators
copy lib and link the repository's installed dependencies. No extra
packages or external hosts are needed.

```bash
socketlab=$(mktemp -d)
mkdir "$socketlab/normal" "$out/socket"
ln -s "$lab/corpus/normal/film" "$socketlab/normal/film"
python3 -B scripts/v8/cdp-build.py "$socketlab"
"$NODE24" scripts/v8/cdp-chrome.mjs "$socketlab" > "$out/socket/chrome.jsonl"
for binary in "$NODE24" "$NODE26";do
  export PATH="$(dirname "$binary"):$PATH"
  v=$(node -p 'process.versions.node.split(".")[0]')
  bash scripts/v8/cdp-run.sh "$socketlab" "$out/socket"
  bash scripts/v8/cdp-sample.sh "$socketlab" "$out/socket"
  bash scripts/v8/cdp-paced.sh "$socketlab" "$out/socket"
  bash scripts/v8/cdp-streak.sh "$socketlab" "$out/socket"
  CDP_COUNT=1 node scripts/v8/cdp-chrome.mjs "$socketlab" streak 1 > "$out/socket/count$v.jsonl"
  node scripts/v8/cdp-lifetime.mjs "$socketlab" > "$out/socket/lifetime$v.json"
done
PATH="$(dirname "$NODE26"):$PATH" bash scripts/v8/cdp-order.sh "$socketlab" "$out/socket"
python3 -B scripts/v8/cdp-report.py "$out/socket"

# Cross-machine control after generating window2 in the local crop trial.
peer=$(mktemp -d)
mkdir "$peer/normal" "$out/socket/peer"
ln -s "$lab/test/window2" "$peer/normal/film"
python3 -B scripts/v8/cdp-build.py "$peer"
for binary in "$NODE24" "$NODE26";do
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/cdp-sample.sh "$peer" "$out/socket/peer"
done
python3 -B scripts/v8/cdp-report.py "$out/socket/peer"
```

The offline results live under docs/v8/data/allocation/m1/socket.
Loopback CPU covers the process running CDPClient and excludes the
WebSocket server. Wall time includes both. Socket profiles are sampled
self-hit totals grouped by function name. In the Chrome trial a single
page is redrawn for 60 animation ticks after warm-up. Compare per-frame
CPU and event counts. The listener checks for exact repeats and sends
CDP acknowledgements. No terminal or PNG worker participates.

### Local comparison and crop encoding

[Results](../docs/v8/local-cost.ja.md). Use the fixtures, Node binaries and
lab from the Up study below. Start with a new output directory. Run
the isolated trials from 8e767c3. The paced replay also needs the
local-replay script and matching live.py on this branch.

```bash
mkdir "$out/local"
python3 -B scripts/v8/local-encode.py "$lab"
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  v=$(node -p 'process.versions.node.split(".")[0]')
  bash scripts/v8/local-cost.sh "$lab" "$out/local"
  bash scripts/v8/encode-run.sh "$lab" "$out/local"
  node scripts/v8/encode-check.mjs "$lab" > "$out/local/check$v.jsonl"
  bash scripts/v8/local-replay.sh "$lab" "$out/local"
done
python3 -B scripts/v8/local-report.py "$out/local"
python3 -B scripts/v8/evaluation-report.py "$out/local"/replay{24,26}.jsonl
```

The offline copy is in docs/v8/data/allocation/m1/local. Profile runs
retain a reference for 23 pairs. Local and encode timing processes send
an explicit reference per pair. Do not compare their absolute times.

### Prove changes in Up-filtered PNGs

[Results](../docs/v8/up-proof.ja.md). Start from the lab prepared for
[stream allocation](#stream-allocation-and-compressed-samples), including
the fixed Chrome corpus. Use fresh output directories. Fetch PR 110
for the pinned input generator. Node 24 builds the exact same PNGs for
both runtimes. Revision 5844127 contains the two traversal orders and
the first-scanline hint. Revision 80fe057 adds the Chrome color tests.

```bash
git fetch origin refs/pull/110/head
git fetch origin refs/pull/112/head
git fetch origin refs/pull/113/head
mkdir "$out/up"
python3 -B scripts/v8/up.py "$lab"
"$NODE24" "$lab/up-input.mjs" "$lab/test"
python3 -B scripts/v8/up-next.py "$lab"
python3 -B scripts/v8/up-channel.py "$lab"
python3 -B scripts/v8/channel-choice.py "$lab"
FADE_TEST=1 "$NODE24" scripts/v8/scenes.mjs "$lab/FADE_TEST" "$lab/corpus/new.webm"
CHANNEL_TEST=1 "$NODE24" scripts/v8/scenes.mjs "$lab/CHANNEL_TEST" "$lab/corpus/new.webm"
(cd "$lab"; shasum -a 256 CHANNEL_TEST/*/*.png) > "$out/up/colors.sha256"
(cd "$lab"; shasum -a 256 FADE_TEST/*/*.png) > "$out/up/fade.sha256"
"$NODE24" scripts/v8/phase-audit.mjs "$lab/FADE_TEST" > "$out/up/fade.jsonl"
"$NODE24" scripts/v8/up-audit.mjs "$lab" "$out/up/fade.jsonl" > "$out/up/fade-proof.jsonl"
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  v=$(node -p 'process.versions.node.split(".")[0]')
  node scripts/v8/up-invariants.mjs
  bash scripts/v8/up-run.sh "$lab" "$out/up"
  bash scripts/v8/up-hint.sh "$lab" "$out/up"
  node scripts/v8/up-audit.mjs "$lab" "$out"/{audit,panels}.jsonl > "$out/up/chrome$v.jsonl"
  bash scripts/v8/fade-run.sh "$lab" "$out/up"
  bash scripts/v8/up-band-audit.sh "$lab" "$out"
  bash scripts/v8/up-next.sh "$lab" "$out/up"
  bash scripts/v8/up-paired.sh "$lab" "$out/up"
  bash scripts/v8/channel-run.sh "$lab" "$out/up"
  bash scripts/v8/channel-live.sh "$lab" "$out/up"
  bash scripts/v8/choice-run.sh "$lab" "$out/up"
done
python3 -B scripts/v8/up-report.py "$out/up"
python3 -B scripts/v8/evaluation-report.py "$out/up"/fade{24,26}.jsonl
```

Use docs/v8/data/allocation/m1/up for offline analysis. Each forced
comparison records the product first. The subsequent columns in
compare-up are evalDensity, columns and rows. In compare-hint they are
evalDensity, rows and upHint. In compare-next they are columns,
nextColumn and rows. Timed replays include the detection cost and
use the normal cooldown. Profiles and instruction traces are separate.

### Compare Node builds on the same ARM64 host

Use the lab prepared above, Homebrew and npm binaries for Node 26.15.1
and the same Node 24.1.0 fixture builder. The build comparison uses
the idle case from 6400d39, with an explicit seed for every pair. Keep
each output path fresh. The x64 counterexample runner is pinned to PR
110 and uses a temporary directory for images. Run in a full clone.

```bash
bash scripts/v8/build-run.sh "$lab" "$out/builds" "$NODE26" "$NODE26_NPM"
bash scripts/v8/codec-build.sh "$lab" "$out/builds" "$NODE26" "$NODE26_NPM"
python3 -B scripts/v8/build-report.py "$out/builds"
git fetch origin refs/pull/110/head
counter=$(mktemp -d)
git archive b77b0c07eb9961638437f34ae45bd2cd36475724 scripts/v8 kit/base docs/v8/data/allocation/ryzen-predict | tar xf - -C "$counter"
(
  export GIT_DIR="$(git rev-parse --absolute-git-dir)"
  cd "$counter"
  python3 -B scripts/v8/predict-counter.py out "$NODE24" "$NODE26"
  python3 -B scripts/v8/predict-counter.py bundled "$NODE24" "$NODE26_NPM"
  for f in inputs.sha256 pairs{24,26}.jsonl sequences{24,26}.jsonl; do
    cmp "docs/v8/data/allocation/ryzen-predict/$f" "bundled/$f"
  done
)
```

### Evaluate the eight studies

[Observations](../docs/v8/evaluation.md) and [Intel handoff](../docs/v8/evaluation.ja.md).
Use a full checkout including b077496. Use Bash with absolute paths in
NODE24 and NODE26 for 24.1.0 and 26.15.1. Record VM status, CPU constraints,
Node, V8 and zlib. Run on an otherwise idle machine. The native x64 entry
point runs the portable controls together and can include the optional
replay suite in the same invocation. Python 3.9+, shasum, git, tar and a
working PTY are required. No npm install is needed for the portable steps.

```bash
lab=$(mktemp -d)
# Choose one entry point. On Intel the output directory must be new.
if [[ $("$NODE24" -p process.arch) == x64 ]]; then
  bash scripts/v8/evaluation-intel.sh "$lab/pair" "$NODE24" "$NODE26"
else
  INCLUDE_CONTROLS=1 bash scripts/v8/evaluation-portable.sh "$lab/pair" "$NODE24" "$NODE26"
fi
```

The portable script records PNG hashes, profiles, process CPU, elapsed
time, a single-thread pool, concurrent file reads, Worker retirement,
generated code, crop retention and inline writes. Check for empty compiler
blocks or an incomplete marker before using disassembly. The M1 retention
and PTY controls were collected separately in controls24 and controls26.
The portable revision file predates the additional reset runs at f697d49.

For optional replay, install the pinned packages, ffmpeg with libvpx,
Chrome Headless Shell and kitty with its parser test helpers. Export
CASTY_TEST_HEADLESS_SHELL and KITTY_BIN as absolute executable paths.
The M1 run used Chrome 159.0.8154.112. On Intel set WITH_REPLAY=1 **before**
the command above to include the following replay, extra, pixels and
hybrid groups. Only compare matching hashes as identical fixtures.
Keep generated pictures, browser profiles and window captures local.

```bash
# For manual reproduction, create the corpus once and use both runtimes.
bash scripts/v8/evaluation-scenes.sh "$lab/corpus"
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  bash scripts/v8/evaluation-replay.sh "$lab"
  bash scripts/v8/evaluation-extra.sh "$lab"
  bash scripts/v8/evaluation-pixels.sh "$lab"
  bash scripts/v8/evaluation-hybrid.sh "$lab"
  bash scripts/v8/evaluation-controls.sh "$lab"
done
```

On macOS with a graphical session, the next commands launch private
kitty windows and inject clicks, keys and wheel input into their PTYs.
Use the local managed shell and the default kitty installation. The
optional CHECK_WINDOW=1 reads only the test window. Use a separate run for
this check. It adds capture time and needs screen capture access.

```bash
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  v=$(node -p 'process.versions.node.split(".")[0]')
  ROUNDS=3 python3 -B scripts/v8/evaluation-terminal.py "$lab/terminal$v"
  FULL_NOISE=1 PAIR_ONLY=1 ROUNDS=2 python3 -B scripts/v8/evaluation-terminal.py "$lab/noise$v"
done

# Verify the checked-in data, without launching a browser or terminal.
o=docs/v8/data/evaluation/m1
python3 -B scripts/v8/evaluation-check.py
python3 -B scripts/v8/evaluation-report.py "$o"/{broad,costs,long,FHD,RETINA,oracle,rgb,file,planned,hybrid}{24,26}.jsonl
python3 -B scripts/v8/evaluation-report.py "$o"/pair/{portable,onset,compare,single}{24,26}.jsonl
python3 -B scripts/v8/check-data.py
```

Read the paired deltas in command order from evaluation-portable.sh.
Each ordinary replay reports the median of per-run means of scene p95s.
The one-frame threshold uses only posted frames with replies. Compare lost
replies and the output counts separately. Keep Chrome process CPU, parser
CPU, and observed terminal writes separate.

### Continue an inconclusive PNG prefix

[Findings](../docs/v8/continue.md). Use the fixed b077496 Worker and the
same installations and fixtures as in the next section. Prepare one fresh
directory per machine. Only the portable steps need to run on a machine
without the original Chrome captures. Run the Node commands with Node 24.1.0
and 26.15.1 separately. Keep the system idle for timing. The pool controls
modify one test process only.

```sh
lab=$(mktemp -d)
python3 -B scripts/v8/continue_lab.py "$lab"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/portable"
python3 -B scripts/v8/continue-fixtures.py "$lab/portable"

# Repeat from here for each Node version, keeping the same fixtures.
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/continue-check.mjs "$lab/portable" "$lab" > "$lab/check-portable$v.jsonl"
PAIR_CPU=1 SCENES=allRows,topOnly node scripts/v8/front-worker.mjs "$lab/portable" kit/base \
  "$lab"/{tight,stream,step,bulk} > "$lab/portable$v.jsonl"
PAIR_CPU=1 SCENES=after4,after7,after9,after14,after36 node scripts/v8/front-worker.mjs "$lab/portable" \
  kit/base "$lab"/{refine,density} > "$lab/onset$v.jsonl"
python3 -B scripts/v8/continue-report.py "$lab"
```

For a full run, create the eight-scene test directory and pairs.jsonl
as in [Prefix rejection](#prefix-rejection-without-repeated-frames).
The five-scene subset below is a follow-up selected after the pair audit.
Use the same PNGs on both versions. Run the following setup once.

```sh
mkdir "$lab/five" "$lab/mix" "$lab/late"
ln -s "$bench/edge/edgeTwin" "$bench"/frames/{gallery,embedded} "$lab/late/"
ln -s "$bench"/frames/{feed,film,hud} "$bench/harbor/harborOverlay" "$lab/test/topOnly" "$lab/five/"
ln -s "$lab/test"/* "$lab/five"/{feed,harborOverlay} "$lab/mix/"
```

Repeat for each Node binary. Timed comparisons rotate Worker order over
eight measured rounds after two warmups. The optional CPU measurements use
process CPU, including the libuv pool. Run profiling separately. The normal
and early compiler settings are the same as the prefix test.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/continue-check.mjs "$lab/test" "$lab" > "$lab/check$v.jsonl"
node scripts/v8/continue-audit.mjs "$lab/pairs.jsonl" "$bench" > "$lab/audit$v.jsonl"
node scripts/v8/continue-audit.mjs "$lab/pairs.jsonl" "$bench" "$lab/step" > "$lab/stages$v.jsonl"
node scripts/v8/continue-audit.mjs "$lab/pairs.jsonl" "$bench" "$lab/refine" refine > "$lab/verify$v.jsonl"
SCENES=pan,topOnly,film,hud,ad,harborLane node scripts/v8/front-worker.mjs "$lab/test" kit/base \
  "$lab"/{tight,serial,gated,stream,bulk} > "$lab/worker$v.jsonl"
for n in 1 4; do
  UV_THREADPOOL_SIZE=$n PAIR_CPU=1 SCENES=pan,topOnly,hud node scripts/v8/front-worker.mjs \
    "$lab/test" kit/base "$lab"/{stream,bulk} > "$lab/pool$v-$n.jsonl"
done
PAIR_CPU=1 SCENES=pan,film,topOnly,harborLane node scripts/v8/front-worker.mjs "$lab/test" \
  "$lab"/{stream,word,step,wide} > "$lab/step$v.jsonl"
PAIR_CPU=1 SCENES=film,feed,harborOverlay,hud,topOnly node scripts/v8/front-worker.mjs "$lab/five" \
  "$lab"/{stream,step,refine} > "$lab/refine$v.jsonl"
node scripts/v8/continue-sweep.mjs "$lab/pairs.jsonl" "$bench" "$lab" > "$lab/sweep$v.jsonl"
node scripts/v8/continue-audit.mjs "$lab/pairs.jsonl" "$bench" "$lab/density" density > "$lab/density$v.jsonl"
PAIR_CPU=1 SCENES=film,feed,harborOverlay,hud,topOnly,pan node scripts/v8/front-worker.mjs "$lab/mix" \
  "$lab"/{refine,density} > "$lab/cuts$v.jsonl"
PAIR_CPU=1 SCENES=gallery,edgeTwin,embedded node scripts/v8/front-worker.mjs "$lab/late" \
  kit/base "$lab"/{refine,density} > "$lab/late$v.jsonl"
python3 -B scripts/v8/front-code.py "$lab" stream step refine
for mode in base stream step; do
  worker="$lab/$mode/lib/png-patch.js"
  if [ "$mode" = base ]; then worker="$PWD/kit/base/lib/png-patch.js"; fi
  SCENES=pan,topOnly PROFILE_FRONT=1 PROFILE_WORKER="$worker" node scripts/v8/profile-scenes.mjs \
    "$lab/test" "$lab/prof$v-$mode" > "$lab/prof$v-$mode.jsonl"
done
```

For the headless terminal replay use the macOS prerequisites below.

```sh
export KITTY_BIN=/Applications/kitty.app/Contents/MacOS/kitty
for setname in test five mix late; do
  flag=--continue; timing=live; check=pixels
  if [ "$setname" = five ]; then flag=--continue-step; timing=five; check=checked; fi
  if [ "$setname" = mix ]; then flag=--continue-refine; timing=mix; check=exact; fi
  if [ "$setname" = late ]; then flag=--continue-density; timing=tail; check=tailcheck; fi
  HZ=24 python3 -B scripts/v8/live.py "$lab/$setname" 3 --replay --decode --parser --shm \
    "$flag" --timeline --parser-spans > "$lab/$timing$v.jsonl"
  HZ=60 python3 -B scripts/v8/live.py "$lab/$setname" 1 --replay --decode --parser --shm \
    "$flag" --pixels --lockstep > "$lab/$check$v.jsonl"
done
python3 -B scripts/v8/continue-report.py "$lab"
python3 -B scripts/v8/continue-report.py docs/v8/data/continue
```

A completed stream counts once. For early returns, probes and hits count
the partial streams and their output bytes. The streaming rows have null
inflateUs because simultaneous operations overlap. Decode timestamps in
these rows cover final validation after the asynchronous reads. Compare
post-to-return times or ready times instead.

### Prefix rejection without repeated frames

Run from the research/v8-adaptive checkout. The [results](../docs/v8/front.md)
use the frozen b077496 Worker. Only temporary builds change. Start with the
portable controls on any machine with Python 3.9+ and Node 24.1.0 or 26.15.1.
Use one lab per machine. Prepare once and repeat the Node steps per version.
The synthetic pair has identical leading IDAT data for a full-width moving
strip and a moving full screen. All 24 frames in either stream are distinct.

```sh
lab=$(mktemp -d)
python3 -B scripts/v8/front_lab.py "$lab"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/portable"
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/front-check.mjs "$lab/portable" "$lab"
SCENES=allRows,topOnly node scripts/v8/front-worker.mjs "$lab/portable" kit/base \
  "$lab"/{proof,tight,byte} > "$lab/portable$v.jsonl"
SCENES=allRows,topOnly node scripts/v8/front-worker.mjs "$lab/portable" kit/base \
  "$lab"/{tight,short} > "$lab/short$v.jsonl"
```

For the full run use the same Chrome captures for every variant. Generate
the directories once with the scenes.mjs commands below, including the
FRESH_MAP, HARBOR_MAP, RIDGE_MAP, EDGE_MAP, MIX_SCENES and HOLD_PHASES sets.
The scene order and compression can vary across captures. Do not mix new
images with the archived pair indices. Use Node 24 for the initial audit.

```sh
python3 -B scripts/v8/front-fixtures.py "$bench" "$lab/test"
SCENES=film,pan,hud,ad,embedded,scroll PROFILE_WORKER="$PWD/kit/base/lib/png-patch.js" \
  node scripts/v8/profile-scenes.mjs "$bench/frames" "$lab/base" > "$lab/prof.jsonl"
node scripts/v8/front-audit.mjs "$bench"/{frames,holdout,harbor,fresh,ridge,edge,mix,phases} \
  kit/cadence > "$lab/pairs.jsonl"
node scripts/v8/front-sweep.mjs "$lab/pairs.jsonl" "$bench" > "$lab/sweep.jsonl"
export KITTY_BIN=/Applications/kitty.app/Contents/MacOS/kitty
HZ=24 python3 -B scripts/v8/live.py "$lab/test" 1 --replay --decode --parser --shm \
  --front --timeline --parser-spans > "$lab/first.jsonl"
```

Run the following per Node version. The parser commands require macOS,
the pinned optional bindings and kitty 0.45.0. Keep CPU profiles, generated
code and timings separate. The replay counters probes and hits here mean
partial inflate attempts and their output bytes. Inspect verify for failed
probes before using those byte totals. The Worker timer includes four fresh
seed comparisons per rotation. A null or undefined reply requests full output.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/front-check.mjs "$lab/test" "$lab"
node scripts/v8/front-verify.mjs "$lab/pairs.jsonl" "$bench" > "$lab/verify$v.jsonl"
node scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{proof,tight,byte} > "$lab/worker$v.jsonl"
SCENES=pan,film,topOnly node scripts/v8/front-worker.mjs "$lab/test" kit/base \
  "$lab"/{tight,short} > "$lab/short-real$v.jsonl"
python3 -B scripts/v8/front-code.py "$lab"
for mode in base tight byte; do
  worker="$lab/$mode/lib/png-patch.js"
  if [ "$mode" = base ]; then worker="$PWD/kit/base/lib/png-patch.js"; fi
  SCENES=pan,topOnly PROFILE_FRONT=1 PROFILE_WORKER="$worker" node scripts/v8/profile-scenes.mjs \
    "$lab/test" "$lab/prof$v-$mode" > "$lab/prof$v-$mode.jsonl"
done
HZ=24 python3 -B scripts/v8/live.py "$lab/test" 3 --replay --decode --parser --shm \
  --front-tight --timeline --parser-spans > "$lab/live$v.jsonl"
HZ=60 python3 -B scripts/v8/live.py "$lab/test" 1 --replay --decode --parser --shm \
  --front-tight --pixels --lockstep > "$lab/pixels$v.jsonl"
python3 -B scripts/v8/front-report.py "$lab"
python3 -B scripts/v8/front-report.py docs/v8/data/front
```

### Retention and receiver controls

Run on the research/v8-adaptive branch. Use Python 3 and the Node 24.1.0
or 26.15.1 binary on PATH. The Worker tests need only the checkout.
Keep one fresh lab directory for both versions. Run prepare once.
Keep timing separate from profiling. Each log is created only once.

```sh
lab=$(mktemp -d)
python3 -B scripts/v8/retention-run.py "$lab" prepare
# Repeat the following four commands for each Node binary.
python3 -B scripts/v8/retention-run.py "$lab" worker
python3 -B scripts/v8/retention-control.py "$lab"
python3 -B scripts/v8/retention-run.py "$lab" profile
python3 -B scripts/v8/retention-run.py "$lab" shape
```

Each timed Worker group has its own control. The first two compare the
adaptive trial with three alternatives in eight rotations after two warmups.
The 48-frame control compares four slots, combined and gated, with identical
compressed image data split across different PNG chunks. Shape compares
the four-state version with and without an initial pause property.
The profile and shape stages use the normal and early settings below.

For the receiver tests install the pinned optional packages on macOS and
use kitty 0.45.0. Unset SCENES, REPEATS, RETINA, FHD and CAPTURE_SHM.
Capture once under Node 24. This saves the six synthetic streams locally,
compares commands and payloads after replacing random shm names, then
replays them in a fresh headless parser for each run. Columns are target
and observed send time from scene start, parser CPU and wall time, all in
microseconds. Keep the wire files private to the lab. Repeat live under
both versions. The last two directories in the optional audit come from
the 21-scene replay below.

```sh
export KITTY_BIN=/Applications/kitty.app/Contents/MacOS/kitty
python3 -B scripts/v8/retention-run.py "$lab" capture
python3 -B scripts/v8/retention-run.py "$lab" live
node scripts/v8/retention-audit.mjs "$lab" "$lab/frames" "$bench/frames" "$bench/holdout"
python3 -B scripts/v8/retention-report.py "$lab"
python3 -B scripts/v8/retention-report.py docs/v8/data/retention
```

The audit forces every comparison and checks each patch against b077496.
The four counts are adaptive, four, combined and gated. Bytes count cumulative
suffix and patch copies on insertion, excluding the shared prefix and heap
overhead. The audit includes no timing. [Results](../docs/v8/retention.md).

### Adaptive crop trial

Use the research/v8-adaptive checkout, from its root. The frozen kit and
the trial share the same fixtures. Use Python 3 and Node 24.1.0 or 26.15.1. Run each Node build separately. Both
of the following commands work without Chrome, kitty or npm installation.
Use a fresh output directory. The reference build is b077496.

```sh
lab=$(mktemp -d)
v=$(node -p 'process.versions.node.split(".")[0]')
python3 -B scripts/v8/adaptive-trial.py "$lab/worker$v" --worker-only
python3 -B scripts/v8/adaptive-trial-report.py "$lab/worker$v"
```

Worker samples are base, one saved entry per slot, then the current
adaptive implementation. Each of eight rotations checks all returned
patches against the baseline, after two warmups. The separate guard
check covers one-pixel edits off the probe, base replacement and discard.
The six sequences use the input order from the M1 replay of PR #101.

For the [x64 replication](../docs/v8/adaptive-x64.ja.md), repeat the
worker-only run in a fresh directory and keep the first run separate.
Run the following commands after timing with the same Node on PATH.
The profiles use the fixed still and moving scenes. The code inspection
uses the six ordered sequences in an isolated trial Worker. The decision
log uses a separate instrumented copy and checks the patches again.

```sh
python3 -B scripts/v8/adaptive-trial.py "$lab/repeat$v" --worker-only
python3 -B scripts/v8/adaptive-trial-report.py "$lab/repeat$v"
for mode in base trial; do
  worker="$PWD/lib/png-patch.js"
  if [ "$mode" = base ]; then worker="$PWD/kit/base/lib/png-patch.js"; fi
  SCENES=cadenceStill,cadenceFull PROFILE_WORKER="$worker" node scripts/v8/profile-scenes.mjs \
    kit/cadence "$lab/worker$v/$mode" > "$lab/worker$v/$mode.jsonl"
done
python3 -B scripts/v8/adaptive-code.py "$lab/worker$v/code"
node scripts/v8/adaptive-events.mjs > "$lab/events$v.jsonl"
python3 -B scripts/v8/adaptive-cross.py "docs/v8/data/adaptive-trial/trial$v" "$lab/worker$v" "$lab/repeat$v"
```

The normal listings use the default compiler thresholds. The early
listings disable Maglev and concurrent recompilation and lower the
TurboFan invocation threshold to 100. This makes small helpers easier
to inspect. Keep both runs out of timing. Each JSON file records code
objects in compilation order. Each text listing shows the last recorded
version of that function with absolute addresses removed.

For the complete comparison on macOS, install the pinned dependencies
including optional bindings. Use kitty 0.45.0. The first command below
repeats the Worker trial, checks reconstructed pixels in lockstep and
measures normal scheduling at 30 Hz with shared memory for four rotations.
The two additional corpora use [the 14 scenes](#screen-change-replay)
and [seven further scenes](#crop-compression-and-cdp-clips)
in `$bench/frames` and `$bench/holdout`. Capture these only once, as in
the earlier study. Skip the loop if only the fixed kit is available.

```sh
export KITTY_BIN=/Applications/kitty.app/Contents/MacOS/kitty
python3 -B scripts/v8/adaptive-trial.py "$lab/trial$v"
for setname in frames holdout; do
  HZ=24 python3 -B scripts/v8/live.py "$bench/$setname" 2 --replay --decode --parser --shm \
    --adaptive-crops --timeline --parser-spans > "$lab/trial$v/$setname.jsonl"
done
python3 -B scripts/v8/adaptive-trial-report.py "$lab/trial$v"
for mode in base trial; do
  worker="$PWD/lib/png-patch.js"
  if [ "$mode" = base ]; then worker="$PWD/kit/base/lib/png-patch.js"; fi
  SCENES=cadenceStill,cadenceFull PROFILE_WORKER="$worker" node scripts/v8/profile-scenes.mjs \
    kit/cadence "$lab/trial$v/$mode" > "$lab/trial$v/$mode.jsonl"
done
```

For each rotation sum resource use and average per-scene median and
nearest-rank p95 reply times. Report medians across rotations. Hits count
individual crops. The adaptive runner copies the checked-out kitty.js and
png-patch.js into the baseline archive, so repeat it at the measured commit.
Data for other replay policies still comes from the original archive.

The synchronous TTY buffer is used only on inline transfers. Isolate it
with partial frames disabled and compare output hashes. The ownership
check simulates an interrupted write, pending output and an asynchronous
fallback. Run setup once and repeat the last two commands per Node build.

```sh
mkdir "$lab/base"
git archive b077496 lib package.json | tar -x -C "$lab/base"
cp -R "$lab/base" "$lab/inline"
cp lib/kitty.js "$lab/inline/lib/"
node scripts/v8/inline-ownership.mjs .
python3 scripts/v8/tty-test.py "$lab/base" "$lab/inline" --rounds 4 > "$lab/tty$v.jsonl"
```

### Replaying the x64 candidates on M1

The M1 follow-up used the scripts from [PR #101](https://github.com/sanohiro/casty/pull/101)
in a separate worktree. Run from the ARM research checkout with its
dependencies installed, native Node on PATH and kitty 0.45.0 on macOS.
The Python reports using strict zip need Python 3.10 or later. Use a new
output folder for each run. Repeat the loop with Node 24.1.0 and 26.15.1
in turn, keeping PATH and the explicit Node binary in sync.

```sh
git fetch origin pull/101/head
lab=$(mktemp -d)
git worktree add --detach "$lab/src" 84a750260002b21faedb576f0b9c5845ed565007
ln -s "$PWD/node_modules" "$lab/src/node_modules"
export KITTY_BIN=/Applications/kitty.app/Contents/MacOS/kitty
# Repeat from here for the second Node build.
v=$(node -p 'process.versions.node.split(".")[0]')
for mode in predict cold block overflow long; do
  case "$mode" in
    predict|long) driver=cycle; set -- "--$mode" ;;
    cold) driver=overflow; set -- --cold ;;
    *) driver=$mode; set -- ;;
  esac
  python3 -B "$lab/src/scripts/v8/x64-$driver.py" "$lab/m1-$mode-$v" "$(command -v node)" "$@"
done
python3 "$lab/src/scripts/v8/x64-report.py" "$lab"/m1-*-"$v"
python3 scripts/v8/recurrence-report.py "$lab/m1-long-$v/long.jsonl"
```

The long replay repeats 24 inputs four times at 30 Hz without manually
resetting the cache. It compares base, reuseCrop and two. The predictive
policy is only in the forced Worker experiment. Percentiles use nearest
rank for p95 and median for p50 among completed replies. Also report
output counts and the subset of matched runs with all 96 replies. The
subset can be biased and supplements the full results.

### Live Chrome comparison

Run from the repository root after installing dependencies. Use a managed
Headless Shell path, Python 3 and FFmpeg with libvpx. The runner extracts
the pinned revision to a temporary directory, applies only the PNG variants
and counts worker events with shared counters. It rotates execution order
and launches a fresh Chrome process per run with a temporary profile per
variant. No current browsing data or interactive terminal is required.

```sh
export CASTY_TEST_HEADLESS_SHELL="$HOME/.casty/browsers/chrome-headless-shell-159.0.8154.112/chrome-headless-shell"
clips=$(mktemp -d)
ffmpeg -f lavfi -i 'mandelbrot=size=1280x720:rate=24' -t 4 -pix_fmt yuv420p \
  -c:v libvpx -deadline realtime -cpu-used 6 -b:v 3M "$clips/clip.webm"
python3 scripts/v8/live.py "$clips/clip.webm" 3 > "$clips/live.jsonl"
ffmpeg -f lavfi -i 'testsrc2=size=1280x720:rate=24,noise=alls=50:allf=t+u' \
  -t 4 -pix_fmt yuv420p -c:v libvpx -deadline realtime -cpu-used 6 -b:v 16M "$clips/noise.webm"
python3 scripts/v8/live.py "$clips/noise.webm" 1 --control
```

Use 1920 × 1080 at DPR 1 with 160 × 45 cells. Chrome plays a centered
1280 × 720 VP8 clip. After 350 ms of warmup per scene, measure three
seconds of playback, 40 letters 70 ms apart and 40 wheel reports 45 ms
apart. Include a further 180 ms per scene. Keep deduplication, backoff
and file writes active. Suppress terminal commands and simulate a reply
after 12 ms. CPU includes Node and its worker, excluding Chrome.

For typing the page encodes the text length in the first pixel. After
timing, read that marker from the source PNG associated with each output.
Measure from input injection to the first output incorporating the letter.
This excludes terminal decoding and display. The marker adds a second
changed region. The control checks whether a noisy video can trigger the
probe. It does not compare performance across variants.

### Screen change replay

Capture once with the shell selected above. The [MDN flower clip](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm)
used here has SHA-256 `c6f8a348953395598a9a73b9bab1676436410797bce9f398f4be1531d6e76dda`.
The replay needs approximately 200 MiB for captured frames.

```sh
bench=$(mktemp -d)
curl -fL https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm -o "$bench/flower.webm"
mkdir "$bench/frames"
node scripts/v8/scenes.mjs "$bench/frames" "$bench/flower.webm"
python3 scripts/v8/live.py "$bench/frames" 3 --replay > "$bench/replay.jsonl"
node scripts/v8/check-scenes.mjs "$bench/frames" "$lab/base"
node scripts/v8/check-scenes.mjs "$bench/frames" "$lab/png"
```

The last two commands use the temporary checkouts from the V8 replay above.
They force every pair through a worker separately from timing. Reconstruct
each patch result from the current full base, compare RGB bytes with the
source frame, and check returned buffers for full updates.

Each sequence uses 24 Chrome screenshots at 1280 × 720. The sender
receives them at 24 Hz on a 128 × 40 grid with simulated 12 ms file
acknowledgements. Reset the frame cache between sequences. Mark only root
scroll frames as moved. The feed simulates a scrolling inner region.
The two pause phases last 12 frames each. The animation repeats each
position twice and the article moves its underline every fourth frame.

The baseline is b077496. The png variant adds the central probe.
The adaptive variant independently modifies file transport. After a
full reply taking at least 5 ms, try smaller PNGs (8 KiB of Base64
instead of 32 KiB). During backoff after a failed comparison, look at
64 characters at each quarter boundary. A new match can trigger one
early exact comparison. These are compressed stream offsets, not screen
coordinates. Neither change bypasses the exact comparison.

Each record includes output count, first patch index (zero-based, −1
if absent), patch count, worker counters, process CPU time in ms and
frame arrival to output times in ms. Multiply bytes by 0.75 for approximate
PNG payload excluding protocol overhead. Check output counts alongside
bytes since frames can be skipped. The sender measures neither Chrome
capture nor terminal decoding. Results include startup costs and apply
to this pacing, fixture, viewport and transport only.

M1, Node 24.1.0, Headless Shell 159.0.8154.112. Each cell reports
**PNG KiB / sender CPU ms / patch count**, medians of three runs.
[Raw records](../docs/v8/data/m1-scenes.jsonl) include output counts.
Both worker implementations passed 322 offline checks each, including
160 reconstructed patch results each. This checks the images separately
from scheduling. In particular, the adaptive gallery run sometimes
sent fewer frames, so its lower total does not imply better compression.

| Scene | Baseline | Central probe | Adaptive |
|---|---:|---:|---:|
| film | 24017 / 140 / 0 | 24017 / 159 / 0 | 24017 / 154 / 0 |
| embedded | 19207 / 133 / 0 | 19207 / 133 / 0 | 19207 / 137 / 0 |
| pause | 15072 / 156 / 5 | 16668 / 141 / 3 | 14263 / 172 / 6 |
| animation | 265 / 158 / 5 | 265 / 155 / 5 | 265 / 171 / 5 |
| platform | 518 / 41 / 0 | 518 / 44 / 0 | 518 / 65 / 0 |
| sprite | 519 / 40 / 0 | 519 / 41 / 0 | 28 / 99 / 23 |
| pan | 21876 / 126 / 0 | 21876 / 132 / 0 | 21876 / 130 / 0 |
| hud | 10949 / 187 / 12 | 16373 / 186 / 6 | 16373 / 184 / 6 |
| gallery | 23737 / 146 / 0 | 23737 / 146 / 0 | 22747 / 186 / 0 |
| article | 431 / 68 / 5 | 431 / 72 / 5 | 431 / 67 / 5 |
| scroll | 7672 / 49 / 0 | 7672 / 54 / 0 | 7672 / 51 / 0 |
| feed | 13844 / 144 / 3 | 13844 / 148 / 3 | 13844 / 173 / 3 |
| ad | 423 / 240 / 23 | 423 / 260 / 23 | 423 / 260 / 23 |
| ads | 5807 / 276 / 13 | 1733 / 392 / 23 | 3770 / 345 / 18 |

Film and embedded play live-action footage full screen and in an article.
Pause switches from embedded video to a moving rectangle. Platform and
sprite use the same flat art with and without background motion. Pan
moves a photo, HUD adds two moving elements to a fixed photo, and gallery
pans only the inset. Feed scrolls then holds with video playing. Ad and
ads vary one or two independent regions alongside static text.

### V8 profiles and retry experiments

Use the frames from the screen change replay above. Run the CPU profile
separately. An inspector session inside the worker enables the CPU profiler
with a requested sampling interval of 250 µs. For each scene, warm up once
then run three passes through all 23 candidates with a new seed per pass.
Even duplicates and scroll frames go to the worker here. Classify V8 stacks
containing processChunkSync by decode or crop before grouping the remaining
compare, idle and other samples. The [M1 profiles](../docs/v8/data/worker-m1/)
replace the checkout path with /casty. The profile totals include idle time.

```sh
node scripts/v8/profile-scenes.mjs "$bench/frames" "$bench/profiles" > "$bench/profile.jsonl"
python3 scripts/v8/report.py "$bench/profile.jsonl"
python3 scripts/v8/live.py "$bench/frames" 3 --replay --retry > "$bench/retry.jsonl"
export SCENES=film,pan,embedded,hud,pause,feed,gallery
HZ=30 python3 scripts/v8/live.py "$bench/frames" 3 --replay --bounded > "$bench/bounded.jsonl"
HZ=18 ACK_MS=22 python3 scripts/v8/live.py "$bench/frames" 3 --replay --bounded > "$bench/bounded18.jsonl"
SCENES=film,embedded,pause,pan REPEATS=4 python3 scripts/v8/live.py "$bench/frames" 2 --replay --bounded > "$bench/long.jsonl"
unset SCENES
python3 scripts/v8/report.py "$bench/retry.jsonl"
```

Replay defaults to 24 Hz and 12 ms per simulated acknowledgement. The
retry variant can defer the first retry by up to 500 ms. It rechecks early
on newly matching compressed spans or three successive PNG length changes
below 0.1%. Early keeps the original deadline. Bounded uses only the spans
to trigger an early check and two small length changes to cancel a deferral.
All three use the existing exact comparison for patches. Counts include
seed inflations. inflateUs sums elapsed time around inflateSync, including
allocation and any scheduling delay. CPU is measured separately. First is
the zero-based index of the first patch, or −1 for no patch. Compare runs
individually when some runs have no patches.

For the isolated Up loop, extract clean copies of b077496. Use the same
commands with both Node 24.1.0 and 26.15.1 on PATH. The first loop compares
four-byte arithmetic, manual unrolling and an index change. The second
compares two variants that retain the scalar loop under 128 bytes. Hybrid
skips equal words. Dense always adds them.

```sh
for v in base word lanes plain hybrid dense; do
  mkdir "$bench/$v"
  git archive b077496 lib package.json | tar -x -C "$bench/$v"
  if [ "$v" != base ]; then git -C "$bench/$v" apply "$PWD/scripts/v8/$v.patch"; fi
done
node scripts/v8/compare-loop.mjs "$bench/frames" "$bench/base" "$bench/word" "$bench/lanes" "$bench/plain" > "$bench/loops.jsonl"
node scripts/v8/compare-loop.mjs "$bench/frames" "$bench/base" "$bench/hybrid" "$bench/dense" > "$bench/hybrid.jsonl"
node scripts/v8/roundtrip.mjs "$bench/frames" "$bench/base" "$bench/hybrid" "$bench/dense" > "$bench/roundtrip.jsonl"
python3 scripts/v8/report.py "$bench/roundtrip.jsonl"
for v in hybrid dense; do
  node scripts/v8/differential.mjs "$bench/base" "$bench/$v"
  node scripts/v8/check-scenes.mjs "$bench/frames" "$bench/$v"
done
```

The loop reuses eight decoded frames. Measure seven comparisons against
the first, rotating variant order across four warmups and twelve batches.
The round trip includes a new seed, seven transferred images, inflation,
comparison, any crop compression and replies. Use two warmups and eight
batches. Each timing is the mean per candidate. Both harnesses check patch
equality outside the timer. Counts of faster batches are paired by batch
index, not independent process launches. The optional up-test.patch adds
wide cancellation cases to test/kitty.test.js in a full checkout.

Use the same checkouts to isolate the branch skipping equal 32-bit
words and to compare real scheduling against the dense worker.

```sh
node scripts/v8/block-density.mjs "$bench/dense" "$bench/hybrid" > "$bench/density.jsonl"
node --trace-opt --trace-deopt --trace-file-names scripts/v8/roundtrip.mjs "$bench/frames" "$bench/base" "$bench/hybrid" "$bench/dense" > "$bench/v8.log"
SCENES=animation,embedded,feed,ad,ads,platform python3 scripts/v8/live.py "$bench/frames" 4 --replay --dense > "$bench/dense-paced.jsonl"
SCENES=animation,embedded REPEATS=4 python3 scripts/v8/live.py "$bench/frames" 3 --replay --dense > "$bench/dense-long.jsonl"
SCENES=animation,embedded python3 scripts/v8/live.py "$bench/frames" 1 --replay --dense --jit > "$bench/jit.log"
```

Density tests use 1,024 blocks of 512 bytes. In each word flip all four
bytes with the specified probability. Check the resulting sums against
scalar arithmetic. Alternate order for eight warmups and twelve timed
batches. Trace runs are separate from timing. The M1 measurements use
Node 24.1.0 unless the file name ends in 26 (Node 26.15.1). With dense
and up-test applied to a temporary checkout, both versions passed 66
tests in test/kitty.test.js with 13 skips each. The two final worker
prototypes each matched the baseline in 10,000 differential cases and
passed all 322 offline scene checks including 160 reconstructed crops.

### Exact PNG recurrence and precomputed worker inputs

Use the 1280 × 720 scene directory and headless shell above. Run from the
repository root. The harness extracts b077496 into temporary directories.
All six cache variants use file transport and check the complete PNG
against the current full image or a previous candidate for that base.
A short tag alone never authorizes a hit. The 4 MiB budget counts keys
and crop payloads. It excludes metadata, transient copies and the sender's
existing caches. These experiments do not enable a feature in casty.

```sh
python3 scripts/v8/live.py . 3 --live-cycles > "$bench/livecycles.jsonl"
python3 scripts/v8/live.py . 3 --live-cycles --gate --mixed > "$bench/mixed.jsonl"
python3 scripts/v8/live.py . 3 --live-cycles --mixed --window > "$bench/window.jsonl"
python3 scripts/v8/live.py "$bench/frames" 1 --replay --check-cache --window > "$bench/window-check.jsonl"
# Use Node 26.15.1 for this run, then return to 24.1.0.
python3 scripts/v8/live.py . 3 --live-cycles --gate > "$bench/gate26.jsonl"
ACK_MS=22 python3 scripts/v8/live.py "$bench/frames" 3 --replay --cycles > "$bench/cycles.jsonl"
ACK_MS=22 SCENES=ad3,ad6,ad8,ad12,ad24,ads3,hud4 python3 scripts/v8/live.py "$bench/frames" 3 --replay --prefix > "$bench/prefix.jsonl"
ACK_MS=22 SCENES=ad8,ad12,ad24,hud4 python3 scripts/v8/live.py "$bench/frames" 3 --replay --binary > "$bench/binary.jsonl"
python3 scripts/v8/live.py "$bench/frames" 1 --replay --check-cache > "$bench/verified.jsonl"
python3 scripts/v8/live.py "$bench/frames" 3 --memory > "$bench/memory.jsonl"
PROFILE_DIR="$bench/cpu" ACK_MS=22 SCENES=ad4,ad8,ad12,ad24,hud4 python3 scripts/v8/live.py "$bench/frames" 1 --replay --prefix --profile > "$bench/profile-cycles.jsonl"
python3 scripts/v8/inflate-bound.py "$bench/frames" > "$bench/oracle.jsonl"
python3 scripts/v8/report.py "$bench/oracle.jsonl"
```

[Raw runs and main-thread profiles](../docs/v8/data/cycles/). Local paths in
the profiles are shortened. Inspect Worker profiles separately. The live
page advances every 80 ms for 2.6 s with simulated 12 ms replies. Mixed
cases increment an independent label every 4, 8 or 16 steps. Replay reads
fresh strings for 24 inputs at 24 Hz. The numeric suffix gives the period.
Report medians across three rotating runs and compare output counts and
bytes before interpreting CPU time. CPU includes Node's Worker and excludes
Chrome and the terminal. PNG KiB estimates use 0.75 times Base64 length.

- `recent` stores eight whole strings at most. `admit` waits for a repeated
  signature before storing a non-base image.
- `prefix` pins the base and shares its matching 64 Ki-character blocks
  with up to 15 other keys. `predict` waits for a repeated tag after three
  entries. `binary` stores compressed bytes with 48 KiB prefix blocks.
- `--window` runs a separate predict variant with four initial entries and
  eight admissions after an exact hit. Compare counts across these separate
  runs. Their CPU samples were not interleaved with the baseline.
- `--check-cache` interprets Kitty file and deletion commands and checks
  the composited RGB buffer after each send, including scroll and resize.
- `--memory` isolates keys without crops. It compares heapUsed + external
  before and after clearing them, with three GC turns per reading. Only
  this test enables explicit GC. The sliced control keeps substring views.
- `inflate-bound.py` measures the original Worker, copied pre-inflated rows,
  borrowed rows, a precomputed output plan, then borrowed rows plus the plan.
  Repeat with Node 26 for oracle26. Eight images occupy 21.1 MiB of filtered
  scanlines per preloaded Worker. Each batch times one seed and seven forced
  comparisons divided by seven. Discard two warmups and rotate eight batches.
  Compare every returned crop and byte against the other modes. The plan
  uses baseline cell rectangles and full-frame decisions from warmup.
  PNG parsing, input transfers and crop encoding remain timed. Preparation
  and any cost to get such information from Chrome are excluded.

### Restarting PNG inflation at a shared block boundary

Use the same shell, flower clip and 14-scene corpus as above. The test uses
trusted fixture PNGs only. Run with Node 24.1.0 and repeat the Worker comparison
under 26.15.1. [Raw samples and V8 profiles](../docs/v8/data/restart/).

```sh
node --test scripts/v8/restart-test.mjs
node scripts/v8/check-restart.mjs "$bench/frames"
python3 scripts/v8/restart.py "$bench/restart"
r="$bench/restart"
node scripts/v8/check-scenes.mjs "$bench/frames" "$r/restart"
BATCH_FRAMES=24 SCENES=ad,ads,gallery,embedded,film,hud node scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/restart" "$r/late" > "$bench/restart24.jsonl"
SCENES=ad,ads,gallery PROFILE_WORKER="$r/restart/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/frames" "$bench/profiles-restart" > "$bench/resprof.jsonl"
mkdir "$bench/tiles"
TILES=1 node scripts/v8/scenes.mjs "$bench/tiles" "$bench/flower.webm"
node scripts/v8/check-restart.mjs "$bench/tiles"
node scripts/v8/check-scenes.mjs "$bench/tiles" "$r/deferred"
BATCH_FRAMES=24 SCENES=tile40,tile160,tile250,tile340,tile460,tile580 node scripts/v8/roundtrip.mjs "$bench/tiles" "$r/base" "$r/restart" "$r/gate" "$r/probe" > "$bench/tiles.jsonl"
BATCH_FRAMES=24 SCENES=ad,ads,gallery,embedded node scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/deferred" "$r/lazy" > "$bench/lazy-worker.jsonl"
for mode in --restart '--restart --select' --deferred --lazy; do
  hz=24
  if [ "$mode" = --lazy ]; then hz=18; fi
  HZ=$hz ACK_MS=22 SCENES=ad,ads,gallery,embedded python3 scripts/v8/live.py "$bench/frames" 3 --replay $mode
done
python3 scripts/v8/report.py "$bench/tiles.jsonl"
```

The first IDAT stream is indexed only after full inflation succeeds. The
experiment reads DEFLATE symbols to count output bytes at block boundaries.
A restart requires an exact comparison through the last shared compressed
byte. It uses up to 32 KiB of previously decoded bytes as a dictionary.
An empty dynamic block preserves bit alignment for later stored blocks.
The test constructs a zlib header and derives the remaining Adler-32 from
the full checksum and known prefix. Tests include all eight alignments,
stored and compressed blocks, a changed early byte and corrupted trailers.
The JS indexer assumes a valid stream and has no production resource policy.

The tile suffix gives the first moving row. Forced tests include one seed
and 23 comparisons divided by 23, two warmups and eight rotating batches.
Check all returned patch bytes. Restart uses 64 KiB prefix steps and late
uses 192 KiB. Gate first requires a successful patch and checks four bytes
one quarter into the shorter stream. Probe pays for detection without
building the index. Deferred prepares the index after posting the first
qualifying crop below the top quarter. Lazy retains the original seed
string and only extracts IDAT after a successful crop.

Paced files in command order are respace, select, deferred and lazy.
Inflation count includes suffix calls. In deferred and lazy, hits counts
suffix calls. The timed decode interval includes inline index work and
copies. Deferred work after posting is reflected in process CPU. Compare
outputs and payloads within each run before interpreting timing differences.
The 18 Hz run is a separate workload. No terminal timings were measured.

### Crop compression and CDP clips

Use the full scene corpus and Chrome shell above. [Raw results](../docs/v8/data/codecs/).
The codec tests use each original crop's filtered scanlines. Codec order
rotates for nine measured batches after two warmups. Report the median
microseconds per crop and total compressed body bytes relative to level 1.
Each body is verified by inflating it. The adaptive trial samples at most
127 positions in crops of at least 64 KiB. If 32 sampled byte pairs match
their neighbors three bytes earlier it keeps the default encoder.
This rule never determines image equality.

```sh
mkdir "$bench/holdout" "$bench/cliptest"
CROPS=1 node scripts/v8/scenes.mjs "$bench/holdout" "$bench/flower.webm"
node scripts/v8/crop-codecs.mjs "$bench/frames" > "$bench/codecs24.jsonl"
AUTO=1 node scripts/v8/crop-codecs.mjs "$bench/frames" > "$bench/auto24.jsonl"
setlist=mini,topvideo,bottomvideo,ticker,spectrum,reader,texture
SCENES=$setlist node scripts/v8/crop-codecs.mjs "$bench/holdout" > "$bench/crop-new.jsonl"
AUTO=1 SCENES=$setlist node scripts/v8/crop-codecs.mjs "$bench/holdout" > "$bench/auto-new.jsonl"
r="$bench/restart"
python3 scripts/v8/restart.py "$r"
for v in rle huffman combined; do
  node scripts/v8/check-scenes.mjs "$bench/holdout" "$r/$v"
done
setlist=mini,topvideo,bottomvideo,ticker,spectrum,texture
CHECK_RGB=1 SCENES=$setlist node scripts/v8/roundtrip.mjs "$bench/holdout" "$r/base" "$r/rle" "$r/huffman" "$r/combined" > "$bench/codec-worker.jsonl"
CHECK_RGB=1 SCENES=ads,ad,animation,hud node scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/rle" "$r/huffman" "$r/combined" > "$bench/codec-control.jsonl"
HZ=18 ACK_MS=22 SCENES=$setlist python3 scripts/v8/live.py "$bench/holdout" 3 --replay --codec > "$bench/codec-paced.jsonl"
CLIPS=1 node scripts/v8/scenes.mjs "$bench/cliptest" "$bench/flower.webm" > "$bench/clips.jsonl"
CLIPS=1 PARALLEL_CLIPS=1 node scripts/v8/scenes.mjs "$bench/cliptest" "$bench/flower.webm" > "$bench/parallel-clips.jsonl"
```

Repeat the original nine-codec sweep under Node 26 for codecs26. Some
initial crop-new measurements overlapped another capture experiment.
Use the separate adaptive, Worker and paced trials to check the direction.
Worker order is baseline, adaptive RLE, adaptive Huffman-only, and adaptive
Huffman-only plus lazy restart. Decode crops after timing to compare RGB
and placement. Check the number of patches, outputs and bytes for each
paced run. A cheaper patch can change backoff and increase total work.

The clip test holds a canvas still between updates. Alternate screenshot
order, starting a new capture for each plan. Compare RGB reconstructed
over the original frame with the full screenshot. Parallel submits both
requests together. Elapsed capture time includes CDP delivery. It excludes
verification and the cost of discovering rectangles. A live moving page
may change between calls. The single crop for ticker deliberately ignores
the second update as a negative control.

### Detecting transitions and measuring receiver work

The [motion experiments](../docs/v8/data/motion/) compare three file
policies. Base uses the normal backoff. Quiet and bitmatch defer a new
comparison for up to 1.5 s after a failed crop on a large frame. Quiet
allows an early comparison after two size deltas under 0.025%. Bitmatch
also requires an exact 16-byte span around 35%, 50% or 20% of the Base64
input after decoding a small neighborhood and checking eight bit offsets.
A miss sends the full image. No visual update is discarded on this evidence.
The standalone search timer tests two positions. The policy can try three.
A new scene pans a photo for 12 frames then animates a small marker near
the top (score) or bottom (settle).

```sh
mkdir "$bench/transitions" "$bench/motion"
TRANSITIONS=1 node scripts/v8/scenes.mjs "$bench/transitions" "$bench/flower.webm"
node scripts/v8/probe-study.mjs "$bench/frames" "$bench/holdout" > "$bench/motion.jsonl"
node scripts/v8/probe-study.mjs "$bench/transitions" > "$bench/transitions.jsonl"
for scene in film embedded pan gallery pause feed hud; do
  ln -s "$bench/frames/$scene" "$bench/motion/$scene"
done
for scene in score settle; do
  ln -s "$bench/transitions/$scene" "$bench/motion/$scene"
done
HZ=18 ACK_MS=28 python3 scripts/v8/live.py "$bench/motion" 3 --replay --motion > "$bench/motion-fixed.jsonl"
```

The [receiver experiments](../docs/v8/data/kitty/) use kitty 0.45.0 on
macOS. The following commands depend on its bundled Python modules.
Use a private temporary directory and synthetic fixtures. Only the local
lab generates and reads the manifests. For each forced plan we preload
the files and time the PNG decoder in eight rotating batches after two
warmups. Verify the composited RGBA frame for every crop plan first.

```sh
export KITTY_BIN=/Applications/kitty.app/Contents/MacOS/kitty
export PNG_PLANS="$bench/plans"
r="$bench/restart"
SCENES=ad,ads,animation,hud,pause,film node scripts/v8/export-crops.mjs "$bench/frames" "$r" "$PNG_PLANS"
SCENES=mini,topvideo,bottomvideo,ticker,spectrum,texture,reader node scripts/v8/export-crops.mjs "$bench/holdout" "$r" "$PNG_PLANS"
SCENES=settle,score node scripts/v8/export-crops.mjs "$bench/transitions" "$r" "$PNG_PLANS"
"$KITTY_BIN" +runpy 'import runpy; runpy.run_path("scripts/v8/kitty-decode.py")' > "$bench/kitty-decode.jsonl"
HZ=18 SCENES=film,pause,score,settle,pan python3 scripts/v8/live.py "$bench/motion" 3 --replay --motion --decode > "$bench/receiver-motion.jsonl"
HZ=18 SCENES=mini,topvideo,bottomvideo,ticker python3 scripts/v8/live.py "$bench/holdout" 4 --replay --receiver > "$bench/receiver-clips.jsonl"
```

Paced tests use a new kitty subprocess and acknowledge each update after
reading and decoding its files. With `--parser`, feed casty's original VT
commands to a headless kitty test screen instead. With `--pixels`, read
back each transmitted image from the graphics manager, convert RGB to
opaque RGBA, track placements and deletions and compare every reconstructed
frame with the input. This extra validation is excluded from timed runs.
A test screen does not measure GPU upload, compositing, display or input lag.

```sh
HZ=10 SCENES=ad python3 scripts/v8/live.py "$bench/frames" 1 --replay --raw --decode --parser --pixels > "$bench/parser-check.jsonl"
HZ=10 SCENES=mini,texture,ticker python3 scripts/v8/live.py "$bench/holdout" 1 --replay --raw --decode --parser --pixels > "$bench/parser-checked.jsonl"
HZ=18 SCENES=mini,texture,ticker,reader python3 scripts/v8/live.py "$bench/holdout" 4 --replay --raw --decode --parser > "$bench/parser-raw.jsonl"
HZ=18 SCENES=ad,ads,hud python3 scripts/v8/live.py "$bench/frames" 4 --replay --raw --decode --parser > "$bench/parser-control.jsonl"
python3 scripts/v8/report.py "$bench/parser-raw.jsonl"
```

Raw variants retain PNG for the full base. Tiny permits 32 KiB of RGB per
update. Stored uses level 0 PNG and rgb uses Kitty format 24, each capped
at 256 KiB of raw color and 75% of the existing crop budget. File mode only.
The control run overlapped another benchmark. Treat its CPU times as exploratory.
Use payload size for the KiB column with raw data. The estimate can include
up to two bytes of Base64 padding per image. CPU totals add Node process CPU
and receiver CPU inside the file/decoder or parser call, excluding the control
pipe at the receiver. p50 and p95 run from submission to receipt of the
decoder or parser reply. The report takes medians of per-run values. A
single frame can change p95 in short samples. Compare within a run group
because simulation and receiver modes use different timing instrumentation.

### RGB representation, startup and whole-frame controls

Reuse the preceding fixture directories and KITTY_BIN. [Raw data](../docs/v8/data/kitty/).
The choose variant checks 128 positions in candidate scanlines, avoiding
raw transfer for small crops and repeated horizontal patterns. Direct
reconstructs the selected RGB crops without packing intermediate PNG rows.
These runs compare baseline, raw, choose and direct. The checks read back
kitty's stored pixels before the next frame.

```sh
setlist=mini,ticker,texture,spectrum
HZ=10 SCENES=$setlist python3 scripts/v8/live.py "$bench/holdout" 1 --replay --choose --decode --parser --pixels > "$bench/choose-check.jsonl"
HZ=24 SCENES=$setlist python3 scripts/v8/live.py "$bench/holdout" 4 --replay --choose --decode --parser > "$bench/choose.jsonl"
setlist=film,pan,pause,score,settle,hud
HZ=18 SCENES=$setlist python3 scripts/v8/live.py "$bench/motion" 3 --replay --cold --decode --parser > "$bench/cold-clean.jsonl"
HZ=18 REPEATS=4 SCENES=film,score python3 scripts/v8/live.py "$bench/motion" 3 --replay --cold --decode --parser > "$bench/parser-long.jsonl"
HZ=18 SCENES=film,pan,score,hud,pause python3 scripts/v8/live.py "$bench/motion" 3 --replay --first-use --independent --decode --parser > "$bench/independent-fixed.jsonl"
```

Delayed and cold wait up to 750 and 1500 ms respectively to create a Worker
on a large local stream (at least 768 KiB Base64). A small size delta plus
a matching bit span or four consecutive small deltas can trigger it early.
A cache reset can keep a live Worker. The long test repeats 24 inputs four
times, resetting the frame cache between film and score. In the independent
test each scene starts without a Worker. Warm creates the Worker immediately
but delays sending a seed. It can send the prior base with the first comparison.

The isolated full-frame control uses alternate image IDs, local files and
one reply at a time. It bypasses scheduling and crop selection. The PNG
case sends the original image. Bytes and words inflate in a Worker, then
restore Up-filtered RGB by adding either one or four bytes at a time,
keeping carries out of neighboring channels. Output is 24-bit opaque RGB.
These experiments assume 1280 × 720 Chrome PNGs with None or Up filters
and a little-endian host. Each of six timed batches follows two warmups,
rotating the order of three modes. Times are per frame, averaged over
eight images in a batch. Repeat with Node 26.15.1 and optionally WHOLE_SHM=1
on macOS with the existing optional Koffi package. Only the shared memory
transport needs the native binding. The codec uses JS and Node built-ins.

```sh
setlist=film,pan,ad,animation
SCENES=$setlist KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/frames" > "$bench/whole-checked.jsonl"
SCENES=$setlist node scripts/v8/whole.mjs "$bench/frames" > "$bench/whole24.jsonl"
SCENES=$setlist WHOLE_SHM=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/frames" > "$bench/shm-checked.jsonl"
SCENES=$setlist WHOLE_SHM=1 node scripts/v8/whole.mjs "$bench/frames" > "$bench/shm24.jsonl"
node scripts/v8/profile-whole.mjs "$bench/frames" "$bench/whole-profiles" > "$bench/whole-loop.jsonl"
node --trace-opt --trace-deopt --trace-file-names scripts/v8/profile-whole.mjs "$bench/frames" > "$bench/whole-jit.log"
```

### Full-frame queue, transport and live input

Run the reconstruction microbenchmark with both Node versions. It checks
against bytewise reconstruction before warming up for four batches and
timing 12 rotating batches of eight images. The paths in order are the
original word loop, indirect row function, indirect row function with
a seven-bit mask and the inline loop with that mask.

```sh
node scripts/v8/expand-study.mjs "$bench/frames" > "$bench/expand24.jsonl"
node --trace-opt --trace-deopt --trace-file-names scripts/v8/expand-study.mjs "$bench/frames" > "$bench/expand-jit.log"
mkdir -p "$bench/full"
for s in film pan ad ads hud; do ln -s "$bench/frames/$s" "$bench/full/$s"; done
for s in mini ticker; do ln -s "$bench/holdout/$s" "$bench/full/$s"; done
ln -s "$bench/transitions/score" "$bench/full/score"
for transport in file shm; do
  extra=""
  list=film,pan,ad,ads,hud,score,mini,ticker
  if test "$transport" = shm; then
    extra=--shm
    list=film,pan,ad,score,mini,ticker
  fi
  opts="--full-rgb --decode --parser $extra"
  HZ=9 SCENES=film,score,mini python3 scripts/v8/live.py "$bench/full" 1 --replay $opts --pixels > "$bench/$transport-check.jsonl"
  HZ=24 SCENES=$list python3 scripts/v8/live.py "$bench/full" 3 --replay $opts > "$bench/$transport-paced.jsonl"
  HZ=50 SCENES=film,pan,score,mini python3 scripts/v8/live.py "$bench/full" 3 --replay $opts > "$bench/${transport}50.jsonl"
  python3 scripts/v8/live.py "$bench/flower.webm" 3 --stream $opts > "$bench/stream-$transport.jsonl"
done
```

Published file-check, file-paced and file50 results use the names full-check,
full24 and full50. Use an absolute bench path. The shm test simulates an
OK for the initial transport probe only. The sender subsequently writes
POSIX shared memory and kitty consumes the commands. Skip this case without
the optional macOS binding. Pixel checks read back the images and composite
the visible placements separately from the timing runs. Allow up to 900 ms
for the final replay reply. Reject runs missing the last frame or a reply.

Fullrgb and mixedrgb bypass fast output and cooldown for local PNGs with
256 KiB to under 2 MiB of Base64. An eligible comparison miss with a
transferred input and width divisible by four can send RGB even outside
that range. Fullrgb leaves crop encoding alone. Mixedrgb uses the direct
RGB crop variant. The larger payload affects both latency and backoff.

Stream starts a fresh headless shell per variant and plays the local clip
at 1280 × 720 then 480 × 270, with a 600 ms settling period per size.
Each 2.7 s measurement injects 12 CDP pointer moves 200 ms apart.
A 12 × 12 marker encodes the pointer position in its red channel. After
the timed window read the first pixel of each submitted source PNG and
match it to the timestamp of the parser reply. Input latency ends at
the first reply covering that move or a later one. This includes browser
capture and scheduling but excludes physical input, GPU and display.
The per-frame reply metric starts at the casty callback. Count callbacks
and outputs separately. CPU excludes Chrome. Background activity, clip
phase and pointer timing can vary across runs. Use replay for identical inputs.

### RGB scheduling and video area

Keep the kitty executable and shell selection above. Run these tests
serially. As before, --pixels is a separate correctness pass. Report
per-run medians across rotating variant order. The first film starts
with a new Worker. The other scenes can inherit a running Worker.

```sh
for hz in 10 60 90; do
  extra=""
  rounds=4
  if test "$hz" = 10; then extra=--pixels; rounds=1; fi
  SCENES=film,pan,score,mini HZ=$hz python3 scripts/v8/live.py "$bench/full" "$rounds" --replay --pool --decode --parser --shm $extra > "$bench/pool$hz.jsonl"
done
for hz in 60 90 120; do
  SCENES=film,score,mini HZ=$hz REPEATS=2 python3 scripts/v8/live.py "$bench/full" 4 --replay --budget --decode --parser --shm > "$bench/budget$hz.jsonl"
done
SCENES=mini,medium python3 scripts/v8/live.py "$bench/flower.webm" 1 --stream --area --decode --parser --shm --pixels > "$bench/area-verified.jsonl"
SCENES=film,mini,medium python3 scripts/v8/live.py "$bench/flower.webm" 4 --stream --area --decode --parser --shm --stagger > "$bench/area-stagger.jsonl"
PANELS=1 node scripts/v8/scenes.mjs "$bench/panels" "$bench/flower.webm"
HZ=12 python3 scripts/v8/live.py "$bench/panels" 1 --replay --panels --decode --parser --shm --pixels > "$bench/panels-check.jsonl"
HZ=30 python3 scripts/v8/live.py "$bench/panels" 4 --replay --panels --decode --parser --shm > "$bench/panels.jsonl"
```

Packed inlines the seven-bit addition. Recycled adds one reusable output
buffer for consecutive full RGB frames. Patient adds a minimum of 22 ms
before a newer frame can cancel a comparison. The budget trial counts
these cancellations over 48 frames. Rolling starts at 22 ms, then uses
half the previous allowance plus the latest elapsed comparison time,
bounded to 6–40 ms. Wait uses an 80 ms minimum. All keep the existing
deadline if it is longer and allow immediate cancellation on movement.
No timer delays a completed frame.

Stagger schedules move i at 197i + (23i mod 37) ms, starting at i = 1.
Capture measures from dispatch to the callback for the source image
that carried the first acknowledged change. The medium clip is 640 × 342.
Wide and wider allow 512 and 768 KiB of raw crop data respectively and
charge a quarter of RGB bytes to the compressed crop budget. This changes
both the byte cap and relative cost from mixedrgb. The two wider settings
differ only in their cap.

Panels holds source frames constant across variants. It includes a 640 × 360
video at a cell boundary, a one-pixel diagonal offset and a distant blinking
pixel. Half and threequarters allow up to 50% and 75% of the screen
respectively with a dense crop, a sufficient byte budget and caps of
1,350 and 2,025 KiB. Other changes still use the original area test.
Use report.py with the resulting JSONL files. The display grid has
10 × 18 px cells, so a diagonal offset adds both a row and a column.

### Auditing the classifier and the timing harness

```sh
node scripts/v8/panel-probe.mjs "$bench/panels" > "$bench/panel-probe.jsonl"
setlist=panelOffset,panelLarge,panelWide,panelExact,panelBadge
SCENES=$setlist HZ=12 python3 scripts/v8/live.py "$bench/panels" 1 --replay --relative --decode --parser --shm --pixels > "$bench/relative-check.jsonl"
SCENES=$setlist HZ=30 python3 scripts/v8/live.py "$bench/panels" 4 --replay --relative --decode --parser --shm > "$bench/relative.jsonl"
SCENES=mini,medium python3 scripts/v8/live.py "$bench/flower.webm" 2 --stream --area --decode --parser --shm --pixels --stagger --lean > "$bench/area-repeat.jsonl"
opts="--stream --full-rgb --tracking --decode --parser --shm --stagger"
SCENES=film PROFILE_DIR="$bench/tracking-profiles" python3 scripts/v8/live.py "$bench/flower.webm" 2 $opts --profile > "$bench/tracking-profile.jsonl"
python3 scripts/v8/tracking.py "$bench/tracking-profiles" > "$bench/tracking-samples.jsonl"
SCENES=film python3 scripts/v8/live.py "$bench/flower.webm" 8 $opts > "$bench/tracking.jsonl"
setlist=animation,platform,article,ad,film
SCENES=$setlist ZIP_RGB=1 WHOLE_SHM=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/frames" > "$bench/zip-check.jsonl"
SCENES=$setlist ZIP_RGB=1 WHOLE_SHM=1 node scripts/v8/whole.mjs "$bench/frames" > "$bench/zip.jsonl"
```

Panel-probe repeats the two-channel horizontal test on known cell bounds,
counting matches among 128 samples of the filtered rows. Ratios are RGB
area in bytes divided by 90% of the PNG size. Relaxed raises the cutoff
from 32 to 64. Relative removes the density requirement above the original
area limit on the tested 720p inputs where a miss sends RGB anyway.
Lanesrgb adds four bytes at once with a byte tail and a scalar first row.

Tracking compares the original Map plus sliced prefixes with an eight-entry
list plus copied prefixes. Run order alternates baseline and fullrgb.
The lean harness runs in the middle two of each four rounds. Heap delta
is the change in used JS heap over the measurement interval, including
collection effects. Main-isolate profiles cover startup through shutdown.
The sampling pass runs separately from timings. Keep unredacted profiles
local. The summary counts stacks below the stream callback, self samples
and GC, with absent keys meaning zero. ZIP_RGB compares original PNG,
raw words, zlib level 1 and level 1 with Z_RLE. The latter two send
RGB with o=z. Each timed variant gets eight batches after two warmups.

### Resolution and selection before inflation

```sh
setlist=film,mini,ad,animation
RETINA=1 node scripts/v8/scenes.mjs "$bench/retina" "$bench/flower.webm"
RETINA=1 SCENES=$setlist WHOLE_SHM=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/retina" > "$bench/retina-check.jsonl"
RETINA=1 SCENES=$setlist WHOLE_SHM=1 node scripts/v8/whole.mjs "$bench/retina" > "$bench/retina-raw.jsonl"
HZ=4 SCENES=$setlist python3 scripts/v8/live.py "$bench/retina" 1 --replay --retina --decode --parser --shm --pixels > "$bench/retina-verified.jsonl"
HZ=15 SCENES=$setlist python3 scripts/v8/live.py "$bench/retina" 4 --replay --retina --decode --parser --shm > "$bench/retina-paced.jsonl"
DENSITY=1 node scripts/v8/scenes.mjs "$bench/density" "$bench/flower.webm"
setlist=$(ls -1 "$bench/density" | grep '^density' | paste -sd, -)
DENSITY=1 SCENES=$setlist WHOLE_SHM=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/density" > "$bench/density-checked.jsonl"
DENSITY=1 SCENES=$setlist WHOLE_SHM=1 node scripts/v8/whole.mjs "$bench/density" > "$bench/size-gates.jsonl"
SCENES=panelOffset,panelWide,panelLarge PROFILE_DIR="$bench/panel-v24" python3 scripts/v8/live.py "$bench/panels" 1 --relative --panel-profiles > "$bench/panel-v24.jsonl"
for resolution in frames retina; do
  (
    if test "$resolution" = frames; then export SCENES=animation,sprite,platform,ad
    else export RETINA=1 SCENES=animation,ad
    fi
    HZ=6 python3 scripts/v8/live.py "$bench/$resolution" 1 --replay --sparse --decode --parser --shm --pixels > "$bench/sparse-$resolution-check.jsonl"
    HZ=24 python3 scripts/v8/live.py "$bench/$resolution" 4 --replay --sparse --decode --parser --shm > "$bench/sparse-$resolution.jsonl"
  )
done
```

Retina sets a device scale of two and a matching canvas backing store,
keeping 1280 × 720 CSS pixels and using 20 × 36 device pixels per cell.
Large lets the Worker return full RGB for string inputs over the original
2 MiB decoded input cap, bypasses cooldown up to 12 MiB Base64, permits
1 MiB of RGB crops and charges one third of raw crop bytes to the budget.
Handoff also raises the decoded input cap to 9 MiB. Thin requires at
least 256 KiB of Base64 for a full RGB miss. Screen requires an estimated
0.1 compressed bytes per device pixel. Animation repeats every frame
twice, giving 12 distinct changes per 24 inputs.

Density renders eight frames per scene with a moving marker. Gate64 and
gate160 select level 1 RGB below 64 and 160 KiB of estimated PNG bytes
respectively and send the original above. The measured loop includes the
length test. The two other modes always send PNG or compressed RGB.
Repeat panel profiles with Node 26 and a fresh output directory. The
summary gives relative first and lanesrgb second, with three forced
passes over the 23 candidates per scene after a warmup.

Run `python3 scripts/v8/explorer.py` to refresh the offline table after
updating the stored measurements. Run `node scripts/v8/check-explorer.mjs`
to exercise both languages and widths 360 and 1024. An optional output
path saves the initial desktop view. Open docs/v8/explorer.html locally.
Its measurements are embedded, and its links use the repository layout.

### Inline bytes and prefix selection

```sh
setlist=densityHorizontal,densityVertical,densityTiles,densityText3,densityText24,densityPhoto128,densityPhoto512
SCENES=$setlist WIRE_RGB=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/density" > "$bench/wire-check.jsonl"
SCENES=$setlist WIRE_RGB=1 node scripts/v8/whole.mjs "$bench/density" > "$bench/wire.jsonl"
UNSEEN=1 node scripts/v8/scenes.mjs "$bench/unseen" "$bench/flower.webm"
for dir in density unseen; do
  setlist=$(ls -1 "$bench/$dir" | grep '^density' | paste -sd, -)
  node scripts/v8/prefix-study.mjs "$bench/$dir" > "$bench/$dir-prefix.jsonl"
  SCENES=$setlist WHOLE_SHM=1 ZIP_PROBE=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/$dir" > "$bench/$dir-probe-checked.jsonl"
  SCENES=$setlist WHOLE_SHM=1 ZIP_PROBE=1 node scripts/v8/whole.mjs "$bench/$dir" > "$bench/$dir-probe.jsonl"
  python3 scripts/v8/report.py "$bench/$dir-probe.jsonl" --sum
done
for resolution in frames retina; do
  (
    if test "$resolution" = frames; then export SCENES=animation,platform,sprite,ad,film
    else export RETINA=1 SCENES=animation,ad
    fi
    HZ=7 python3 scripts/v8/live.py "$bench/$resolution" 1 --replay --compress --decode --parser --shm --pixels > "$bench/compress-$resolution-check.jsonl"
    HZ=24 python3 scripts/v8/live.py "$bench/$resolution" 4 --replay --compress --decode --parser --shm > "$bench/compress-$resolution.jsonl"
  )
done
```

WIRE_RGB passes 4,096-character inline chunks to the same parser screen
through the test process pipe. Bytes include Base64 and Kitty commands.
Timing includes the JSON pipe envelope. There is no real PTY, tmux, SSH,
network or production pacing in this control.

The lab probe expects the first IDAT payload at byte 41. It uses Z_SYNC_FLUSH
on up to 2 KiB of the compressed stream and limits output to 1 MiB. Ignore
the first row and inspect up to 1,024 nonzero triples on filtered rows.
Record exact channel equality, near equality (sum of absolute adjacent
channel deltas modulo 256 at most three) and horizontal repetition.
Fewer than 256 samples, an unexpected header, decoding failure or an input
of at least 320 KiB selects PNG. Under 64 KiB select compressed RGB for
less than 50% or at least 99% repetition. Otherwise require at least 20%
near equality and under 20% repetition. The final compressed RGB path
inflates from scratch. The test pays for the partial inflate even on a miss.
The thresholds came from the first 13 scenes. The second set changes
position, color, text, photo content and order. The sum weights each scene
equally, adding median batch times per frame and mean bytes per frame.

Compact and strict test a different approach in the queue. After a failed
crop with original PNG size below 160 KiB, compress the reconstructed RGB
at level 1. Accept at most 1.5 times the original size for compact and
one times for strict. Both allow comparisons through cooldown from 8 KiB
Base64 and keep the thin fallback for larger PNGs.

### Input-thread sampling and comparison cooldown

```sh
node scripts/v8/base64-study.mjs "$bench" > "$bench/base64-v24.jsonl"
for hz in 15 30; do
  HZ=$hz RETINA=1 SCENES=film python3 scripts/v8/live.py "$bench/retina" 4 --replay --pulse --decode --parser --shm > "$bench/pulse$hz.jsonl"
done
SCENES=animation,platform,sprite HZ=9 python3 scripts/v8/live.py "$bench/frames" 1 --replay --ablation --decode --parser --shm --pixels > "$bench/ablation-check.jsonl"
SCENES=animation,platform,sprite HZ=24 python3 scripts/v8/live.py "$bench/frames" 4 --replay --ablation --decode --parser --shm > "$bench/ablation.jsonl"
SCENES=animation,platform HZ=30 REPEATS=4 python3 scripts/v8/live.py "$bench/frames" 4 --replay --ablation --decode --parser --shm > "$bench/ablation-long.jsonl"
```

With Node 26.15.1 on PATH, also run the following.

```sh
node scripts/v8/base64-study.mjs "$bench" > "$bench/base64-v26.jsonl"
SCENES=film RETINA=1 HZ=4 python3 scripts/v8/live.py "$bench/retina" 1 --replay --typed --decode --parser --shm --pixels > "$bench/typed-check.jsonl"
for hz in 15 30; do
  HZ=$hz RETINA=1 SCENES=film python3 scripts/v8/live.py "$bench/retina" 3 --replay --typed --decode --parser --shm > "$bench/typed$hz.jsonl"
done
```

The Base64 study builds Latin-1 strings from the data field of a Buffer,
checks decoded bytes, warms up four times and rotates modes for 12 batches.
The input-thread runs measure synchronous sendFrame duration and the actual
gap between callbacks on a 2 ms interval through the final drain. Compare
timer gaps with the same runtime and workload. A sendFrame call can queue
work and return immediately. The timer also sees work outside sendFrame.
Node 26's typed variant uses setFromBase64 on the reusable Buffer.
No variant changes runtime dependencies.

Eager changes comparison scheduling alone for local images smaller than
256 KiB Base64. Grace does this only after a successful small-frame
comparison and allows two misses. A 250 ms gap clears it. Compact tests
the broader policy with RGB recompression. Repeating the frames four
times deliberately revisits earlier positions. Count distinct outputs
because animation duplicates every other input.

### Previous compression results

Create six sequences that switch scenes halfway through an eight-frame
batch. Use the same numbered frame from each source. Run with Node 24.

```sh
mkdir -p "$bench/changes"
for entry in textToPhoto:Text24:Photo512 photoToText:Photo512:Text24 turn:Horizontal:Vertical invert:Vertical:Horizontal recolor:GlyphTop:GlyphColor gray:Mono:GlyphBottom; do
  name=${entry%%:*}
  pair=${entry#*:}
  mkdir -p "$bench/changes/$name"
  for i in 0 1 2 3 4 5 6 7; do
    part=${pair%%:*}
    if test "$i" -ge 4; then part=${pair#*:}; fi
    src="$bench/density/density$part"
    if ! test -d "$src"; then src="$bench/unseen/density$part"; fi
    ln -s "$src/$i.png" "$bench/changes/$name/$i.png"
  done
done
for dir in changes unseen density; do
  setlist=$(ls -1 "$bench/$dir" | grep -v '^profile$' | paste -sd, -)
  SCENES=$setlist FEEDBACK=1 WHOLE_SHM=1 KITTY_PIXELS=1 node scripts/v8/whole.mjs "$bench/$dir" > "$bench/$dir-feedback-check.jsonl"
  SCENES=$setlist FEEDBACK=1 WHOLE_SHM=1 node scripts/v8/whole.mjs "$bench/$dir" > "$bench/$dir-feedback.jsonl"
done
```

The feedback trials start fresh per batch. Try level 1 RGB only below
320 KiB. When the result exceeds the estimated original size, send PNG
and skip the next three attempts (seven for conservative). A size change
over 10% compared with that miss permits another attempt. Charge the
failed conversion and the fallback Base64 decode to the sender.

### Reusing prefix work, moving the viewport and combining variants

```sh
for hz in 24 30 45; do
  RETINA=1 HZ=$hz SCENES=film python3 scripts/v8/live.py "$bench/retina" 4 --replay --deadline --decode --parser --shm > "$bench/deadline$hz.jsonl"
done
r="$bench/reuse-build"
python3 scripts/v8/restart.py "$r"
node scripts/v8/check-reuse.mjs "$bench/tiles" "$r/skip" > "$bench/reuse-check.jsonl"
for dir in frames tiles holdout; do node scripts/v8/check-scenes.mjs "$bench/$dir" "$r/skip"; done
BATCH_FRAMES=24 SCENES=tile40,tile250,tile340,tile580 node scripts/v8/roundtrip.mjs "$bench/tiles" "$r/base" "$r/lazy" "$r/reuse" "$r/skip" > "$bench/reuse-tiles24.jsonl"
BATCH_FRAMES=24 SCENES=ad,ads,gallery,film node scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/lazy" "$r/reuse" "$r/skip" > "$bench/reuse-scenes24.jsonl"
HZ=24 SCENES=ad,ads,gallery,film python3 scripts/v8/live.py "$bench/frames" 4 --replay --partial-reuse --decode --parser --shm > "$bench/reuse-paced.jsonl"
```

Repeat both roundtrip runs on Node 26.15.1. Reuse keeps a buffer with
the verified prefix and replaces only the suffix. When the restart point
moves forward, restore the intervening bytes from the base first. Skip
also starts comparison at the preceding 16-row boundary. The suffix
still uses a fresh zlib allocation. Compare byte-for-byte with the
baseline Worker. check-reuse alternates prefix lengths and compares the
result with full inflation.

Deadline uses the same transfer path as handoff. The three variants
give the Worker at least 22, 50 and 80 ms respectively before canceling
a comparison on arrival of a newer image. The normal viewport movement
rule is unchanged.

```sh
SCENES=scrollArticle,scrollPhoto WHEEL_HZ=8 python3 scripts/v8/live.py "$bench/flower.webm" 1 --stream --scroll-rgb --decode --parser --lean --shm --pixels > "$bench/scroll-verified.jsonl"
SCENES=scrollArticle,scrollPhoto WHEEL_HZ=24 python3 scripts/v8/live.py "$bench/flower.webm" 4 --stream --scroll-rgb --decode --parser --lean --shm > "$bench/scroll-live.jsonl"
SCENES=scroll,pan,feed HZ=9 python3 scripts/v8/live.py "$bench/frames" 1 --scroll-rgb --replay --decode --parser --shm --pixels > "$bench/moved-verified.jsonl"
SCENES=scroll,pan,feed HZ=30 python3 scripts/v8/live.py "$bench/frames" 4 --scroll-rgb --replay --decode --parser --shm > "$bench/moved-replay.jsonl"
for dir in frames holdout; do
  HZ=12 python3 scripts/v8/live.py "$bench/$dir" 1 --replay --blend --decode --parser --shm --pixels > "$bench/blend-$dir-check.jsonl"
  HZ=24 python3 scripts/v8/live.py "$bench/$dir" 3 --replay --blend --decode --parser --shm > "$bench/blend-$dir.jsonl"
done
python3 scripts/v8/suite.py "$bench/blend-frames.jsonl" "$bench/blend-holdout.jsonl" > "$bench/blend.json"
```

The live wheel test paints a 3,600 px document, dispatches 24 wheel
events of 100 CSS pixels and checks the final scroll offset. A fixed
marker encodes scrollY on scroll events. The input metric includes the
wait for that marker to update. Replay flags movement after the first
frame for scroll and pan, and for the first 12 transitions in feed.
These are synthetic metadata flags applied equally to all variants.
ViewportOnly allows full RGB on movement and keeps the direct crop
experiment when stationary. Viewport permits full RGB in both cases.
Both bypass pixel comparison on moved frames.

Blend combines direct RGB crops, the large input path with a 256 KiB
Base64 minimum for full RGB, seven-bit addition, full RGB on movement
and the small-image grace rule. It waits at least 22 ms before canceling
comparisons, or 50 ms when the pending comparison exceeds 2 MiB Base64.
Indexed adds the skip variant. Suite sums CPU, bytes and counts per run
across disjoint scene sets, averages per-scene response percentiles with
equal weights and takes a median across complete rotations. Wins count
strict improvements over the baseline in the same rotation. A lower
frame count can reduce CPU and payload. Inspect outputs with those metrics.

### Separating marker paints, payload limits and small crop costs

Use the same local kitty parser setup and Chrome clip as above. Prepaint
a four-pixel stripe on the scrolling canvas. Each 100 px band encodes
its offset in the red channel. This removes the extra paint from the
fixed marker's scroll handler. Decode the first pixel after the run.
An input completes at the first parser reply covering that offset or
a later one. Count all 24 inputs even when one frame covers several
events. The 8 Hz readback run checks pixels separately.

```sh
for hz in 8 24 45; do
  rounds=4
  flag=
  case $hz in
    8) name=verified; flag=--pixels; rounds=1 ;;
    24) name=live ;;
    45) name=stress ;;
  esac
  SCENES=scrollArticle,scrollPhoto WHEEL_HZ=$hz python3 scripts/v8/live.py "$bench/flower.webm" "$rounds" --stream --scroll-rgb --stripe --decode --parser --lean --shm $flag > "$bench/stripe-$name.jsonl"
done
(
  export SCENES=scroll,pan,feed,film,embedded,ad,ads,article
  HZ=12 python3 scripts/v8/live.py "$bench/frames" 1 --ratio --replay --decode --parser --shm --pixels > "$bench/ratio-check.jsonl"
  HZ=30 python3 scripts/v8/live.py "$bench/frames" 4 --ratio --replay --decode --parser --shm > "$bench/ratio-paced.jsonl"
)
SCENES=scrollArticle,scrollPhoto WHEEL_HZ=24 python3 scripts/v8/live.py "$bench/flower.webm" 4 --ratio --stripe --stream --decode --parser --lean --shm > "$bench/ratio-live.jsonl"
(
  export SCENES=sprite,hud,article,ad
  HZ=12 python3 scripts/v8/live.py "$bench/frames" 1 --small-crop --replay --decode --parser --shm --pixels > "$bench/micro-check.jsonl"
  SCENES=sprite HZ=24 REPEATS=3 python3 scripts/v8/live.py "$bench/frames" 4 --small-crop --replay --decode --parser --shm > "$bench/micro-alone.jsonl"
  HZ=60 REPEATS=3 python3 scripts/v8/live.py "$bench/frames" 4 --small-crop --replay --decode --parser --shm > "$bench/micro-paced.jsonl"
)
```

Cap4 and cap6 read the dimensions from 32 Base64 characters before
scheduling full RGB. They allow at most four or six times the estimated
PNG bytes for that image. Normal stationary crop attempts remain eligible.
The limit does not cap cumulative traffic or the size of a crop.
Micro permits RGB below the density test for crops up to 16 KiB.
MicroZip tries PNG level 0 for small crops when their combined raw
size fits three quarters of the crop budget. Compare the isolated
sprite to a run with a warmed Worker and three other scenes.

### Index construction and profiles

```sh
r="$bench/index-build"
python3 scripts/v8/restart.py "$r"
node scripts/v8/check-reuse.mjs "$bench/tiles" "$r/fastIndex" > "$bench/index-check.jsonl"
for dir in frames holdout tiles; do node scripts/v8/check-scenes.mjs "$bench/$dir" "$r/fastIndex"; done
for variant in base lazy reuse skip; do
  SCENES=ad,ads,film PROFILE_WORKER="$r/$variant/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/frames" "$bench/prof-$variant" > "$bench/reuse-prof-$variant.jsonl"
done
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/index-study.mjs "$bench/frames" "$bench/tiles" "$bench/holdout" > "$bench/index-$v.jsonl"
BATCH_FRAMES=24 SCENES=ad,ads,gallery node scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/skip" "$r/fastIndex" > "$bench/index-worker$v.jsonl"
SCENES=ad,ads,film PROFILE_WORKER="$r/fastIndex/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/frames" "$bench/prof-index$v" > "$bench/index-prof$v.jsonl"
```

Repeat the last four commands on Node 26. Index-study compares every
block offset and output length against the original implementation before
timing full index builds. Both receive the same validated zlib bytes.
The Worker builds only a prefix, after a successful crop. Profile
samples count the deepest category selected in profile-scenes.mjs.
The inflate timer in replay also includes restart preparation inside
deferred(), but excludes prepare() after comparison.

### Reusing the previous image and checking the prefix sum

```sh
node scripts/v8/check-rows.mjs
(
  export SCENES=scroll,pan,feed,film,ad
  HZ=12 python3 scripts/v8/live.py "$bench/frames" 1 --borrow --replay --decode --parser --shm --pixels > "$bench/borrow-check.jsonl"
  HZ=30 python3 scripts/v8/live.py "$bench/frames" 6 --borrow --replay --decode --parser --shm > "$bench/borrow-paced.jsonl"
)
SCENES=film RETINA=1 HZ=24 python3 scripts/v8/live.py "$bench/retina" 6 --borrow --replay --decode --parser --shm > "$bench/borrow-retina.jsonl"
```

Borrow writes RGB into the previous base's disposable zlib allocation
on a full update. Keep the current filtered pixels as the next base.
The transferred view excludes the extra filter bytes. View uses a
DataView for both input and output and a scalar tail. Check-rows
covers odd widths and unaligned slices separately. The replay uses
aligned widths. Here hits counts reused buffers.

```sh
r="$bench/sum-build"
python3 scripts/v8/restart.py "$r"
for dir in frames holdout tiles; do node scripts/v8/check-scenes.mjs "$bench/$dir" "$r/both"; done
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/check-sums.mjs "$bench" > "$bench/sums-$v.jsonl"
BATCH_FRAMES=24 SCENES=ad,ads,gallery node scripts/v8/roundtrip.mjs "$bench/frames" "$r/skip" "$r/grouped" "$r/shorter" "$r/both" > "$bench/sums-worker$v.jsonl"
BATCH_FRAMES=24 SCENES=tile250,tile580 node scripts/v8/roundtrip.mjs "$bench/tiles" "$r/skip" "$r/grouped" "$r/shorter" "$r/both" > "$bench/sums-tiles$v.jsonl"
for name in skip both; do
  SUM_SAMPLES=1 SCENES=ad,ads PROFILE_WORKER="$r/$name/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/frames" "$bench/prof-$name$v" > "$bench/sums-prof-$name$v.jsonl"
done
node scripts/v8/header-study.mjs "$bench" > "$bench/header$v.jsonl"
(
  export SCENES=ad,ads,sprite,hud,film BATCH_FRAMES=24
  node --trace-opt --trace-deopt --trace-file-names scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/skip" "$r/both" "$r/stable" > "$bench/shape$v.log" 2>&1
  python3 scripts/v8/jit-summary.py < "$bench/shape$v.log" > "$bench/shape-jit$v.jsonl"
  node scripts/v8/roundtrip.mjs "$bench/frames" "$r/base" "$r/skip" "$r/both" "$r/stable" > "$bench/shape-worker$v.jsonl"
)
```

Repeat from the version assignment for each Node version. Grouped
accumulates Adler-32 four bytes at a time with a 2048-byte modulus
interval. Shorter derives the prefix sum from the complete validated
zlib trailer and the suffix when that reads fewer bytes. Both adds
the alternate block parser. Stable initializes optional fields on the
decoded image and block entries. Separate traced runs from timings.
ChecksumSelf counts leaf samples independently of stack categories.

Header-study compares allocation, a reusable Buffer, a cached short key
and direct Base64 character lookup. Input dimensions stay fixed or
switch every one or eight images. Each batch repeats 16 inputs 4096
times. This measures the hot decision in ns. The direct variant assumes
valid PNG Base64 with each dimension no larger than 16384.

### Transition and delay diagnostics

```sh
for name in cut settle; do
  flag=
  if [ "$name" = settle ]; then flag=--settle; fi
  HZ=12 python3 scripts/v8/live.py "$bench" 1 --cut $flag --replay --decode --parser --shm --pixels > "$bench/$name-check.jsonl"
  HZ=24 python3 scripts/v8/live.py "$bench" 4 --cut $flag --replay --decode --parser --shm > "$bench/$name-paced.jsonl"
done
(
  for dir in frames holdout; do
    if [ "$dir" = frames ]; then export SCENES=ad,ads,animation,film,sprite; else export SCENES=spectrum,bottomvideo,topvideo; fi
    HZ=24 REPEATS=2 python3 scripts/v8/live.py "$bench/$dir" 3 --replay --blend --timeline --decode --parser --shm > "$bench/timeline-$dir.jsonl"
  done
)
python3 scripts/v8/stages.py "$bench/timeline-frames.jsonl" "$bench/timeline-holdout.jsonl" > "$bench/stages.jsonl"
```

Cut plays eight film frames before switching to frames 8–23 of the
target scene. Settle uses the first eight nonzero scroll positions in
reverse and marks movement through arrival at the new scene. Both
splice captured PNGs synthetically. Retain copies IDAT after a full
update of at least 192 KiB Base64. Learn waits for a lower crop and
uses that candidate's compressed stream only through an exact match
of the filtered prefix against the visible base. Neither uses the new
checksum shortcut. Hits counts successful restarts.

Timeline adds per-input timestamps in microseconds relative to the scene
start. It records Worker events in shared memory and GC intervals on
both threads. Stages ignores unsent inputs and incomplete or ambiguous
sequences. It counts the largest elapsed interval on replies taking at
least 33,333 µs. Worker handoff includes Base64 conversion and the wait
to start work. Decode includes zlib and scanline checks. Compare includes
crop generation or full RGB conversion. Receiver includes parser CPU
and scheduling. GC intervals can overlap these stages and must not be
added to them. Keep these diagnostics separate from uninstrumented runs.

### Row alignment, accumulator bounds and receiver waits

```sh
SCENES=scroll,film HZ=12 python3 scripts/v8/live.py "$bench/frames" 1 --strips --replay --decode --parser --shm --pixels > "$bench/strips-check.jsonl"
SCENES=scroll,film HZ=30 python3 scripts/v8/live.py "$bench/frames" 6 --strips --replay --decode --parser --shm > "$bench/strips-paced.jsonl"
SCENES=film RETINA=1 HZ=24 python3 scripts/v8/live.py "$bench/retina" 6 --strips --replay --decode --parser --shm > "$bench/strips-retina.jsonl"
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/odd-study.mjs "$bench" > "$bench/odd$v.jsonl"
node scripts/v8/sum-loop.mjs "$bench/tiles" > "$bench/loop$v.jsonl"
node --trace-opt --trace-deopt --trace-file-names scripts/v8/sum-loop.mjs "$bench/tiles" > "$bench/loop$v.log" 2>&1
python3 scripts/v8/jit-summary.py < "$bench/loop$v.log" > "$bench/loop-jit$v.jsonl"
```

Repeat the versioned commands on both Node versions. Split handles
uniform None separately and picks typed output or DataView by alignment.
Strip restores four dependent rows with a single previous-row read.
Odd-study trims zero to three pixels from the right of already inflated
film frames. Compare with the corresponding RGB columns. The order is
view, split, strip and aligning stores within each row. Time only the
restore loop with a reusable destination. Sum-loop uses six separate
functions with fixed modulus intervals and compares all results to the
scalar implementation, including a worst-case all-255 input.

```sh
SCENES=ads,animation,film HZ=24 REPEATS=3 python3 scripts/v8/live.py "$bench/frames" 3 --replay --blend --timeline --parser-spans --decode --parser --shm > "$bench/timeline-parser.jsonl"
python3 scripts/v8/stages.py "$bench/timeline-parser.jsonl" > "$bench/stages-parser.jsonl"
python3 scripts/v8/explorer.py
python3 scripts/v8/check-data.py
node scripts/v8/check-explorer.mjs "$bench/trace.png"
```

Parser spans time the call to parse_bytes with a monotonic clock in
the receiver process. The remaining output-to-reply interval includes
both directions of IPC, scheduling and the harness. Regenerate the
offline page after copying complete, path-free runs into the data
directory. Check-data recomputes summaries from saved data without
launching Chrome. Check-explorer tests the linked slow frame, both
languages, the scene overview, frame slider and comparison controls
at 360 and 1024 CSS pixels.

### Restart admission and warmup controls

```sh
HZ=12 python3 scripts/v8/live.py "$bench" 1 --recover --settle --replay --decode --parser --shm --pixels > "$bench/recover-check.jsonl"
HZ=24 python3 scripts/v8/live.py "$bench" 4 --recover --settle --replay --decode --parser --shm > "$bench/recover-paced.jsonl"
HZ=60 python3 scripts/v8/live.py "$bench" 1 --recover --settle --replay --decode --parser --shm --pixels --lockstep > "$bench/recover-lockstep.jsonl"
HZ=60 python3 scripts/v8/live.py "$bench" 1 --cut --replay --decode --parser --shm --pixels --lockstep > "$bench/cut-lockstep.jsonl"
```

Recover replaces the continuous-film control with video near the middle.
Lower limits candidate-based indexing to crops starting in the lower
half. VideoCrop requires a single RGB crop below the first quarter.
It has no access to the scene name. Lockstep waits up to two seconds
for the parser to check each distinct input before sending the next one.
Use these runs solely for correctness. Timing and the backoff state
can differ from the paced results.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
BOUNDS=1 node scripts/v8/sum-loop.mjs "$bench/tiles" > "$bench/bounds$v.jsonl"
BOUNDS=1 REVERSE=1 node scripts/v8/sum-loop.mjs "$bench/tiles" > "$bench/bounds-reverse$v.jsonl"
BOUNDS=1 node --trace-opt --trace-deopt --trace-deopt-verbose --trace-file-names --print-bytecode --print-bytecode-filter=scalar4096 scripts/v8/sum-loop.mjs "$bench/tiles" > "$bench/bounds$v.log" 2>&1
python3 scripts/v8/jit-summary.py < "$bench/bounds$v.log" > "$bench/bounds-jit$v.jsonl"
BATCH_FRAMES=24 SCENES=ad,ads,sprite node --trace-deopt --trace-deopt-verbose --trace-file-names scripts/v8/roundtrip.mjs "$bench/frames" "$bench/sum-build/stable" > "$bench/verbose$v.log" 2>&1
SCENES=film RETINA=1 HZ=15 REPEATS=3 python3 scripts/v8/live.py "$bench/retina" 3 --replay --strips --timeline --parser-spans --decode --parser --shm > "$bench/striptime$v.jsonl"
```

Run the above on both versions before summarizing with
`python3 scripts/v8/warmup.py "$bench/striptime24.jsonl" "$bench/striptime26.jsonl" > "$bench/warmup.jsonl"`.
Each pass uses the same 24 inputs. Reply time includes all sent frames.
Stage medians use complete comparisons only. Summarize each pass
within one process first, then take medians over three rotations.
The bounds test changes only the interval and input order. Trace offsets
are specific to the generated function and V8 version. Do not publish
raw JIT logs containing local paths.

### Rechecking V8 feedback and the first reply

Use both Node 24 and 26, setting `v` to the major version in each shell.
Build the comparison workers once with
`python3 scripts/v8/restart.py "$bench/objects"`. The extra control in
`repeat.py` is a second Worker from the same stable code. Run all six
orders before comparing paired results.

```sh
r="$bench/objects"
BATCH_FRAMES=24 SCENES=ad,ads,sprite node --trace-opt --trace-deopt --trace-deopt-verbose --trace-file-names scripts/v8/roundtrip.mjs "$bench/frames" "$r/stable" "$r/objects" > "$bench/objects$v.log" 2>&1
python3 scripts/v8/jit-summary.py < "$bench/objects$v.log" > "$bench/objects-jit$v.jsonl"
BATCH_FRAMES=24 SCENES=ad,ads,sprite node scripts/v8/roundtrip.mjs "$bench/frames" "$r/stable" "$r/objects" > "$bench/objects-worker$v.jsonl"
python3 scripts/v8/repeat.py "$bench/frames" "$r" > "$bench/repeat$v.jsonl"
python3 scripts/v8/repeat.py "$bench/repeat$v.jsonl"
SCENES=film RETINA=1 HZ=24 REPEATS=3 python3 scripts/v8/live.py "$bench/retina" 3 --replay --strips --timeline --parser-spans --decode --parser --shm > "$bench/stripload$v.jsonl"
```

After both runs, use
`python3 scripts/v8/warmup.py "$bench/stripload24.jsonl" "$bench/stripload26.jsonl" > "$bench/warmload.jsonl"`.

On Node 24, capture the intermediate 1920 × 1080 resolution using
15 × 27 pixel cells. The first-reply experiments use the earliest
recorded reply relative to the scheduled start of each scene, even if
input zero was displaced. Each run starts a new Node and kitty process.
The multi-scene tests also stop the Worker between scenes while retaining
the visible terminal image and its overlays. File names are sorted by the
replay driver before filtering by SCENES. Keep REPEATS unset.

```sh
unset FHD RETINA REPEATS
FHD=1 node scripts/v8/scenes.mjs "$bench/fhd" "$bench/flower.webm"
first_replay() {
  python3 scripts/v8/live.py "$bench/$1" "$2" --replay --decode --parser --shm "${@:3}"
}
for dir in frames retina; do
  if [ "$dir" = retina ]; then export RETINA=1; fi
  HZ=10 SCENES=film first_replay "$dir" 1 --first-rgb --pixels > "$bench/first-$dir-check.jsonl"
  HZ=24 SCENES=film first_replay "$dir" 6 --first-rgb --timeline --parser-spans > "$bench/first-$dir.jsonl"
done
for hz in 30 45; do
  HZ=$hz SCENES=film first_replay retina 6 --first-rgb --timeline --parser-spans > "$bench/first-$hz.jsonl"
done
for dir in retina fhd frames; do
  unset FHD RETINA
  case "$dir" in
    retina) export RETINA=1 SCENES=ad,mini,animation; name=mix-retina ;;
    fhd) export FHD=1 SCENES=ad,mini,animation,film; name=fhd ;;
    frames) export SCENES=ad,animation,gallery,feed; name=low ;;
  esac
  if [ "$dir" = fhd ]; then
    HZ=10 first_replay "$dir" 1 --independent --first-rgb --pixels > "$bench/first-fhd-check.jsonl"
  fi
  HZ=24 first_replay "$dir" 6 --independent --first-rgb --timeline --parser-spans > "$bench/first-$name.jsonl"
  if [ "$dir" = frames ]; then export SCENES=ad,animation,film,feed
  else export SCENES=ad,animation,film,mini; fi
  HZ=8 first_replay "$dir" 1 --independent --first-area --pixels > "$bench/start-$dir-check.jsonl"
  HZ=24 first_replay "$dir" 6 --independent --first-area --timeline --parser-spans > "$bench/start-$dir.jsonl"
done
unset FHD RETINA SCENES
```

The original first-frame variants require no visible overlays and
256 KiB to under 12 MiB of Base64. `firstHold` extends the first comparison
floor to 110 ms. `firstClean` also allows replacing overlays.
`firstArea` checks 24 header bytes for at least 1.6 million pixels,
keeps the existing comparison eligibility and upper size bound, and uses
a 55 ms initial floor. It can also process a small PNG if the image is
large enough. Check the first event for a Worker post before attributing
time changes to a different first-frame encoding.

The original clock attached a late Worker reply to the newest matching
string, even if that string repeated a pending input. The current driver
keeps the prepared input ID. To audit old files only, run
`python3 scripts/v8/repair-trace.py OLD.jsonl "$bench/retina/animation"`
with the matching resolution. It checks the identical PNG pair before
moving the completion and saves the old clock. New runs need no correction.

### First-frame feedback and total PNG work

Use Node 24. Only use these counts for the fixtures with an exact
128 × 40 grid. Worker bytes include the filter byte on each row.
Receiver area is inferred from PNG placement in cells. Images retained
on screen, deletions and RGB transfers contribute zero PNG cells.
`volume.py` normalizes each side before adding, with no CPU weighting.
Keep capture and replay dimensions in sync and unset SCENES, RETINA,
FHD and REPEATS before starting.

```sh
for dir in retina fhd; do
  unset FHD RETINA
  if [ "$dir" = retina ]; then export RETINA=1; else export FHD=1; fi
  SCENES=animation HZ=8 first_replay "$dir" 1 --independent --first-seed --pixels > "$bench/seed-$dir-check.jsonl"
  SCENES=animation HZ=24 first_replay "$dir" 6 --independent --first-seed --timeline --parser-spans > "$bench/seed-$dir.jsonl"
  python3 scripts/v8/startup.py "$bench/seed-$dir.jsonl"
done
unset FHD RETINA
for dir in frames holdout; do
  HZ=24 first_replay "$dir" 1 --blend --count-images --timeline --parser-spans > "$bench/count-$dir.jsonl"
done
python3 scripts/v8/volume.py "$bench/count-frames.jsonl" "$bench/count-holdout.jsonl"
node scripts/v8/suffix-study.mjs "$bench/frames" "$bench/holdout" "$bench/tiles" "$bench/retina" > "$bench/suffix-study.jsonl"
SHIFTED=1 node scripts/v8/suffix-study.mjs "$bench/frames" "$bench/holdout" "$bench/tiles" "$bench/retina" > "$bench/suffix-shifted.jsonl"
```

The suffix study reports one array per distinct pair. Columns give
matching complete filtered rows in bytes, bytes after a shared block
coordinate with an unchanged 32 KiB dictionary, bytes also aligned to
the same bit offset, then bytes with a matching compressed suffix.
SHIFTED adds a fifth column for differently aligned compressed suffixes
without stored blocks. Fixed compares with input zero. Adjacent compares
with the preceding input. These bounds require fully decoded images.

### Worker copy, checksum interval and header costs

Build the Workers outside the tree with
`python3 scripts/v8/restart.py "$bench/placement"`. Run the following
on Node 24 and 26. The four columns in roundtrip files follow the order
of the arguments. Each candidate must return byte-identical patches.
`in-place.mjs` is appended to the generated restart module so it shares
the existing dictionary checksum, padding and fallback routines.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
r="$bench/placement"
node scripts/v8/header-study.mjs "$bench" > "$bench/header$v.jsonl"
node scripts/v8/check-in-place.mjs "$bench/frames" "$r" > "$bench/place-check$v.jsonl"
for dir in frames holdout; do
  if [ "$dir" = frames ]; then export SCENES=ad,ads,sprite; else export SCENES=bottomvideo,mini,topvideo; fi
  BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$bench/$dir" "$r/stable" "$r/inPlace" "$r/checkedRows" "$r/interval" > "$bench/place-$dir$v.jsonl"
  python3 scripts/v8/report.py "$bench/place-$dir$v.jsonl"
done
unset SCENES
for name in stable inPlace checkedRows interval; do
  SUM_SAMPLES=1 SCENES=ad,ads PROFILE_WORKER="$r/$name/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/frames" "$bench/place-prof-$name$v" > "$bench/place-prof-$name$v.jsonl"
done
BATCH_FRAMES=24 SCENES=ad,ads,sprite node --trace-opt --trace-deopt --trace-file-names scripts/v8/roundtrip.mjs "$bench/frames" "$r/stable" "$r/inPlace" "$r/checkedRows" "$r/interval" > "$bench/place$v.log" 2>&1
python3 scripts/v8/jit-summary.py < "$bench/place$v.log" > "$bench/place-jit$v.jsonl"
```

### Two ads updating at different rates

One colored marker moves continuously. A second photo changes once,
every six inputs, every two inputs or every input. All variants use
the same stored Chrome PNGs. A separate set changes one corner pixel,
moves the crop, removes it or adds a third crop. Lockstep verifies every
input after reconstructing the screen, including retained placements.
Use fresh capture directories. Source the first_replay function above.

```sh
CADENCE=1 node scripts/v8/scenes.mjs "$bench/cadence" "$bench/flower.webm"
GUARDS=1 node scripts/v8/scenes.mjs "$bench/guards" "$bench/flower.webm"
for group in cache-crops slots visible; do
  HZ=60 first_replay guards 1 "--$group" --pixels --lockstep > "$bench/guards-$group.jsonl"
done
HZ=12 first_replay cadence 1 --cache-crops --pixels > "$bench/cadence-check.jsonl"
HZ=30 first_replay cadence 6 --cache-crops --timeline --parser-spans > "$bench/cadence-paced.jsonl"
HZ=12 first_replay cadence 1 --slots --pixels > "$bench/slots-check.jsonl"
HZ=30 first_replay cadence 6 --slots --timeline --parser-spans --count-images > "$bench/slots-paced.jsonl"
HZ=10 first_replay cadence 1 --visible --pixels > "$bench/visible-check.jsonl"
for dir in cadence frames holdout; do
  HZ=24 first_replay "$dir" 4 --visible --timeline --parser-spans --count-images > "$bench/visible-$dir.jsonl"
done
python3 scripts/v8/crop_cache.py "$bench/crop-build"
```

For the [recommendations](../docs/v8/recommendations.md), repeat both
`--cache-crops` cadence commands on Node 26 with the same captures, saving
`cadence-check26.jsonl` and `cadence-paced26.jsonl` separately. Summarize
the saved results one Node version at a time. Compare `base` and `reuseCrop`
under `methods`, including per-scene paired wins and output counts.

```sh
for suffix in '' 26; do
  python3 scripts/v8/suite.py "docs/v8/data/kitty/cadence-paced$suffix.jsonl"
done
```

Repeat the forced Worker measurements on both Node versions.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
r="$bench/crop-build"
SCENES=cadenceStill,cadenceSlow,cadenceHalf,cadenceFull BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$bench/cadence" "$r/base" "$r/reuseCrop" "$r/probeCrop" > "$bench/crop-worker$v.jsonl"
for mode in base reuseCrop; do
  PROFILE_WORKER="$r/$mode/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/cadence" "$bench/crop-$mode$v" > "$bench/crop-prof-$mode$v.jsonl"
done
```

### Negative controls and restart precision

Use the Node 24 first_replay function above with SCENES, REPEATS, FHD
and RETINA unset. The duplicate control is built with exactly the same
instrumentation as indexed. Use the same process for the two passes in
each control and a separate process per method and rotation.

```sh
python3 scripts/v8/suite.py "$bench/visible-frames.jsonl" "$bench/visible-holdout.jsonl" > "$bench/visible.json"
for scene in film texture; do
  if [ "$scene" = film ]; then dir=frames; else dir=holdout; fi
  SCENES=$scene HZ=24 REPEATS=2 first_replay "$dir" 6 --slot-control --count-images --timeline --parser-spans > "$bench/control-$scene.jsonl"
done
for dir in retina fhd; do
  unset FHD RETINA
  if [ "$dir" = retina ]; then export RETINA=1; else export FHD=1; fi
  SCENES=ad,mini HZ=8 first_replay "$dir" 1 --initial-index --independent --pixels > "$bench/initial-$dir-check.jsonl"
  SCENES=ad,mini HZ=24 first_replay "$dir" 4 --initial-index --independent --count-images --timeline --parser-spans > "$bench/initial-$dir.jsonl"
  python3 scripts/v8/startup.py "$bench/initial-$dir.jsonl"
done
unset FHD RETINA
node scripts/v8/index-window.mjs "$bench/frames" "$bench/holdout" "$bench/tiles" "$bench/retina" "$bench/fhd" > "$bench/index-window.jsonl"
for dir in retina holdout; do
  if [ "$dir" = retina ]; then export RETINA=1 SCENES=ad,mini
  else unset RETINA; export SCENES=bottomvideo,mini,reader,texture; fi
  HZ=8 first_replay "$dir" 1 --index-window --independent --pixels > "$bench/range-$dir-check.jsonl"
  HZ=24 first_replay "$dir" 4 --index-window --independent --count-images --timeline --parser-spans > "$bench/range-$dir.jsonl"
done
unset SCENES
HZ=60 first_replay holdout 1 --precise --pixels --lockstep > "$bench/precise-check.jsonl"
for dir in holdout frames; do
  HZ=24 first_replay "$dir" 3 --precise --count-images --timeline --parser-spans > "$bench/precise-$dir.jsonl"
done
python3 scripts/v8/suite.py "$bench/precise-frames.jsonl" "$bench/precise-holdout.jsonl" > "$bench/precise.json"
python3 scripts/v8/volume.py "$bench/precise-frames.jsonl" "$bench/precise-holdout.jsonl"
```

The index-window study reads previously verified fixtures and checks
the best bit-level restart against a full decode. Its offline plot models
an index made with the first qualifying candidate, then reused on later
matches with a byte comparison. The simulator stores block endpoints in
compressed bytes rounded up and corresponding output bytes. In the paced
test, a string seed can defer index construction to the second comparison.
The normal patch and retry policies also affect realized savings.

Build again with `python3 scripts/v8/restart.py "$bench/index-build"`.
Repeat on Node 24 and 26 with no competing performance runs.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
r="$bench/index-build"
export SCENES=bottomvideo,mini,reader,texture
BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$bench/holdout" "$r/skip" "$r/precise" "$r/fastPrecise" > "$bench/window-worker$v.jsonl"
for name in skip precise fastPrecise; do
  SUM_SAMPLES=1 PROFILE_WORKER="$r/$name/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/holdout" "$bench/window-$name$v" > "$bench/window-prof-$name$v.jsonl"
done
unset SCENES
```

### Extending a restart index as changes move

Use the same clip, scene directories and Bash function `first_replay`
as above. Repeat the 21-scene precision comparison under Node 26.

```sh
unset SCENES RETINA FHD REPEATS
for dir in holdout frames; do
  HZ=24 first_replay "$dir" 3 --precise --count-images --timeline --parser-spans > "$bench/precision26-$dir.jsonl"
done
python3 scripts/v8/suite.py "$bench/precision26-frames.jsonl" "$bench/precision26-holdout.jsonl" > "$bench/precision26.json"
```

Run on Node 24. Use a fresh temporary directory for generated Workers.
The extra endpoint tests include mutations at the final indexed bit.
Check the restored bytes and visible output separately from paced runs.
The fixed-base audit skips the display policy and counts prepared checksums
used at least once, restarts using them and first uses without preparation.

```sh
r="$bench/moving"
python3 scripts/v8/restart.py "$r"
node scripts/v8/check-overrun.mjs "$r" "$bench/frames" "$bench/holdout" "$bench/tiles" "$bench/retina" "$bench/fhd" > "$bench/overrun-proof.jsonl"
for dir in holdout frames; do
  if [ "$dir" = holdout ]; then export SCENES=bottomvideo,mini,reader,texture; else export SCENES=ad,ads; fi
  HZ=60 first_replay "$dir" 1 --overrun --pixels --lockstep > "$bench/overrun-$dir-check.jsonl"
  HZ=24 first_replay "$dir" 5 --overrun --count-images --timeline --parser-spans > "$bench/overrun-$dir.jsonl"
done
unset SCENES
SWEEP=1 node scripts/v8/scenes.mjs "$bench/sweep" "$bench/flower.webm"
node scripts/v8/check-growing.mjs "$r" "$bench/sweep" > "$bench/grow-paths.jsonl"
node scripts/v8/check-growing.mjs "$r" "$bench/sweep" --audit > "$bench/direction-usage.jsonl"
for pair in grow:grow-index now:grow-now near:nearby after:after-sum confirmed:confirmed direction:direction; do
  name=${pair%:*}
  mode=--${pair#*:}
  file=$name-check
  if [ "$name" = near ]; then file=near-pixels; fi
  HZ=60 first_replay sweep 1 "$mode" --pixels --lockstep > "$bench/$file.jsonl"
  case $name in
    grow|now|near) HZ=30 first_replay sweep 4 "$mode" --count-images --timeline --parser-spans > "$bench/$name-paced.jsonl" ;;
    confirmed) for hz in 90 30; do
      HZ=$hz first_replay sweep 4 "$mode" --count-images --timeline --parser-spans > "$bench/confirmed$hz.jsonl"
    done ;;
    direction) SCENES=sweepHop,sweepUp,sweepFixed HZ=30 first_replay sweep 5 "$mode" --count-images --timeline --parser-spans > "$bench/direction30.jsonl" ;;
  esac
done
```

Repeat on Node 24 and 26. Reuse the generated trees and inputs.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
HZ=30 first_replay sweep 5 --after-sum --count-images --timeline --parser-spans > "$bench/after$v.jsonl"
node scripts/v8/check-nearby.mjs "$r" "$bench/sweep" > "$bench/near-check$v.jsonl"
export SCENES=sweepDown,sweepUp,sweepHop,sweepFlash,sweepFixed
for name in grow now near; do
  case $name in
    grow) methods="fastOverrun endProbe growIndex growProbe" ;;
    now) methods="fastOverrun growIndex growNow growSum" ;;
    near) methods="fastOverrun nearFixed growNow nearby" ;;
  esac
  trees=()
  for method in $methods; do trees+=("$r/$method"); done
  BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$bench/sweep" "${trees[@]}" > "$bench/$name-worker$v.jsonl"
done
export SCENES=sweepDown,sweepUp,sweepHop
for name in fastOverrun growIndex growNow nearby; do
  case $name in
    fastOverrun|growIndex) group=grow; prefix=moving ;;
    *) group=near; prefix=near ;;
  esac
  SUM_SAMPLES=1 PROFILE_WORKER="$r/$name/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/sweep" "$bench/$prefix-$name$v" > "$bench/$group-prof-$name$v.jsonl"
done
unset SCENES
```

Separate the first four inputs by original event number, including
dropped events. The late handoff statistic measures post to Worker entry.
For live runs start each scene in a new Chrome. The canvas loads the
static PNG once and draws the marker on trusted pointer moves. Match
complete output strings against the original fixtures after the clock
stops. The capture and input clocks start when the command is sent.
Each input is credited to the first displayed state at or beyond it.

```sh
python3 scripts/v8/steady.py "$bench/confirmed90.jsonl"
for scene in sweepDown sweepUp sweepFixed; do
  SCENES=$scene WHEEL_HZ=24 python3 scripts/v8/live.py "$bench/sweep" 4 --stream --moving --lean --decode --parser --shm > "$bench/live-$scene.jsonl"
  python3 scripts/v8/report.py "$bench/live-$scene.jsonl"
done
```

### Reading multiple DEFLATE fields from one word

Rebuild `$r` with restart.py. Repeat under Node 24 and 26. The index
benchmark checks every block against the original parser and resumes
halfway through multi-block streams. Fixtures include unaligned views,
stored blocks and fixed and dynamic codes. Time only the first frame of
each selected scene, rotating the first method over 15 measured rounds.
These full-stream times deliberately include data past the change.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
inputs=("$bench/frames" "$bench/holdout" "$bench/sweep" "$bench/tiles" "$bench/retina" "$bench/fhd")
node scripts/v8/check-loop.mjs "$r" "${inputs[@]}" > "$bench/index-loop$v.jsonl"
PAIR=1 node scripts/v8/check-loop.mjs "$r" "${inputs[@]}" > "$bench/pair-index$v.jsonl"
for name in afterSum splitLoop packedLoop; do
  SUM_SAMPLES=1 SCENES=sweepDown,sweepUp PROFILE_WORKER="$r/$name/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/sweep" "$bench/loop-$name$v" > "$bench/loop-prof-$name$v.jsonl"
done
```

Repeat the pixel and timing runs on Node 24. The general comparison
uses the same scroll setting as the earlier 21-scene blend experiment.

```sh
HZ=60 first_replay sweep 1 --index-loop --pixels --lockstep > "$bench/loop-check.jsonl"
SCENES=sweepDown,sweepFixed HZ=90 first_replay sweep 4 --index-loop --count-images --timeline --parser-spans > "$bench/loop90.jsonl"
for dir in holdout frames; do
  HZ=24 first_replay "$dir" 3 --generalize --count-images --timeline --parser-spans > "$bench/general-$dir.jsonl"
done
python3 scripts/v8/suite.py "$bench/general-frames.jsonl" "$bench/general-holdout.jsonl" > "$bench/general.json"
```

### Restart volume, PNG controls and recurring headers

Use Node 24 for the timing runs. The group label in by-restart.py
indicates whether any method ever restarted in that scene. Compute
the group totals within each rotation before taking medians. The PNG
controls leave whole-frame transport and the crop encoder unchanged.

```sh
python3 scripts/v8/by-restart.py "$bench"/general-{frames,holdout}.jsonl
node scripts/v8/check-growing.mjs "$r" "$bench/sweep" --paced > "$bench/pace-paths.jsonl"
HZ=60 first_replay sweep 1 --pace-index --pixels --lockstep > "$bench/pace-check.jsonl"
for hz in 90 30; do
  SCENES=sweepDown,sweepUp,sweepFixed HZ=$hz first_replay sweep 4 --pace-index --count-images --timeline --parser-spans > "$bench/pace$hz.jsonl"
done
for dir in frames holdout; do
  if [ "$dir" = frames ]; then export SCENES=article,sprite,hud,pause,ad,ads; else export SCENES=bottomvideo,reader,topvideo,ticker; fi
  HZ=24 first_replay "$dir" 4 --png-index --count-images --timeline --parser-spans > "$bench/only-$dir.jsonl"
done
unset SCENES
python3 scripts/v8/by-restart.py "$bench"/only-{frames,holdout}.jsonl
BADGES=1 node scripts/v8/scenes.mjs "$bench/badges" "$bench/flower.webm"
node scripts/v8/recurrent.mjs "$bench/badges" "$bench/frames" "$bench/holdout" "$bench/sweep" "$bench/cadence" > "$bench/recurrent.jsonl"
for pair in family:family interval:sparse-reference key:key-hints; do
  name=${pair%:*}
  mode=--${pair#*:}
  rounds=4
  if [ "$name" = key ]; then rounds=3; fi
  HZ=60 first_replay badges 1 "$mode" --pixels --lockstep > "$bench/$name-check.jsonl"
  HZ=24 first_replay badges "$rounds" "$mode" --count-images --timeline --parser-spans > "$bench/${name}24.jsonl"
  python3 scripts/v8/by-restart.py "$bench/${name}24.jsonl"
done
```

The retrospective reference test groups IDAT streams by the first 128 KiB,
keeps the initial group and simulates zero, one, three or seven extra
recent groups. It verifies each candidate against full inflation. No
saved key authorizes a placement. The paced runs still compare against
the visible base. The `reserved` counter is a high-water estimate from
snapshots taken before each Worker reply. Full references reserve room
for the dictionary image, a spare and compressed data. Interval references
count stored keys and replacement spans. Neither includes transient
buffers, common scratch storage or JS object overhead.

Rebuild the temporary Workers and repeat these checks on Node 24 and 26.
The trace runs also check that each Worker produces the same patch bytes
for each input. Do not use trace timings as benchmark results.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/check-reference.mjs "$r" "$bench/badges" > "$bench/reference$v.jsonl"
BATCH_FRAMES=24 SCENES=badgeTwo,badgeFour,badgeOnce node --trace-opt --trace-deopt --trace-file-names scripts/v8/roundtrip.mjs "$bench/badges" "$r/familyBase" "$r/familyThree" "$r/sparseSeven" "$r/hintSeven" > "$bench/key-jit$v.log" 2>&1
BATCH_FRAMES=24 SCENES=sweepDown,sweepUp,sweepHop node --trace-opt --trace-deopt --trace-file-names scripts/v8/roundtrip.mjs "$bench/sweep" "$r/afterSum" "$r/splitLoop" "$r/bothLoop" > "$bench/index-jit$v.log" 2>&1
for group in key index; do
  python3 scripts/v8/jit-summary.py < "$bench/$group-jit$v.log" > "$bench/$group-jit$v.jsonl"
done
```

Test admission and undo against the same header clips. Use the Node
major in v for the two cross-version checks. Run paced trials under 24.
The long sequence changes the marker independently of the video.

```sh
unset SCENES RETINA FHD BATCH_FRAMES
RESTORE=1 node scripts/v8/check-reference.mjs "$r" "$bench/badges" > "$bench/restore-proof$v.jsonl"
node scripts/v8/check-hints.mjs "$r" "$bench/badges" > "$bench/hint-cost$v.jsonl"
HZ=60 first_replay badges 1 --restore-spare --pixels --lockstep > "$bench/restore-check.jsonl"
paced_png() {
  HZ=24 first_replay "$@" --count-images --timeline --parser-spans
}
SCENES=badgeTwo,badgeFour,badgeEight,badgeOnce paced_png badges 5 --restore-spare > "$bench/restore24.jsonl"
LONG_BADGES=1 node scripts/v8/scenes.mjs "$bench/long-badges" "$bench/flower.webm"
HZ=60 first_replay long-badges 1 --long-reference --pixels --lockstep > "$bench/long-ref-check.jsonl"
paced_png long-badges 3 --long-reference > "$bench/long-ref24.jsonl"
```

Replay a local miss followed by either continued motion or a stop.
Short motion removes the first six inputs. The last corpus uses later
video times (2.65 s onward), varying the first paused input, changing
the position of a small rectangle and resuming once. It holds out times
from the retry experiments, using the same source clip. Review both
payload and output count, especially when responses exceed 41.67 ms.

```sh
for dir in frames transitions; do
  if [ "$dir" = frames ]; then
    export SCENES=pause,feed,embedded,film,gallery,pan
    file=depth24
  else
    unset SCENES
    file=depth-pan
  fi
  paced_png "$dir" 4 --local-depth > "$bench/$file.jsonl"
  paced_png "$dir" 3 --flat-retry --short-motion > "$bench/quiet-$dir.jsonl"
  paced_png "$dir" 3 --guard-retry --short-motion > "$bench/guardretry-$dir.jsonl"
done
unset SCENES
HOLD_PHASES=1 node scripts/v8/scenes.mjs "$bench/phases" "$bench/flower.webm"
HZ=60 first_replay phases 1 --phase-retry --pixels --lockstep > "$bench/phases-check.jsonl"
paced_png phases 3 --phase-retry > "$bench/phases24.jsonl"
```

Rebuild with restart.py. For each of Node 24 and 26, collect Worker
traces separately from wall times and validate index coordinates. Keep
the order below to interpret each vector of Worker samples. The timed
batch includes a seed and divides by the number of subsequent comparisons.
The final reply may precede background index work. With just one
comparison per seed there is no reuse within that batch.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
inputs=("$bench/frames" "$bench/holdout" "$bench/sweep")
run_index_group() (
  label=$1 flag=$2 runs=$3
  shift 3
  args=(scripts/v8/roundtrip.mjs "$bench/sweep")
  for mode in "$@"; do args+=("$r/$mode"); done
  export SCENES=sweepDown,sweepUp,sweepHop BATCH_FRAMES=24
  for ((i=1; i<=runs; i++)); do
    trace="$bench/$label-jit$v"
    if [ "$runs" -gt 1 ]; then trace="$trace-$i"; fi
    node --trace-opt --trace-deopt --trace-file-names "${args[@]}" > "$trace.log" 2>&1
    python3 scripts/v8/jit-summary.py < "$trace.log" > "$trace.jsonl"
  done
  if [ "$label" = inline ]; then
    for n in 2 4 8 24; do
      BATCH_FRAMES=$n node "${args[@]}" > "$bench/inline-worker$v-$n.jsonl"
    done
  else
    node "${args[@]}" > "$bench/$label-worker$v.jsonl"
  fi
  env "$flag=1" node scripts/v8/check-loop.mjs "$r" "${inputs[@]}" > "$bench/$label-index$v.jsonl"
)
run_index_group separate SEPARATE 1 bothLoop separateLoop separateShape separateState
run_index_group number INDEX_NUMBER 3 separateLoop signedWord signedBits typedLength
run_index_group mask FIELD_MASK 3 separateLoop signShift lowBits matchMask
run_index_group inline INLINE_MASK 1 bothLoop wordMask inlineMask lowBits
for name in bothLoop inlineMask lowBits; do
  for n in 4 24; do
    target="$bench/freq-$name$v-$n"
    PROFILE_BATCH=$n SCENES=sweepDown,sweepUp PROFILE_WORKER="$r/$name/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/sweep" "$target" > "$target.jsonl"
  done
done
node scripts/v8/check-window.mjs "$bench/frames" "$bench/holdout" "$bench/transitions" "$bench/phases" > "$bench/window$v.jsonl"
```

The window study checks adjacent PNGs at 25%, 50% and 75% of the
shorter Base64 length, aligned down to four characters. Decode a window
with radius 128, 512 or 2048 characters. Search for a 24-bit word in
one or eight alignments. The digits in hits are bit sets in that order
of offsets, least significant bit first. Timings cover all three probes
for one pair. Only include sequences where all 24 inputs reach 256 Ki
characters. The actual sender also checks length and prefix, and only
samples when eligible. Use Node 24 for the following replays.

```sh
for dir in transitions frames phases; do
  if [ "$dir" = frames ]; then export SCENES=pause,feed,embedded,film,gallery,pan; else unset SCENES; fi
  paced_png "$dir" 3 --window-retry > "$bench/win-$dir.jsonl"
done
unset SCENES
python3 scripts/v8/by-restart.py "$bench"/win-{transitions,frames,phases}.jsonl
HZ=60 first_replay phases 1 --skip-seed --pixels --lockstep > "$bench/startwin-check.jsonl"
for dir in transitions phases frames holdout; do
  paced_png "$dir" 3 --skip-seed > "$bench/startwin-$dir.jsonl"
done
MIX_SCENES=1 node scripts/v8/scenes.mjs "$bench/mix" "$bench/flower.webm"
HZ=60 first_replay mix 1 --skip-seed --pixels --lockstep > "$bench/startwin-mix-check.jsonl"
paced_png mix 3 --skip-seed > "$bench/startwin-mix.jsonl"
```

The mixed corpus uses a cropped photograph as a map tile source, two
mock feeds, a freeze with an occasional bright flash, a cut to a still
and two video widths surrounded by a still. The replay treats motion
inside these images as local to page content. It never sends root scroll
metadata for them. Pixel checks deliberately use a different pace from
timing runs. They verify the composed output, not identical decisions.

For the first comparison, test an absolute size floor against at least
0.85 Base64 characters per pixel and a minimum of 256 Ki characters.
`skipDense` waits at most 500 ms and `skipWatch` at most 1250 ms. The
clock starts on the first large input. A change to a smaller input,
a matching prefix or three matching windows can end the wait.
Use Node 24. The animation contains consecutive duplicates. Lockstep
waits for one verified output per distinct change, checking that
repeated identical inputs keep that verified image. Keep the slow film
controls separate from the 18 Hz runs. The 200 ms interval is close to
the 250 ms idle reset. Inspect arrival gaps before interpreting backoff.

```sh
for dir in fhd retina; do
  unset RETINA FHD SCENES
  if [ "$dir" = retina ]; then export RETINA=1; else export FHD=1; fi
  HZ=60 first_replay "$dir" 1 --seed-area --pixels --lockstep > "$bench/denseseed-check-$dir.jsonl"
  HZ=18 first_replay "$dir" 3 --seed-area --count-images --timeline --parser-spans > "$bench/denseseed-$dir.jsonl"
  SCENES=film HZ=5 first_replay "$dir" 3 --seed-area --count-images --timeline --parser-spans > "$bench/slowseed-$dir.jsonl"
done
unset RETINA FHD SCENES
LONG_MOTION=1 node scripts/v8/scenes.mjs "$bench/motion96" "$bench/flower.webm"
paced_png motion96 3 --long-motion --seed-area > "$bench/denseseed-motion.jsonl"
```

The 96-frame scenes use continuous playback, a freeze at input 48,
cycles of 24 playing and eight stopped inputs and a small video near
the top. The indicator keeps moving during a freeze. For the following
pair audit use the unmodified Worker at the lab revision. Count a pair
only when the complete PNGs differ and both Base64 strings reach
256 Ki characters. The test ignores metadata and asks for a fresh
comparison on each pair. Use the replay to include admission,
supersession and the actual choice of base.

```sh
node scripts/v8/check-bands.mjs "$bench"/{frames,holdout,phases,transitions,mix} > "$bench/bands24.jsonl"
python3 scripts/v8/band-report.py "$bench/bands24.jsonl"
for dir in frames phases mix; do
  if [ "$dir" = frames ]; then export SCENES=pan,feed,film,gallery,hud,pause; else unset SCENES; fi
  paced_png "$dir" 3 --probe-bands > "$bench/edges-$dir.jsonl"
done
unset SCENES
HZ=60 first_replay mix 1 --rgb-motion --pixels --lockstep > "$bench/motionrgb-check.jsonl"
SCENES=pan,feed,film,gallery,hud,pause paced_png frames 3 --rgb-motion > "$bench/motionrgb-frames.jsonl"
paced_png mix 3 --rgb-motion > "$bench/motionrgb-mix.jsonl"
```

Test window search cost on Node 24 and 26. The first run overlapped
fixture generation. Repeat in separate processes on an idle machine.
Check equality for each of 15 offsets across 23 pairs per scene before
timing, then rotate four methods over 24 measured batches. The timing
unit is µs per pair for all 15 probes. Only retain reduced JIT events.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/window-cost.mjs "$bench" > "$bench/wordcost$v.jsonl"
node --trace-opt --trace-deopt --trace-file-names scripts/v8/window-cost.mjs "$bench" > "$bench/wordcost$v.log" 2>&1
python3 scripts/v8/jit-summary.py < "$bench/wordcost$v.log" > "$bench/wordjit$v.jsonl"
for i in 1 2 3; do
  node scripts/v8/window-cost.mjs "$bench" > "$bench/solo$v-$i.jsonl"
done
```

For the movie compute catch-up from the trace as well. Measure from
each arrival to the next reply for that input or a subsequent one.
The last input must receive its own reply. Only use this measure on
sequences without byte-identical adjacent inputs. The metric assumes
the parser processes outputs in order.

```sh
for name in denseseed slowseed; do
  for dim in fhd retina; do
    python3 scripts/v8/catchup.py "$bench/$name-$dim.jsonl" film
  done
done
```

An independent-crop control uses the unmodified Worker before the
replay clock starts. Every candidate is compared to the most recent
planned full image. Require that reference to be the last full image
actually sent. Otherwise use the complete original. Check missing
references and bypassed intermediate overlays with check-plan.mjs.
The text control includes Base64 decoding for crops. Both controls
exclude generating the plan, Chrome encoding and CDP delivery, and
retain the complete input for pixel verification and fallback.
Use Node 24 at the recorded revision. The ad control compares three
sets of PNG payloads in both representations.

```sh
node scripts/v8/check-plan.mjs "$bench/frames"
for dir in frames mix; do
  if [ "$dir" = frames ]; then
    export SCENES=ad,ads,hud,feed,film,pause,platform,animation,sprite
  else
    unset SCENES
  fi
  HZ=60 first_replay "$dir" 1 --crop-plan --pixels --lockstep --timeline --parser-spans > "$bench/plan-check-$dir.jsonl"
  paced_png "$dir" 3 --crop-plan > "$bench/plan-$dir.jsonl"
done
unset SCENES
```

For the displacement test, find the nearest equal 3, 6 or 12 bytes
at eight possible bit alignments within ±512 Base64 characters.
Positions include IDAT chunk framing. A cluster means four matches
whose displacements fit a 512-bit interval. In the separated variant,
four exact positions also qualify, but cannot contribute to a cluster
of shifted positions. Check the fast 3-byte scanner against the
independent generic implementation, including every missing match.

```sh
node scripts/v8/shift-distance.mjs "$bench" "$bench/bands24.jsonl" > "$bench/shift-distance.jsonl"
node scripts/v8/check-shifts.mjs "$bench" "$bench/bands24.jsonl" "$bench/shift-distance.jsonl" > "$bench/shift-proof.jsonl"
python3 scripts/v8/shift_rules.py "$bench" bands24.jsonl shift-distance.jsonl
SCENES=phaseResume,phaseTop HZ=60 first_replay phases 1 --wake-motion --pixels --lockstep > "$bench/wake-check.jsonl"
SCENES=longCycle,longPause paced_png motion96 4 --wake-motion --long-motion > "$bench/wake-motion.jsonl"
SCENES=mixFlash,mixNarrow,mixFeed,mixMap paced_png mix 4 --wake-motion > "$bench/wake-mix.jsonl"
```

Check the fixed rules on eight new canvas scenes. Although the loader
initializes the same video, the map generator paints an opaque synthetic
texture over the entire viewport. It uses a fixed seed for each capture
session and no video pixels. The 15-probe classifier was designed on
the other 36 scenes. Keep the new material separate in the explorer.
Inputs in the overlap tests for the old scenes use their original PNGs.

```sh
FRESH_MAP=1 node scripts/v8/scenes.mjs "$bench/fresh" "$bench/flower.webm"
node scripts/v8/check-bands.mjs "$bench/fresh" > "$bench/bands-fresh.jsonl"
node scripts/v8/shift-distance.mjs "$bench" "$bench/bands-fresh.jsonl" > "$bench/shift-fresh.jsonl"
node scripts/v8/check-shifts.mjs "$bench" "$bench/bands-fresh.jsonl" "$bench/shift-fresh.jsonl" > "$bench/shift-proof-fresh.jsonl"
python3 scripts/v8/shift_rules.py "$bench" bands-fresh.jsonl shift-fresh.jsonl
HZ=60 first_replay fresh 1 --cluster-retry --pixels --lockstep > "$bench/cluster-check.jsonl"
paced_png fresh 3 --cluster-retry > "$bench/cluster-fresh.jsonl"
SCENES=pan,feed,gallery,hud paced_png frames 3 --cluster-retry > "$bench/cluster-frames.jsonl"
SCENES=mixWalk,mixNarrow,mixFeed,mixWide paced_png mix 3 --cluster-retry > "$bench/cluster-mix.jsonl"
```

## Reading ARM64 code generated by V8

See the [ARM64 study](../docs/v8/arm64.md) and its [Japanese edition](../docs/v8/arm64.ja.md).

### Standalone DataView demonstration

This example needs only Node. Pass 32, 512 or 4096 for the byte count per call.
Run the following in each Node environment using the same scratch directory.
Capture normal-entry listings separately from default timings. The extractor
expects the ARM64 TurboFan backward branch shape in these builds.

```sh
mkdir -p "$bench/demo"
v=$(node -p 'process.versions.node.split(".")[0]')
node --no-use-osr --print-opt-code '--print-opt-code-filter=packed*' scripts/v8/arm-demo.mjs > "$bench/demo/demo$v.log"
for n in 32 512 4096; do node scripts/v8/arm-demo.mjs "$n"; done > "$bench/demo/demo$v.jsonl"
node --no-turbo-inlining scripts/v8/arm-demo.mjs 512 > "$bench/demo/noinline$v.jsonl"
# After both builds
python3 scripts/v8/demo-report.py "$bench/demo"
```

### Worker and parser experiments

Use the same M1 inputs in `$bench/frames`, `$bench/holdout` and `$bench/sweep`
from the preceding sections. Run on arm64 with Node 24.1.0 and 26.15.1.
Set PATH to one of the installations at a time. Build in a fresh benchmark
directory outside the working tree. Use the same generated sources for both
versions. Confirm that the checked out baseline is available to git archive.
The parser replay also needs the preceding KITTY_BIN setup.

```sh
bash scripts/v8/arm-lab.sh "$bench" build
# Run the next three commands once per Node installation.
node -p '[process.arch, process.version, process.versions.v8]'
bash scripts/v8/arm-lab.sh "$bench" code
bash scripts/v8/arm-lab.sh "$bench" time
bash scripts/v8/arm-lab.sh "$bench" replay
for group in more tails steps; do
  bash scripts/v8/arm-width.sh "$bench" "$group"
done
bash scripts/v8/arm-gate.sh "$bench"
bash scripts/v8/arm-wide.sh "$bench"
python3 scripts/v8/compact-report.py "$bench/wide-replay$(node -p 'process.versions.node.split(".")[0]').jsonl"
# After both versions finish
python3 scripts/v8/tail-report.py "$bench" > "$bench/tail-report.jsonl"
python3 scripts/v8/tail-report.py "$bench" steps > "$bench/steps-report.jsonl"
python3 scripts/v8/arm-report.py "$bench" "$bench/listings"
python3 scripts/v8/arm-worker.py "$bench" "$bench/listings/worker" > "$bench/listings/worker-code.jsonl"
```

To regenerate the offline comparison from the checked-in measurements,
run `python3 scripts/v8/arm-page.py`. With the headless shell configured,
`node scripts/v8/check-arm-page.mjs` checks both languages and viewports.

The dumps contain process-specific addresses. Keep the original files
private. The report retains relative offsets, opcodes, operands up to the
constant pool, and the relevant return bytecodes. It selects the last
TurboFan object in each function-filtered dump. The separate Worker report
lists all matching optimized functions in order, including child names
from the inline metadata. Tracing can change compilation timing. Compare
with normal profiles and separate wall time runs. The profiler samples
every 250 µs. Count the entire compare stack after separating zlib calls.

The vector order in block-hot is dense, little, bias, aligned, double.
block-loop and block-worker prepend scalar. The former reuses decoded
inputs. Worker runs include seed preparation. Index Worker vectors follow
the order of the modes in arm-lab.sh. Mode names in index timings are
explicit. Check every method against the reference before timing.
The low-level index assumes validated input with a zlib trailer.
Use a single producer for timing runs. The first exploration overlapped
independent parser experiments and should be interpreted accordingly.

Read the array order in arm-width.sh for each width experiment.
The steps-loop and steps-worker files prepend scalar to the steps vector.
The gate vectors start with scalar, double and sixteenInt, followed by
wholeBlock, afterEight, afterBytes and rowFirst. Each process times the
same deterministic inputs. arm-paths counts block sizes separately.
The compact report accepts a single file or several disjoint scene sets
from one rotation group. It averages per-scene percentiles and sums costs
before taking the median over rotations.

The four-method cross-version PNG replay uses four different starting
positions. Capture all events locally, then save only per-scene timings
and counters. The compact file keeps latency for replaced inputs in
input50 and input95. Both are null if the last input has no reply, as
with a repeated still frame. The suite report uses visible replies only.

```sh
set -o pipefail
v=$(node -p 'process.versions.node.split(".")[0]')
unset SCENES
for dir in fresh holdout frames; do
  paced_png "$dir" 4 --verify-policy | python3 scripts/v8/compact.py > "$bench/cross$v-$dir.jsonl"
done
python3 scripts/v8/suite.py "$bench"/cross"$v"-{frames,holdout,fresh}.jsonl
```

## Finding words relative to the end of a frame

First compare the split rule with a direct test for four stationary
three-byte words. Check every pair before timing the quiet subset.
Collect three processes per version. Then align the window with the
difference in Base64 length, or half that distance. The first three
fields after the frame number in the end study record crop eligibility,
the baseline decision and the rounded length change in parts per million.
The last two arrays record the total number of hits and the maximum count
in spans of 16, 128 and 512 bits. Only the full shift is used in replay.
The exact replay threshold uses the original lengths.

```sh
cat "$bench"/bands{24,-fresh}.jsonl > "$bench/exact-input.jsonl"
for i in 1 2 3; do
  node scripts/v8/exact-cost.mjs "$bench" "$bench/exact-input.jsonl" > "$bench/exact$v-$i.jsonl"
done
# After collecting both Node versions
python3 scripts/v8/exact-report.py "$bench"
node scripts/v8/end-study.mjs "$bench" "$bench"/bands{24,-fresh}.jsonl > "$bench/end-align.jsonl"
WIDE=1 node scripts/v8/end-study.mjs "$bench" "$bench"/bands{24,-fresh}.jsonl > "$bench/end-wide.jsonl"
HARBOR_MAP=1 node scripts/v8/scenes.mjs "$bench/harbor" "$bench/flower.webm"
node scripts/v8/check-bands.mjs "$bench/harbor" > "$bench/bands-harbor.jsonl"
node scripts/v8/end-study.mjs "$bench" "$bench/bands-harbor.jsonl" > "$bench/end-harbor.jsonl"
WIDE=1 node scripts/v8/end-study.mjs "$bench" "$bench/bands-harbor.jsonl" > "$bench/end-wide-harbor.jsonl"
python3 scripts/v8/end-report.py "$bench"
SCENES=freshTop paced_png fresh 2 --align-end > "$bench/end-top.jsonl"
HZ=60 first_replay harbor 1 --align-end --pixels --lockstep > "$bench/align-check.jsonl"
paced_png harbor 4 --align-end | python3 scripts/v8/compact.py > "$bench/align-harbor.jsonl"
SCENES=freshScan,freshTop,freshScore,freshWorld paced_png fresh 4 --align-end | python3 scripts/v8/compact.py > "$bench/align-fresh.jsonl"
SCENES=pan,feed,film,gallery paced_png frames 4 --align-end | python3 scripts/v8/compact.py > "$bench/align-frames.jsonl"
```

To include the unmodified Worker in a separate 24 Hz control, use
three rotations and the same subsets. The camera, GPU and terminal
presentation are outside the replay clock.

```sh
unset SCENES
for dir in harbor fresh frames; do
  case "$dir" in
    fresh) export SCENES=freshScan,freshTop,freshScore,freshWorld;;
    frames) export SCENES=pan,feed,film,gallery;;
  esac
  paced_png "$dir" 3 --align-control | python3 scripts/v8/compact.py > "$bench/controlalign-$dir.jsonl"
done
unset SCENES
python3 scripts/v8/compact-report.py "$bench"/controlalign-{harbor,fresh,frames}.jsonl
```

## Checking leading PNG rows in the Worker

Use the trusted RGB8 fixtures. A probe asks the existing Worker about
two Base64 prefixes while the sender shows a full image. Each includes
the header and one or two entire 4096-byte IDAT payloads with chunk
framing. Reject inconsistent layout and filtered output over 64 KiB.
A nonempty span up to one quarter of the width is a hint to compare
the *next* frame exactly. The full fallback is always available.
The separate proof checks every recovered byte against a full decode,
then compares span endpoints with a slow independent loop. Keep probe
calls distinct from full PNG calls. The isolated cost times a pair of
prefixes, excluding Worker messaging.

```sh
node scripts/v8/row-study.mjs "$bench" "$bench"/bands{24,-fresh,-harbor}.jsonl > "$bench/row-proof.jsonl"
# Repeat the next two lines with Node 24 and 26.
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/row-cost.mjs "$bench" > "$bench/row-cost$v.jsonl"
SCENES=harborLane,harborPan,harborRow HZ=60 first_replay harbor 1 --lane-probe --pixels --lockstep > "$bench/lane-pixel.jsonl"
SCENES=harborLane,harborPan,harborDual,harborPage,harborRow paced_png harbor 5 --lane-probe | python3 scripts/v8/compact.py > "$bench/lane-harbor.jsonl"
SCENES=film,gallery,feed,pan paced_png frames 5 --lane-probe | python3 scripts/v8/compact.py > "$bench/lane-frames.jsonl"
python3 scripts/v8/compact-report.py "$bench"/lane-{frames,harbor}.jsonl
python3 scripts/v8/row-report.py "$bench" "$bench"/lane-{frames,harbor}.jsonl
```

For the same-frame wait and later first change, use the same helpers
defined above in Bash. The final six cases deliberately vary lower
content while keeping the leading rows similar.

```sh
unset SCENES RETINA
LATE_ROWS=1 node scripts/v8/row-study.mjs "$bench" "$bench"/bands{24,-fresh,-harbor}.jsonl > "$bench/row-late.jsonl"
for label in lanewait latelane; do
  mode=--lane-wait
  cases=harborLane,harborPan,harborRow
  if [ "$label" = latelane ]; then
    mode=--lane-late
    cases=harborLane,harborPan,harborDual
    SCENES=freshTall,freshScan,freshTop,freshStill,freshScore paced_png fresh 4 "$mode" | python3 scripts/v8/compact.py > "$bench/$label-fresh.jsonl"
  fi
  SCENES=$cases HZ=60 first_replay harbor 1 "$mode" --pixels --lockstep > "$bench/$label-pixel.jsonl"
  SCENES=harborLane,harborPan,harborDual,harborPage,harborRow paced_png harbor 4 "$mode" | python3 scripts/v8/compact.py > "$bench/$label-harbor.jsonl"
  SCENES=film,gallery,feed,pan paced_png frames 4 "$mode" | python3 scripts/v8/compact.py > "$bench/$label-frames.jsonl"
done
EDGE_MAP=1 node scripts/v8/scenes.mjs "$bench/edge" "$bench/flower.webm"
node scripts/v8/check-bands.mjs "$bench/edge" > "$bench/bands-edge.jsonl"
LATE_ROWS=1 node scripts/v8/row-study.mjs "$bench" "$bench/bands-edge.jsonl" > "$bench/row-edge.jsonl"
HZ=60 first_replay edge 1 --lane-late --pixels --lockstep > "$bench/edge-pixel.jsonl"
paced_png edge 4 --lane-late | python3 scripts/v8/compact.py > "$bench/edge-test.jsonl"
lane_report() {
  python3 scripts/v8/compact-report.py "$@"
  python3 scripts/v8/row-report.py "$bench" "$@"
}
lane_report "$bench"/lanewait-{frames,harbor}.jsonl
lane_report "$bench"/latelane-{frames,harbor,fresh}.jsonl
lane_report "$bench"/edge-test.jsonl
```

Check three interior windows only after a successful deeper probe. Keep
the complete adjacent-pair census separate from decisions made at 24 Hz.

```sh
node scripts/v8/row-tail.mjs "$bench" "$bench"/row-{late,edge}.jsonl > "$bench/row-tail.jsonl"
HZ=60 first_replay edge 1 --lane-middle --pixels --lockstep > "$bench/middle-pixel.jsonl"
paced_png edge 3 --lane-middle | python3 scripts/v8/compact.py > "$bench/middle-edge.jsonl"
SCENES=harborLane,harborDual,harborNorth,harborPan paced_png harbor 3 --lane-middle | python3 scripts/v8/compact.py > "$bench/middle-harbor.jsonl"
lane_report "$bench"/middle-{edge,harbor}.jsonl
```

For deliberately difficult starting positions, replay only the real suffix
of each clip. The compact extractor checks its shorter length. Generate the
independent ridge set after fixing the thresholds.

```sh
for dir in edge harbor; do
  if [ "$dir" = edge ]; then export SCENES=edgeLower,edgeLong,edgeTwin
  else export SCENES=harborDual,harborNorth; fi
  HZ=60 first_replay "$dir" 1 --lane-refine --pixels --lockstep > "$bench/refine-$dir-pixel.jsonl"
  paced_png "$dir" 4 --lane-refine | python3 scripts/v8/compact.py --late-start > "$bench/refine-$dir.jsonl"
done
unset SCENES
lane_report "$bench"/refine-{edge,harbor}.jsonl
RIDGE_MAP=1 node scripts/v8/scenes.mjs "$bench/ridge" "$bench/flower.webm"
node scripts/v8/check-bands.mjs "$bench/ridge" > "$bench/bands-ridge.jsonl"
LATE_ROWS=1 node scripts/v8/row-study.mjs "$bench" "$bench/bands-ridge.jsonl" > "$bench/row-ridge.jsonl"
node scripts/v8/row-tail.mjs "$bench" "$bench/row-ridge.jsonl" > "$bench/tail-ridge.jsonl"
python3 scripts/v8/tail-report.py "$bench"/{row-tail,tail-ridge}.jsonl
# Repeat with Node 24 and 26.
v=$(node -p 'process.versions.node.split(".")[0]')
HZ=60 first_replay ridge 1 --lane-ridge --pixels --lockstep > "$bench/ridge$v-pixel.jsonl"
paced_png ridge 4 --lane-ridge | python3 scripts/v8/compact.py > "$bench/ridge$v.jsonl"
lane_report "$bench/ridge$v.jsonl"
```

### Batched compressed searches on ARM64

The census covers only pairs selected by the deep probe. Each scalar
lookup searches six bytes under eight possible bit alignments. Verify
each mask before measuring. Keep CPU profiling and code dumps outside
the default timing run. The code extractor expects the M1 V8 listing format.

```sh
node scripts/v8/row-spread.mjs "$bench" "$bench"/row-{late,edge,ridge}.jsonl > "$bench/row-spread.jsonl"
mkdir -p "$bench/probe"
# Repeat with Node 24 and 26.
v=$(node -p 'process.versions.node.split(".")[0]')
node scripts/v8/check-batch.mjs
node scripts/v8/scan-tiers.mjs "$bench" > "$bench/probe/tiers$v.jsonl"
COMPARE_BYTES=1 node scripts/v8/scan-tiers.mjs "$bench" > "$bench/probe/bytecaps$v.jsonl"
for variant in view bytes; do
  node --max-opt=2 --no-use-osr --print-maglev-code scripts/v8/scan-cold.mjs "$bench" "$variant" 1 > "$bench/probe/mag-$variant$v.log"
done
node scripts/v8/scan-cold.mjs "$bench" > "$bench/probe/cold$v.jsonl"
node scripts/v8/check-small.mjs "$bench"
SMALL_SCAN=1 node scripts/v8/scan-cold.mjs "$bench" > "$bench/probe/small$v.jsonl"
ROTATE_SCAN=1 node scripts/v8/scan-cold.mjs "$bench" > "$bench/probe/rotate$v.jsonl"
node scripts/v8/scan-controls.mjs "$bench" > "$bench/probe/controls$v.jsonl"
node --max-opt=2 scripts/v8/scan-controls.mjs "$bench" > "$bench/probe/midcontrols$v.jsonl"
node scripts/v8/scan-repeat.mjs > "$bench/probe/repeat$v.jsonl"
node scripts/v8/scan-repeat.mjs "$bench" > "$bench/probe/natural$v.jsonl"
for group in ridge edge harbor fresh; do
  VERIFY_ALL=1 node scripts/v8/spread-cost.mjs "$bench" "$group"
done
node scripts/v8/spread-cost.mjs "$bench" ridge > "$bench/probe/cost$v.jsonl"
for selector in SPREAD SKIP VIEW; do
  env "${selector}_ONLY=1" node --cpu-prof --cpu-prof-dir="$bench/probe" --cpu-prof-name="$selector$v.cpuprofile" --cpu-prof-interval=200 scripts/v8/spread-cost.mjs "$bench" ridge > /dev/null
done
node --no-use-osr --print-opt-code '--print-opt-code-filter=scan*' scripts/v8/spread-cost.mjs "$bench" ridge > "$bench/probe/scan$v.log"
# These replay probes need the first_replay and paced_png helpers.
HZ=24 first_replay ridge 3 --lane-spread --jit --probe-jit > "$bench/probe/actual$v.jsonl"
SCENES=ridgeBottom,ridgeCenter,ridgeLong paced_png ridge 6 --lane-sparse | python3 scripts/v8/compact.py > "$bench/probe/sparse$v.jsonl"
# After both builds
python3 scripts/v8/sparse-report.py "$bench/probe"
python3 scripts/v8/spread-report.py "$bench/probe" "$bench/listings"
python3 scripts/v8/scan-report.py "$bench/probe"
python3 scripts/v8/cold-report.py "$bench/probe"
python3 scripts/v8/tier-report.py "$bench/probe"
python3 scripts/v8/tier-report.py "$bench/probe" bytecaps
python3 scripts/v8/maglev-report.py "$bench/probe" "$bench/listings"
# Node 24
HZ=60 first_replay ridge 1 --lane-spread --pixels --lockstep > "$bench/spread-pixel.jsonl"
paced_png ridge 4 --lane-spread | python3 scripts/v8/compact.py > "$bench/spread-ridge.jsonl"
SCENES=edgeLong,edgeLower,edgeTwin paced_png edge 4 --lane-spread | python3 scripts/v8/compact.py > "$bench/spread-edge.jsonl"
SCENES=harborLane,harborPan,harborDual,harborNorth paced_png harbor 4 --lane-spread | python3 scripts/v8/compact.py > "$bench/spread-harbor.jsonl"
lane_report "$bench"/spread-{ridge,edge,harbor}.jsonl
```

### Column sums and checksum return representation

Start with the frames, holdout and tiles sets above. Build outside the
checkout. Keep timed calls separate from the listing capture. The stress
sequence is image, all 255, same image. Only the signed control intentionally
returns a signed bit pattern. It is compared with the corresponding signed
reference. All Worker builds retain the original unsigned return contract.

```sh
mkdir -p "$bench/sum"
r="$bench/sum/build"
python3 scripts/v8/restart.py "$r" bothLoop columnFour columnEight
# Repeat under Node 24 and 26.
v=$(node -p 'process.versions.node.split(".")[0]')
CHECK_SUM=1 node scripts/v8/column-study.mjs "$bench"
node scripts/v8/column-study.mjs "$bench" > "$bench/sum/col$v.jsonl"
node --no-use-osr --print-opt-code --trace-deopt scripts/v8/column-study.mjs "$bench" > "$bench/sum/col$v.log"
COL_SIGNED=1 COL_CONTROL=1 CHECK_SUM=1 node scripts/v8/column-study.mjs "$bench"
COL_SIGNED=1 COL_CONTROL=1 node scripts/v8/column-study.mjs "$bench" > "$bench/sum/signed$v.jsonl"
COL_SIGNED=1 COL_CONTROL=1 COL_TRACE=1 node --no-use-osr --print-bytecode --print-bytecode-filter=sumMultiply --trace-deopt --trace-deopt-verbose --print-opt-code '--print-opt-code-filter=sum*' scripts/v8/column-study.mjs "$bench" > "$bench/sum/signed$v.log"
for dir in frames holdout tiles; do
  case "$dir" in
    frames) export SCENES=ad,ads,sprite ;;
    holdout) export SCENES=bottomvideo,mini,topvideo ;;
    tiles) export SCENES=tile160,tile340,tile580 ;;
  esac
  BATCH_FRAMES=24 node scripts/v8/roundtrip.mjs "$bench/$dir" "$r/bothLoop" "$r/columnFour" "$r/columnEight" > "$bench/sum/worker-$dir$v.jsonl"
  HZ=60 first_replay "$dir" 1 --column-sum --pixels --lockstep > "$bench/sum/pixels-$dir$v.jsonl"
  paced_png "$dir" 4 --column-sum | python3 scripts/v8/compact.py --mixed-output > "$bench/sum/replay-$dir$v.jsonl"
done
python3 scripts/v8/compact-report.py "$bench/sum"/replay-*"$v".jsonl
for mode in bothLoop columnFour columnEight; do
  for dir in frames holdout tiles; do
    case "$dir" in
      frames) export SCENES=ad,ads,sprite ;;
      holdout) export SCENES=bottomvideo,mini,topvideo ;;
      tiles) export SCENES=tile160,tile340,tile580 ;;
    esac
    SUM_SAMPLES=1 PROFILE_WORKER="$r/$mode/lib/png-patch.js" node scripts/v8/profile-scenes.mjs "$bench/$dir" "$bench/sum/prof-$mode$v"
  done > "$bench/sum/prof-$mode$v.jsonl"
done
unset SCENES
# After both builds
python3 scripts/v8/column-report.py "$bench/sum" "$bench/sum/listings"
python3 scripts/v8/profile-time.py "$bench/sum" > "$bench/sum/profile-time.jsonl"
# Omit the path to recompute from all checked-in .cpuprofile files.
python3 scripts/v8/profile-time.py > "$bench/recorded-time.jsonl"
cmp "$bench/recorded-time.jsonl" docs/v8/data/arm64/checksum/profile-time.jsonl
```

### Sampling intervals and nested PNG timers

Use the same disposable builds in the checksum experiment. Start fresh
Workers for each condition. Restore the order of timestamped events
before computing weights if a trace includes negative time deltas. The
interval study includes nested scopes. The second study subtracts child
durations before taking the median. The baseline uses the pinned source.

```sh
python3 scripts/v8/restart.py "$bench/sum/build" base
# Repeat with Node 24 and 26, with no overlapping benchmark processes.
v=$(node -p 'process.versions.node.split(".")[0]')
for scene in bottomvideo feed; do
  python3 scripts/v8/interval-study.py "$bench" "$scene" > "$bench/sum/interval-$scene$v.jsonl"
done
(
  export CROP_SCOPES=1
  for STUDY_WORKER in base columnFour; do
    export STUDY_WORKER
    for SCOPE_FRAMES in 8 24; do
      export SCOPE_FRAMES
      for scene in feed bottomvideo; do
        python3 scripts/v8/interval-study.py "$bench" "$scene"
      done
    done
  done
) > "$bench/sum/scopes$v.jsonl"
python3 scripts/v8/interval-report.py "$bench/sum"/interval-*"$v".jsonl
python3 scripts/v8/scope-report.py "$bench/sum/scopes$v.jsonl"
```

The offline [sampling view](../docs/v8/sampling.html#en/26/bottomvideo/500)
uses the recorded intervals. Rebuild both views using
`python3 scripts/v8/arm-page.py`. With the test browser configured,
`node scripts/v8/check-arm-page.mjs` exercises all 40 sampling selections
plus 2,752 instruction comparisons and 256 area views per viewport.

### Crop output buffer sizes

Run once per Node version with the same synthetic images and no AUTO override.
Each group rotates the six variants for nine timed passes after two warmups.
The estimated total weights group medians by crop counts. Full buffer counts
are inferred from output lengths, without instrumenting zlib.

```sh
v=$(node -p 'process.versions.node.split(".")[0]')
(
  export CHUNK_SCAN=1
  SCENES=ad,ads,feed,sprite,animation,article node scripts/v8/crop-codecs.mjs "$bench/frames"
  SCENES=bottomvideo,mini,topvideo node scripts/v8/crop-codecs.mjs "$bench/holdout"
  SCENES=tile160,tile340,tile580 node scripts/v8/crop-codecs.mjs "$bench/tiles"
) > "$bench/sum/chunk$v.jsonl"
python3 scripts/v8/chunk-report.py "$bench/sum/chunk$v.jsonl"
```

### Lower bound on patch area

Use the ARM64 experiment's 24-frame scenes and configured kitty receiver.
Keep all runs serial. Build once, run time, replay and code on both versions,
then collect listings. The timing files use the argument order in the script.
The band group compares scalar, eight-byte, full scan and guarded scan.
The cells group compares scalar, eight-byte, full cells and one or two
sampled bytes. Replay uses a factorial design with and without eight-byte
accumulation and the full-cell test.

```sh
bash scripts/v8/band-study.sh "$bench" build
# Repeat this loop once per Node version.
for phase in time replay code partial adaptive worker train paced carry reset; do
  bash scripts/v8/band-study.sh "$bench" "$phase"
done
bash scripts/v8/band-study.sh "$bench" report
python3 scripts/v8/cell-feedback.py "$bench/cells"
python3 scripts/v8/area-report.py "$bench/cells"/{actual,area-pixel,area-paced}*.jsonl
python3 scripts/v8/compact-report.py "$bench/cells/area-paced24.jsonl"
python3 scripts/v8/compact-report.py "$bench/cells/area-paced26.jsonl"
```

The seeded differential test stubs compression to compare geometry with
an unlimited byte budget. The Worker test also compares the exact contents
of every emitted patch under the real byte budget. The lockstep check
decodes the composed output. The isolated comparison always uses frame
zero as its base. The Worker replaces its base after each full image.

The partial experiment measures decoded bytes using real prefixes and an
offline reference for base changes. The adaptive experiment uses fixed
quarter-height probes in full-image coordinates, trying the upper quarter
first. It times IDAT expansion and the area check, with packed IDAT prepared
before timing. The full control only inflates. Compare four rotated batches
after one warmup and a separate byte check. The Worker phase includes
decoding from PNG and copying a partially decoded base before the original
input is transferred back. Its columns are current, bound alone, fixed 80%
and adaptive with 90 rows of slack. Only trusted local fixtures at 1280 × 720
and a 128 × 40 grid are in scope. An early full send can leave the rest of
the stream unchecked. No prefix can authorize a crop.

The paced phase uses current, bound alone, adaptive after success and adaptive
with an 80% first attempt following a seed. The partial call counter uses the
spare hits slot. Count bytes produced even on fallback. The stage 2 timestamp
precedes recovery of any partial base, so prefer end-to-end timing. The area
report prints outputs, patches, full calls, partial calls, decoded screens
when available, sender CPU and combined CPU. The train phase adds four
untimed calls before the feed, comparing four hits with two hits and two
unchanged frames. These measurements are separate from timing.

In the carry trial only a scalar prediction survives discard. Both images
still come from the new input pair. The controls are the original and the
area proof after full inflation. Then apply the ratio on retry to either
the candidate alone or both images. Keep the two experiments separate.
The reset control uses gallery, pan and pause in sorted order. It retains
the Worker and explicitly clears just the prediction on resetFrameCache in
two variants. A regular cooldown discard is unchanged.

```sh
python3 scripts/v8/area-report.py "$bench/cells"/carry-{pixel,paced}*.jsonl
python3 scripts/v8/area-report.py "$bench/cells"/reset-{pixel,paced}*.jsonl
python3 scripts/v8/area-page.py
```

The last command builds the [offline comparison](../docs/v8/area.html#en/24/feed/area/1)
from checked-in data. Each bar in the top panel shows full plus partial bytes
for a single run. The lower panel is a separate forced Worker test.

### Early hits, feedback and automatic loop unrolling

The small example needs no casty files or dependencies. Use a separate
process for each case. The timed event is the first index-seven match
after 250,000 index-zero matches, plus initial training and timer warmup.
The hot measurement alternates the two indices. Run each version on an
otherwise idle machine. In the fresh control an independent function
warms the timer and callee. The timed wrapper starts cold.

```sh
node --trace-deopt scripts/v8/feedback-demo.mjs first hit
node --trace-deopt scripts/v8/feedback-demo.mjs first mixed
node --trace-deopt scripts/v8/feedback-demo.mjs advance hit
# Run under Node 24 and 26, once each.
env -u FRESH_CALLER python3 scripts/v8/feedback-study.py "$bench/warm"
FRESH_CALLER=1 python3 scripts/v8/feedback-study.py "$bench/fresh"
python3 scripts/v8/cell-unroll.py "$bench"
# Collect the pair after both versions have finished.
for stage in warm fresh; do
  python3 scripts/v8/feedback-report.py "$bench/$stage" "$bench/results/$stage"
done
```

Each stage runs six conditions in 18 rotations plus separate traces. Look
at deoptimizations for the caller as well as the callee. The loop study
uses walk on the original fixtures, with process-wide V8 flags varied in
eight rotations. Never mix disassembly with timing. The last compilation
is retained for each flag combination.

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
npm run bench:bcon
npm run bench:bcon -- file shm shm file
```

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

### Public page frame experiments

See [observations](../docs/v8/field.ja.md). These trials visit public
sites in new, unsigned profiles. Use an existing Chrome headless shell,
the pinned ws and absolute NODE24 and NODE26 paths. Chrome and site
changes affect the inputs. Never commit the private lab directory.
Run from the research branch. Capture 1 used the six sites below,
capture 2 added animejs.com. Captures 3 and 4 added a 100 ms wait
and geometry probes, with hidden scrollbars only in capture 3.
FIELD_PROBE=0 skips these probes and their wait.

```bash
set -eu
lab=$(mktemp -d)
trap 'rm -rf -- "$lab"' EXIT
git show b077496:lib/png-patch.js > "$lab/base.mjs"
python3 -B scripts/v8/cdp-build.py "$lab"
python3 -B scripts/v8/field-prefix.py "$lab"
for i in 1 2 3 4; do
  sites=wiki,docs,repo,news,css
  if [ "$i" = 1 ]; then sites=$sites,motion; fi
  if [ "$i" = 2 ]; then sites=$sites,motion,anime; fi
  hide=0
  if [ "$i" = 3 ]; then hide=1; fi
  probe=1
  if [ "$i" -le 2 ]; then probe=0; fi
  FIELD_PROBE=$probe FIELD_SITES=$sites FIELD_HIDE=$hide "$NODE24" scripts/v8/field-capture.mjs "$lab/run$i" > "$lab/nav$i.jsonl"
  "$NODE24" scripts/v8/field-stat.mjs "$lab/run$i" > "$lab/stat$i.jsonl"
  "$NODE24" scripts/v8/field-worker.mjs "$lab/run$i" "$lab/base.mjs" > "$lab/worker$i.jsonl"
  "$NODE24" scripts/v8/field-bound.mjs "$lab/run$i" "$lab/worker$i.jsonl" > "$lab/bound$i.jsonl"
done
"$NODE26" scripts/v8/field-worker.mjs "$lab/run1" "$lab/base.mjs" profile
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  node scripts/v8/cdp-loop.mjs "$lab/run1" base field-wiki profile
  bash scripts/v8/field-run.sh "$lab/run1" "$lab/report1" wiki news repo
  bash scripts/v8/field-run.sh "$lab/run2" "$lab/report2" wiki
  bash scripts/v8/field-prefix.sh "$lab" "$lab/run1" "$lab/prefix"
  bash scripts/v8/field-kernel.sh "$lab" "$lab/kernel"
done
python3 -B scripts/v8/field-code.py "$lab"
python3 -B scripts/v8/field-report.py "$lab"
```

If a page fails, omit it from the replay list. Raw frames stay in the
temporary directory until shell exit. The checked-in summaries can be
read offline with `python3 -B scripts/v8/field-report.py docs/v8/data/field/m1`.

For the moving-band and nearest-row controls, continue in the same
temporary shell. Keep the synthetic PNGs identical across Node versions.
The synthetic trials also work without Chrome in a fresh lab with
base.mjs and field-prefix.py as above. field-near.sh skips absent visits.

```bash
"$NODE24" scripts/v8/field-bands.mjs "$lab"
for binary in "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  node scripts/v8/field-spans.mjs "$lab"
  bash scripts/v8/field-bands.sh "$lab" "$lab"
  bash scripts/v8/field-near.sh "$lab" "$lab/near"
  bash scripts/v8/field-combo.sh "$lab" "$lab/combo"
  bash scripts/v8/field-nearest.sh "$lab" "$lab/nearest"
  if [ -d "$lab/run2" ]; then bash scripts/v8/field-holdout.sh "$lab" "$lab/holdout"; fi
done
PATH="$(dirname "$NODE24"):$PATH" bash scripts/v8/field-count.sh "$lab" "$lab/counters"
python3 -B scripts/v8/field-report.py "$lab"
```

Each timing variant runs in its own process. Do not append to an existing
run. field-code.py lists selected ARM64 operations in each compilation,
including cold paths. It does not measure instruction frequencies.

### Dynamic pages and Kitty

[Analysis and limits](../docs/v8/dynamic.ja.md). Use the Node paths from the
field trial plus NODE22 (22.24.0). Tested on macOS with Kitty 0.45.0 and
Chrome headless shell 159.0.8154.112. Fetch both refs before preparation.
Use an empty temporary directory. Never publish the raw frame files or
browser profiles. The Kitty scripts launch an isolated minimized instance
and send test images and device queries only. Do not type into this window.
Timing runs are sequential and append records, so start with a new lab.

```bash
set -eu
lab=$(mktemp -d)
trap 'rm -rf -- "$lab"' EXIT
export PATH="$(dirname "$NODE24"):$PATH"
git fetch origin research/up-prefix-candidate
bash scripts/v8/dynamic-setup.sh "$lab"
# Separate four-round blocks with fresh PTYs, not physical clicks.
bash scripts/v8/dynamic-click.sh "$lab" "$lab" "$NODE24" "$NODE26"
bash scripts/v8/dynamic-click.sh "$lab" "$lab/recheck" "$NODE24" "$NODE26"
python3 -B scripts/v8/dynamic-report.py "$lab/recheck"
# Same seeded intervals for each pair, 48 clicks instead of 24.
PROBE_TIMING=jitter bash scripts/v8/dynamic-click.sh "$lab" "$lab/jitter" "$NODE24" "$NODE26"
python3 -B scripts/v8/dynamic-report.py "$lab/jitter"
python3 -B scripts/v8/dynamic-jobs.py "$lab" "$NODE22" "$NODE24" "$NODE26"
bash scripts/v8/dynamic-kitty.sh "$lab"
python3 -B scripts/v8/dynamic-audit.py "$lab"
bash scripts/v8/dynamic-kitty.sh "$lab/trace"
cp "$lab/trace/audit.jsonl" "$lab/"
```

Reuse the already generated evaluation corpus, including new.webm, and
MIX_SCENES from the same video. To regenerate them, set corpus and mix
to fresh absolute directories, run
`bash scripts/v8/evaluation-scenes.sh "$corpus"` and
`MIX_SCENES=1 node scripts/v8/scenes.mjs "$mix" "$corpus/new.webm"`.
The noise clip is a synthetic FFmpeg test pattern. The public sites may
change, require a login or not support a new browser version. Inspect nav
and skip missing scenes. Video timing assumes a clip that changes throughout.

```bash
node scripts/v8/dynamic-capture.mjs "$lab" "$corpus/new.webm" > "$lab/nav.jsonl"
node scripts/v8/field-stat.mjs "$lab/dynamic" > "$lab/stat.jsonl"
node scripts/v8/field-worker.mjs "$lab/dynamic" "$lab/base.mjs" > "$lab/worker.jsonl"
"$NODE26" scripts/v8/field-worker.mjs "$lab/dynamic" "$lab/base.mjs" profile > "$lab/profile.json"
python3 -B scripts/v8/dynamic-rle.py "$lab"
python3 -B scripts/v8/dynamic-fallback.py "$lab"
mkdir "$lab/fallback"
for binary in "$NODE22" "$NODE24" "$NODE26"; do
  export PATH="$(dirname "$binary"):$PATH"
  v=$(node -p 'process.versions.node.split(".")[0]')
  bash scripts/v8/dynamic-worker.sh "$lab" "$lab/perf"
  node scripts/v8/field-spans.mjs "$lab" combo fallback > "$lab/fallback/check$v.jsonl"
  bash scripts/v8/dynamic-fallback.sh "$lab" "$lab/fallback"
  if [ "$v" = 22 ]; then continue; fi
  bash scripts/v8/dynamic-history.sh "$lab" "$corpus/normal" "$mix" "$lab/history"
  node scripts/v8/dynamic-codec.mjs "$lab" "$corpus/normal" > "$lab/codec$v.jsonl"
  node scripts/v8/dynamic-strips.mjs "$lab" > "$lab/strips$v.jsonl"
  bash scripts/v8/dynamic-overlap.sh "$lab" "$lab/overlap"
  bash scripts/v8/dynamic-rle.sh "$lab" "$lab/rle"
done
python3 -B scripts/v8/field-code.py "$lab" > "$lab/arm64.jsonl"
python3 -B scripts/v8/dynamic-play.py "$lab" "$NODE24" "$NODE26"
bash scripts/v8/dynamic-kitty.sh "$lab/play"
bash scripts/v8/dynamic-short.sh "$lab"
export PATH="$(dirname "$NODE24"):$PATH"
node scripts/v8/dynamic-board.mjs "$lab" > "$lab/board.json"
bash scripts/v8/dynamic-board.sh "$lab" "$lab/board" "$NODE24" "$NODE26"
bash scripts/v8/dynamic-board-copy.sh "$lab" "$lab/board-copy" "$NODE24" "$NODE26"
python3 -B scripts/v8/dynamic-report.py "$lab"
```

For the natural clip repeat the RLE trial with only the video stream
of the local MDN flower fixture. Reuse the same prepared Workers.

```bash
mkdir "$lab/flower"
ffmpeg -loglevel error -i "$bench/flower.webm" -map 0:v:0 -c copy -an "$lab/flower/only.webm"
for f in trial runs.mjs guard.mjs; do ln -s "$lab/$f" "$lab/flower/$f"; done
VIDEO_ONLY=1 "$NODE24" scripts/v8/dynamic-capture.mjs "$lab/flower" "$lab/flower/only.webm" > "$lab/flower/nav.jsonl"
for binary in "$NODE24" "$NODE26"; do
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/dynamic-rle.sh "$lab/flower" "$lab/flower/rle"
done
python3 -B scripts/v8/dynamic-report.py "$lab/flower"
```

Offline aggregation uses `python3 -B scripts/v8/dynamic-report.py docs/v8/data/dynamic/m1`
and the same command with the flower, recheck and jitter subdirectories. CPU is in milliseconds
per timed block. For each pair the script prints two medians, median paired
percentage change and the number of lower observations in the second arm.
