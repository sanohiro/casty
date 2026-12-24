# A 3 × 24 cursor, a 960 × 540 PNG and a V8 bailout

[Early release on Ryzen (Japanese)](release-x64.ja.md)

[Kitty and dynamic page trials (Japanese)](dynamic.ja.md) · [Public page and PNG prefix trials (Japanese)](field.ja.md) · [Decision log (Japanese)](decisions.ja.md) · [CDP receive trials (Japanese)](cdp-receive.ja.md)

[Up filter experiments](up-proof.ja.md) · [Stream allocation and compressed samples](allocation.md) · [M1 results and Intel handoff](evaluation.md) · [Next eight studies and handoff](next.md) · [Detailed experiment design in Japanese](design.ja.md)

[日本語](README.ja.md) · [Reproduce the experiments](../../test/README.md#replaying-the-v8-experiments) · [Measuring the receiving terminal](receiver.md) · [Offline comparison](explorer.html#en) · [Reading V8’s ARM64 output](arm64.md)

[Adaptive trial and decision](adaptive-trial.md) · [Receiver CPU and exact frame reuse](retention.md) · [Stop inflating unique frames early](front.md) · [Resume PNG inflation](continue.md)

[Recommendations and techniques to try in other Node.js code](recommendations.md) · [Intel follow-up and decision criteria](plan.md) · [Replaying the x64 candidates on M1](return.md)

Chrome renders the page. casty sends it to a terminal. When a cursor moves,
the terminal can receive a tiny crop, yet casty may still have to inflate
the whole image to find it. Where should we spend the next hour of optimization?

These experiments use [casty 2.0.1](https://github.com/sanohiro/casty/tree/b0774960215e2ded4a014acd49fe7033bfb70cd4).
Both changes below are prototypes. The Linux measurements come from an
AI-assisted investigation. We repeated the inline experiment on an Apple M1.

Start with [results across 21 scenes](receiver.md#combining-the-changes-across-21-scenes).
Open the offline explorer locally to inspect [frame 30 with two ads](explorer.html#en/timeline-frames/ads/base/indexed/3/30)
or [how earlier inputs can slow down the same loop in V8](explorer.html#en/sums).

Inspect [the compressed data as playback pauses](explorer.html#en/signal), then [vary the threshold on 810 pairs](explorer.html#en/judge). How many useful crops would you give up to avoid a comparison? A missed crop still sends the complete frame.

To try an example without casty, start with the [eight-byte search](../../scripts/v8/feedback-demo.mjs).
Compare [ARM64 after repeated early returns](arm64.html#en/8/firstHit1/firstHit2/26/26/ldrb)
and [loop unrolling for identical JS](arm64.html#en/9/normal/noUnroll/26/26/ldrb).
The [PNG volume view](area.html#en/24/feed/area/1) puts scheduled replay alongside forced comparisons.

## The property that changed was a different one

In the Linux trace, V8 bailed out of optimized `compare` code once with
`wrong map` at [base.filter](https://github.com/sanohiro/casty/blob/b077496/lib/png-patch.js#L238).
The filter had stayed the same. Earlier, [the first crop](https://github.com/sanohiro/casty/blob/b077496/lib/png-patch.js#L79)
had added a cache to the base image.

```js
const cache = base.prefixes ??= new Map();
```

V8 had specialized a property read for a particular object layout.
Adding another property changed that layout. We tried reserving the
slot at decode time with `prefixes: undefined`, keeping cache allocation lazy.

The bailout at that read disappeared. Across three pairs of 1,980 updates,
the median of the worker round-trip medians went from 1.757 to 1.709 ms.
One pair went the other way. A single bailout in the trace gave us little
reason to expect a recurring saving on every frame.

On the M1 the same bailout disappeared. Round trips went from 0.937 to 0.950 ms, slightly slower in all three pairs. The gap is small. We left the shape change out.

The [worker profile](data/worker.cpuprofile) gave us a better lead.
Of 3,879 samples, 2,742 (70.7%) included zlib inflation under `decode`.
Buffer comparison accounted for 197 and GC for 29. The denominator includes
408 idle samples. This distribution describes one synthetic cursor workload
inside the worker. [Inspect the runs and counts](data/worker.jsonl).

## What if we reuse the terminal output buffer?

A separate experiment bypassed PNG comparison. Each inline frame combines
Base64 and Kitty commands into one buffer. The [prototype](../../scripts/v8/inline.patch)
keeps one backing store of up to 8 MiB for five seconds of inactivity.
Only a completed synchronous write returns it. An asynchronous writer may
still hold a reference, even after drain.

| Approx. 1 MiB per frame | Sender CPU per frame | Pairs using less CPU | Mean elapsed per frame |
|---|---:|---:|---:|
| [Linux x64](data/linux.jsonl) | 1.992 → 1.586 ms | 8/8 | 6.671 → 6.411 ms |
| [Apple M1](data/m1.jsonl) | 2.764 → 2.648 ms | 4/5 | 6.972 → 6.876 ms |

The median CPU saving was 20.4% on Linux and 4.2% on the Mac. Hardware,
OS, CPU affinity and Node versions all differed. We cannot isolate the
cause of that gap. The reader checked identical bytes across variants.
It never displayed an image. The effect on input latency over SSH remains open.

## What we would ask Chrome for

In [two Headless Shell builds](../../test/README.md#layertree-coverage),
moving a composited layer produced a screencast frame with no
`LayerTree.layerPainted` event. A missed update could leave stale pixels
on screen.

An experiment worth proposing is an optional list of rectangles covering
all changed pixels in the final screencast image, with an explicit reference
frame ID. Extra pixels are safe. A missing reference, resize or uncertain
coverage should force a full refresh. Test by reconstructing frames and
comparing every pixel against full PNGs, including dropped frames and nested scrolling.

Rectangles alone could narrow the search. To avoid inflating a full PNG,
we would also want independently decodable crops. Measure worker CPU,
Chrome encoding cost, bytes and input-to-display latency together before
drawing a conclusion.

## When can we say we have reached the limit?

For each workload, count frames received, skipped before inflation,
inflated and discarded, and displayed. Replay the same frames with
predecoded pixels to estimate how much time removing inflation could save.
Check the memory cost. Repeat with known change rectangles and independent
crops. These controls can separate avoidable work in casty from the cost
of decoding the image Chrome supplied. A faster zlib could reduce the
cost per image. A different CDP payload could eliminate most of that work.

We still need those controls and real input-to-display measurements before
we can say what limits casty across workloads.

## Should the last image decide how to compare the next one?

A video in the middle can leave every edge unchanged. After inflation,
a few horizontal and vertical probes can sometimes establish that the
crop would exceed the area limit, saving a pass accumulating Up deltas.
On the M1 we tried running the probe on every eligible frame and gating
it on the last completed area check exceeding the limit.

| Synthetic sequence | Baseline | Always probe | Use history |
|---|---:|---:|---:|
| 12 large, then 12 small | 8.50 ms | 6.44 ms | 6.59 ms |
| Alternate every frame | 10.10 ms | 6.28 ms | 6.44 ms |

[Six rounds of worker timings](data/m1-mixed.jsonl). Replacing a large
box with a small cursor also erases the box. Alternating image sizes
can produce large differences in both directions. Always probing won here.

[Ten fixed-size pairs](data/m1-png.jsonl) showed 14.067 → 9.997 ms
for 1280 × 720, 5.873 → 5.909 ms for 300 × 180 and 3.250 → 3.270 ms
for 4 × 24. In a live session casty backs off comparisons after full
updates. How often the probe helps on real pages remains open.

[Direct assignment in the input queue](data/m1-input.json) took
0.630 → 0.570 µs per wheel report with a stalled mock CDP and
15.477 → 15.508 µs with immediate replies across ten pairs.

## How often does Chrome playback reach the comparison?

We ran each variant three times on an M1 with Node 24.1.0 and Headless
Shell 159.0.8154.112. Chrome played the video and casty wrote PNG files.
A timer simulated terminal replies after 12 ms.
[Method](../../test/README.md#live-chrome-comparison) · [All runs](data/m1-live.jsonl)

| Variant | Video comparisons / 228 frames | Video hits / probes | Typing to output median / p95 |
|---|---:|---:|---:|
| Baseline | 6 | N/A | 24.54 / 26.78 ms |
| Always probe | 6 | 0 / 6 | 24.56 / 27.30 ms |
| Use history | 7 | Never probed | 24.53 / 28.07 ms |

Full updates trigger backoff. Reseeding the worker clears the history.
The centered fractal clip never triggered an early exit. In a separate
[noisy clip](data/m1-control.jsonl) both comparisons skipped accumulation,
but only two comparisons ran in 77 frames.

We verified 120 letters per variant. Timing ends at output of a frame
whose source PNG shows the new text length in a color marker. It excludes
terminal display. Each variant scrolled 12,000 CSS px across three runs
with only three comparisons. We kept both prototypes out of production.

## What if the background moves too?

We replayed identical Chrome PNGs across [14 scenes](../../test/README.md#screen-change-replay).
The [MDN flower video](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm)
supplied live-action footage. Local canvas fixtures simulated reading,
feeds, ads, animation and game motion. These are workload models.

| Scene | Baseline | Adaptive prototype |
|---|---:|---:|
| Moving sprite | 519 KiB, 40 ms | 28 KiB, 99 ms |
| Same background scrolling | 518 KiB, 41 ms | 518 KiB, 65 ms |
| First patch after playback stops | 1–2 frames later | First frame |
| Sprite and health bar over a photo | 10,949 KiB, 187 ms | 16,373 KiB, 184 ms |

Values are median PNG payload and sender CPU time across three runs.
The prototype admits smaller PNGs and retries comparisons early when
samples of compressed data start matching again. Every crop still needs
an exact comparison.

Nearly equal compressed sizes in the first two scenes hid opposite
outcomes. A follow-up could measure bytes saved and comparison cost in
a short trial before continuing. Early recovery deserves a separate test.

The central probe fired only twice, both times in the gallery. The two-ad
fixture varied in payload despite zero probe hits. Backoff varied across
runs, so the difference cannot be credited to that probe.
[Raw measurements](data/m1-scenes.jsonl)

## Which workload actually pays for inflation?

On the M1 a small ad beside an article spent more time inflating PNGs
than a full-screen video. First we profiled the worker forcing comparisons
on every frame. Then we replayed the same images at 24 Hz with normal
backoff and simulated 12 ms file replies. The last two columns are medians
of three 24-frame runs, including seed images.

| Scene | Inflation share of forced worker samples | Normal inflations | Elapsed in inflateSync |
|---|---:|---:|---:|
| Full-screen footage | 95.8% | 4 | 66.8 ms |
| Article with one ad | 83.3% | 24 | 124.3 ms |
| Embedded footage | 70.4% | 4 | 44.6 ms |
| Scrolling flat art | 21.6% | 0 | 0 ms |

[14 profiles](data/worker-m1/) · [Paced runs](data/worker-m1/retry.jsonl) · [Method](../../test/README.md#v8-profiles-and-retry-experiments)

### When to retry

After a missed comparison, we delayed the next attempt while three
compressed spans kept changing. We resumed early when a span matched
or the PNG length stabilized three times. Full-screen footage fell from
four inflations to two. Panning a photo went from four to eight.

A [revision](../../scripts/v8/bounded.patch) removed early retries based
on size alone. In [two 96-frame pairs](data/worker-m1/long.jsonl),
full-screen footage still took a median of nine inflations in both versions.
Alternating playback with small changes delivered all 96 frames. Payload
fell from about 71 to 38 MiB while sender CPU rose from 385 to 901 ms.
Keep the existing default pending measurement of terminal costs.

### Four bytes per iteration

The [animation profile](data/worker-m1/animation.cpuprofile) pointed to
the loop adding Up deltas. Each byte wraps independently at 256. The
[prototype](../../scripts/v8/dense.patch) loads 32-bit words for spans
of at least 128 bytes and separates even and odd bytes. Adding 256 to
each lane prevents subtraction from borrowing across lanes.

We also tried skipping equal words. [Both versions reached TurboFan](data/worker-m1/addBlock.txt).
Skipping helped with a 6.25% probability of a changed word. At 50% random
changes it was 89% slower on Node 24 and 99% slower on 26. We did not
measure branch misses.

Without the equality check, feed worker round trips fell from 7.08 to
6.79 ms on [Node 24](data/worker-m1/roundtrip.jsonl) and 6.34 to 6.13 ms
on [26](data/worker-m1/roundtrip26.jsonl), winning eight of eight batches
on each. The flat scrolling background illustrates why invocation counts
matter. Its comparison got faster, yet the paced sender skipped comparison
entirely because the compressed images were small.

With normal scheduling at 24 Hz, animation sender CPU fell from 155 to
84 ms in the [24-frame replay](data/worker-m1/dense-paced.jsonl).
[Repeating the sequence four times](data/worker-m1/dense-long.jsonl)
reversed the result to 396 → 422 ms. Embedded video took 362 → 386 ms.
The prototype produced 8–15 animation patches across runs, so the work
varied. The [JIT trace](data/worker-m1/jit.txt) alone cannot explain the gap.

Keep the four-byte loop experimental. The priority is a workload like
the ad, where almost every comparison yields a useful patch. Skipping
inflation there could increase traffic. Measure comparisons, inflation
time, payload and terminal display latency together.

## Does the rest of the screen stay still for one cycle?

A tile next to an article moves every 80 ms. After four positions the same
screen returns. If the complete PNG matches and the visible base is still
the one used for the original crops, the sender can replay those crops.
Matching only a short tag could erase an unrelated change.

We ran a [local page in Chrome](../../scripts/v8/live-cycles.mjs) on M1
with Node 24.1.0 and simulated 12 ms file acknowledgements. The prototype
shares the common Base64 prefix with a pinned base. Each row shows medians
of three runs. Output counts and payload sizes matched within each row.

| Screen | Inflations, current → prototype | Node process CPU, ms |
|---|---:|---:|
| Four positions | 32 → 4 | 188 → 103 |
| Eight positions | 32 → 8 | 175 → 123 |
| Four positions and a counter changing every step | 32 → 32 | 190 → 183 |

The counter eliminated every hit. On Node 26.15.1 this case cost 170 → 193 ms.
Maintaining a cache can cost time even when nothing returns.
[Node 24](data/cycles/livecycles.jsonl) · [Node 26](data/cycles/gate26.jsonl) ·
[Main-thread V8 profile](data/cycles/prefix-0.cpuprofile)

Changing the counter [every eight steps](data/cycles/mixed.jsonl) cut
inflations from 33 to 17 with prefix sharing. Waiting for a recurring tag
after three entries raised that to 31. A [separate run](data/cycles/window.jsonl)
kept the first four entries and admitted new keys for eight misses after
an exact hit. It needed 18 inflations. When the counter changed every four
steps with zero hits, this reduced peak payload from 3.91 to 0.60 MiB.
All 840 reconstructed outputs matched the source pixels across the
[first five variants](data/cycles/verified.jsonl) and [sixth](data/cycles/window-check.jsonl).

### How many frames fit in 4 MiB?

In [24-frame replay](data/cycles/cycles.jsonl), storing whole strings evicted
each of eight ad states before it returned. [Prefix sharing](data/cycles/prefix.jsonl)
recovered 16 hits. The HUD over a large background changed near the top
and shared little. [Storing compressed PNG bytes](data/cycles/binary.jsonl)
fit all four states, reducing inflations from 24 to 4 and CPU from 426 to
225 ms. Both sent about 944 KiB.

V8 string retention mattered. With 24 distinct ad frames the keys accounted
for 3.86 MiB. Clearing suffixes kept with `slice()` freed about 8.55 MiB.
Copying each suffix into an independent string brought this to 3.87 MiB.
The [GC experiment](data/cycles/memory.jsonl) isolates keys. Total process
memory can exceed the cache budget.

### Would knowing the changed area be enough?

We forced Worker comparisons on the same eight frames. We supplied the
correct crop rectangles and full-frame decisions in advance, or allowed
the Worker to borrow pre-inflated scanlines for free. Values are Node 24
Worker round trips in ms. These simulations exclude the cost of obtaining
either input from Chrome.

| Scene | Current | Known plan | Skip inflate | Both |
|---|---:|---:|---:|---:|
| One ad | 2.55 | 2.45 | 0.33 | 0.21 |
| HUD on a photo-like background | 8.71 | 8.63 | 0.49 | 0.34 |
| Scrolling 2D background | 1.17 | 0.35 | 0.88 | 0.04 |
| Feed | 7.03 | 4.44 | 2.78 | 0.15 |

Even with a known rectangle, extracting HUD pixels still requires inflating
the background. Skipping comparison helped more for the scrolling 2D scene,
but normal playback already bypassed comparison for these small PNGs.
How often the sender takes a path affects its priority.

[14 scenes on Node 24](data/cycles/oracle.jsonl) · [Node 26](data/cycles/oracle26.jsonl) ·
[Reproduction and limitations](../../test/README.md#exact-png-recurrence-and-precomputed-worker-inputs)

## Can we start partway through a different PNG?

An ad moves next to an article. No frame returns, yet the first 257 KB of
the concatenated Chrome IDAT stream match. Those bytes produce about 340
scanlines. Where can the decoder recover its state?

The [prototype](../../scripts/v8/restart.mjs) indexes DEFLATE block boundaries
in JavaScript after successfully inflating the base. It verifies every
compressed byte through a shared boundary and supplies up to 32 KiB of
preceding output as a dictionary. An empty block preserves bit alignment.
Subtracting the known prefix from Adler-32 lets Node's zlib verify the
suffix. In the ad example a usable boundary fell about 266 rows down.
The number of calls stayed the same while each processed less data.

### Moving the same tile up and down

A tile moved horizontally at six heights on a 1280 × 720 page. [Node 24
Worker round trips](data/restart/tiles.jsonl) are medians of eight batches
of 24 frames, including seeding, indexing, cropping and transfers. The
probe control also saved compressed base bytes.

| First moving row | Approx. rows skipped | Current ms | Restart ms | Wait for first crop ms | Probe only ms |
|---:|---:|---:|---:|---:|---:|
| 40 | 0 | 1.87 | 1.88 | 1.90 | 1.87 |
| 160 | 111 | 1.97 | 1.92 | 2.08 | 1.99 |
| 250 | 193 | 2.32 | 1.74 | 1.83 | 2.34 |
| 340 | 266 | 2.38 | 1.53 | 1.59 | 2.38 |
| 460 | 379 | 2.39 | 1.37 | 1.43 | 2.40 |
| 580 | 489 | 2.39 | 1.20 | 1.26 | 2.41 |

The [available boundaries](data/restart/tiles-check.jsonl) depend on the
image. The single ad saved 36% on [Node 24](data/restart/restart24.jsonl)
and 26% on [Node 26](data/restart/restart26.jsonl). The gallery took about
2% longer on both.

### What reached the sender?

In [24 Hz replay](data/restart/select.jsonl) early indexing reduced gallery
output from 24 to 23 frames and increased CPU from 128 to 211 ms. Waiting
for a successful crop restored 24 outputs at 151 ms. With two ads that
condition kept all 24 outputs and reduced CPU from 358 to 288 ms. These
are three-run medians with simulated 22 ms terminal replies.

A further variant waited until after returning a crop to index the base
and extracted IDAT only on demand. In a [separate 18 Hz test](data/restart/lazy.jsonl)
it restarted 21 of 24 inflations for one ad. Decode time fell from 133 to
86 ms and sender CPU from 301 to 285 ms. Two ads took 496 → 487 ms.
All scenes sent 24 frames, but the gallery took 197 → 201 ms. A general
speedup remains unproven.

[Worker V8 samples](data/restart/resprof.jsonl) attributed 14% to indexing
with one ad and 32% to recompression with [two ads](data/restart/ads.cpuprofile).
[Reproduction and limitations](../../test/README.md#restarting-png-inflation-at-a-shared-block-boundary)

## Selecting a crop encoder

We recompressed actual Worker crops under [nine settings](data/codecs/codecs24.jsonl).
Huffman-only took 1.01 → 0.67 ms on a large photo ad. Applying it to a
2D animation crop cost 0.36 → 2.61 ms and increased compressed bytes 6.4×.

The [selector](../../scripts/v8/crop-choice.mjs) samples up to 127 positions
in filtered buffers of at least 64 KiB. Repeated neighboring pixel bytes
keep the existing encoder. For horizontal stripes this preserved the
[original size](data/codecs/auto-new.jsonl) where unconditional Huffman-only
produced [31.6× as much data](data/codecs/crop-new.jsonl).

A small video took 6.01 → 5.03 ms per [Worker round trip](data/codecs/codec-worker.jsonl).
In [paced replay](data/codecs/codec-paced.jsonl) successful patches increased
from 20 to 23, payload fell from 4,269 to 3,077 KiB and CPU increased
from 478 to 497 ms. At the bottom of the page both modes sent 23 patches,
but CPU increased from 404 to 429 ms and bytes grew about 3%. An overall
sender improvement remains unproven.

## Asking Chrome for just the changed area

We froze each scene and supplied known rectangles to `Page.captureScreenshot`.
Times are medians of 20 calls per plan. We composited the results over the
base and checked every pixel. [Raw samples](data/codecs/parallel-clips.jsonl) ·
[Reproduction](../../test/README.md#crop-compression-and-cdp-clips)

| Scene and capture plan | CDP response ms | PNG KiB | Incorrect frames |
|---|---:|---:|---:|
| Ad, whole page | 69.9 | 410.5 | 0 |
| Ad, one clip | 33.2 | 1.0 | 0 |
| Video and distant indicator, whole page | 55.2 | 535.4 | 0 |
| Video alone | 42.1 | 111.8 | 20 |
| Two sequential clips | 96.3 | 114.0 | 0 |
| Two concurrent requests | 100.5 | 114.0 | 0 |
| One enclosing rectangle | 71.4 | 411.6 | 0 |

The video-only negative control deliberately ignored the second change.
These timings exclude finding the rectangles. A live page can also change
between calls. This motivates testing a single response with multiple
regions from one rendered frame.
