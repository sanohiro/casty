# Where should a PNG be decoded?

[Experiment notes](README.md) · [日本語](receiver.ja.md) · [Reproduction](../../test/README.md#detecting-transitions-and-measuring-receiver-work) · [Offline comparison](explorer.html#en) · [Reading V8’s ARM64 output](arm64.md)

A video beside an article stops. Only a small marker keeps moving. If casty
continues to skip comparisons, the terminal decodes the paused video with
every update.

Unless noted, we replayed 1280 × 720 Chrome PNGs on M1, Node 24.1.0 and
kitty 0.45.0 using local transfer. Compare within each table because the
receiver changes between experiments. The tests exclude GPU upload,
display and input-to-screen latency. All variants are experimental.

**Find a workload**

- [Pause and resume](explorer.html#en/phases24/phaseResume/bothLoop/quietSurge/1/14) · [96 frames with a changing header](explorer.html#en/long-ref24/badgeSwitch/familyBase/hintSeven/1/58) · [V8 integer range](#which-part-of-the-integer-does-v8-need)
- [A video pauses](#holding-png-transfer-constant) · [A recurring header](#a-recurring-header-over-a-different-video-frame) · [Moving changes](explorer.html#en/motion)
- [Reading 32 bits](explorer.html#en/reads) · [Live mouse input](#a-real-mouse-path-with-byte-identical-frames) · [The 21-scene follow-up](#what-survived-the-21-scene-replay)

- [Gains and regressions across 21 scenes](#combining-the-changes-across-21-scenes) · [Limiting payload](#estimating-payload-before-rgb-conversion)
- [Input during playback](#input-during-playback) · [Moving a video one pixel](#a-one-pixel-shift) · [Dropped frames at high resolution](#a-larger-image-needs-more-time)
- [A moving ad](#reusing-work-before-the-restart-point) · [Scrolling articles and photos](#removing-a-measurement-induced-paint) · [A small moving sprite](#should-tiny-crops-also-travel-as-rgb)
- [Four-byte addition in V8](#full-frames-and-the-v8-loop) · [Worker profiles](#what-the-worker-profiles-show) · [Inline transfer](#inline-control)
- [One ad stops](#when-only-one-ad-stops) · [Total decoded area](#counting-png-volume-at-both-ends-across-21-scenes) · [Backoff after startup](#an-initial-image-cannot-miss-a-comparison)
- [V8 and input history](explorer.html#en/sums) · [Find a restart boundary](explorer.html#en/seek)

## The cost of sending the whole screen

We called kitty's bundled PNG decoder with images already in memory. The
table compares full-frame delivery with crops from forced Worker comparisons.
Each scene has 24 frames. Values are medians of eight batches. The crop
plan starts with a full image and falls back to full images on misses.
We verified all pixels separately. [Measurements](data/kitty/kitty-decode.jsonl)

| Scene | Full images ms | Crop plan ms |
|---|---:|---:|
| Article and one ad | 384 | 20 |
| Small video | 429 | 69 |
| Photo-like background and HUD | 650 | 31 |
| Video playing then paused | 554 | 276 |
| Full-screen film | 686 | 685 |

The film produced no crops. The decoder saw the same full frames in both
cases. Searching for differences adds work outside this table.

## Detecting the transition

The [prototype](../../scripts/v8/motion-probe.mjs) pauses comparison after
a failed crop on a large image. When compressed size changes by less than
0.025% twice in a row, it searches near the previous position of a 16-byte
span. Changes earlier in the stream can shift subsequent bits, so the
search tries eight alignments. A match triggers a full comparison. No
visual update is omitted on the strength of a sample.

[Searching two positions](data/motion/motion.jsonl) took about 7 µs at the
median on the film. The candidate uses up to three. Compared with [checking
only the size trend](data/motion/motion-fixed.jsonl), the extra test reduced
film inflations from four to two. Both versions extend the normal retry
interval to at least 1.5 seconds to separate that effect from detection.

Next, a separate process acknowledged images after reading the files and
running kitty's decoder. The table compares current behavior with the
bit search at 18 Hz over 24 frames. Both sent a median of 24 updates
per scene. We added Node process CPU to receiver CPU inside file reading
and decoding for each run, then took the median of three runs.
[Counts, CPU and response times](data/kitty/receiver-motion.jsonl)

| Scene | casty inflations | Combined CPU ms | Reply p95 ms |
|---|---:|---:|---:|
| Full-screen film | 4 → 2 | 809 → 794 | 39 → 33 |
| Panning photo | 4 → 2 | 755 → 745 | 46 → 33 |
| Small marker after video pauses | 4 → 14 | 701 → 542 | 49 → 30 |
| Top indicator after background stops | 4 → 13 | 752 → 645 | 45 → 55 |

In the last case CPU fell but the slow frames got slower. With 24 inputs
the second slowest sample sets p95. A short run alone cannot settle the
choice.

## Local RGB crops

We then submitted actual escape sequences to kitty's headless test screen
and waited for the parser to return. Full frames remained PNG. A crop set
could use raw RGB files up to 256 KiB and 75% of the current crop budget.
These are [four-run medians at 18 Hz](data/kitty/parser-raw.jsonl).
[Pixel verification](data/kitty/parser-checked.jsonl) ran separately.

| Scene | Combined CPU ms | Median reply ms | Payload KiB |
|---|---:|---:|---:|
| Small video | 520 → 372 | 18.47 → 10.83 | 2,981 → 5,204 |
| Video and distant indicator | 573 → 426 | 19.33 → 11.39 | 3,004 → 5,383 |
| Stripes | 325 → 243 | 11.85 → 8.08 | 449 → 5,082 |

Stripes expanded more than elevenfold. A second variant kept PNG for crops
under 64 KiB and those with repeated horizontal values. In a [separate
24 Hz test](data/kitty/choose.jsonl), stripes stayed at 449 KiB. Median
response went from 15.13 to 10.50 ms for the small video and from 11.41
to 11.69 ms for stripes. Preferring fewer bytes or lower response time
changes which variant looks best.

## When to wake the Worker

[Starting fresh for each scene](data/kitty/independent-fixed.jsonl) at 18 Hz,
delaying Worker creation saved four inflates on a 24-frame film and reduced
combined CPU from 796 to 742 ms. On the HUD it cost an extra full frame
(1,004 → 1,912 KiB). Starting the Worker but delaying its seed kept the first
HUD crop and used 760 ms on film. In the [96-frame replay](data/kitty/parser-long.jsonl)
the longer delay saved two film inflates but combined CPU barely moved
(3,135 → 3,138 ms). Following a pan with a score change, the same policy
increased inflates from 15 to 49 and crops from 5 to 40, reducing combined
CPU from 2,932 to 2,522 ms. An inflate count alone can rank these in reverse.

## Full frames and the V8 loop

On a comparison miss, the Worker already has filtered rows. It can reconstruct
RGB and pass it to kitty as f=24. In an isolated full-frame test the three
columns are median ms/frame for film. Bytes and words both include inflation.

| Transport and runtime | Original PNG | Byte loop | Four-byte loop |
|---|---:|---:|---:|
| [File, Node 24](data/kitty/whole24.jsonl) | 30.34 | 14.67 | 11.88 |
| [File, Node 26](data/kitty/whole26.jsonl) | 29.99 | 11.99 | 10.46 |
| [Shared memory, Node 24](data/kitty/shm24.jsonl) | 28.58 | 12.97 | 10.14 |

A 720p RGB frame occupies 2,700 KiB. Film averaged 979.5 KiB as PNG and
animation only 29.5 KiB. This tradeoff is specific to local transport.

The [byte](data/kitty/film-bytes.cpuprofile) and [word](data/kitty/film-words.cpuprofile)
profiles recorded 873/2,812 and 278/2,241 self samples in expand. The zlib
writeSync counts stayed close (1,680 and 1,691). Separate [timings](data/kitty/whole-loop.jsonl)
for inflation and reconstruction went from 12.23 to 9.36 ms. The [JIT trace](data/kitty/whole-jit.txt)
includes exits from loops entered through on-stack replacement. Those exits
alone do not establish a persistent optimization failure.

A further test isolated reconstruction. Add the lower seven bits in each
byte lane, then XOR in the high bits of both operands. No lane can carry
into its neighbor. Keeping the loop inside the row traversal saved 9–11%
across three scenes in [Node 24](data/kitty/expand24.jsonl) and
[Node 26](data/kitty/expand26.jsonl). Passing a row function instead lost
9–10% with the same arithmetic. All 12 batches per case agreed on direction.
These percentages cover only the loop and allocation.

## Sending through the queue

The fullrgb variant keeps PNG crops. Mixedrgb also allows dense RGB crops.
Both let large frames bypass comparison backoff. The first frame stays PNG.
Each cell compares the baseline with the named variant over three runs.
The reply clock starts at submission and stops after kitty parses the update.

| Replay | Variant | Outputs of 24 | Median reply ms | Combined CPU ms |
|---|---|---:|---:|---:|
| [File 24 Hz, film](data/kitty/full24.jsonl) | fullrgb | 24 → 24 | 30.27 → 14.88 | 786 → 438 |
| [Shared memory 24 Hz, film](data/kitty/shm-paced.jsonl) | fullrgb | 24 → 24 | 29.74 → 15.62 | 776 → 454 |
| [File 50 Hz, film](data/kitty/full50.jsonl) | fullrgb | 17 → 23 | 43.52 → 11.27 | 544 → 395 |
| [Shared memory 50 Hz, film](data/kitty/shm50.jsonl) | fullrgb | 17 → 23 | 39.46 → 10.81 | 535 → 384 |
| File 24 Hz, small video | mixedrgb | 24 → 24 | 15.61 → 10.43 | 445 → 311 |
| Shared memory 24 Hz, small video | mixedrgb | 24 → 24 | 13.13 → 10.62 | 352 → 371 |
| File 24 Hz, one ad | mixedrgb | 24 → 24 | 8.66 → 9.34 | 274 → 285 |

Film at 24 Hz over files moved work to Node (63 → 373 ms) and increased
payload from 24,017 to 63,059 KiB. In one mixedrgb ticker run only 20 of
24 updates went out, with a reply around 168 ms. Medians hide this event.
Separate [file](data/kitty/full-check.jsonl) and [shared memory](data/kitty/shm-check.jsonl)
checks compared reconstructed pixels. The tests exclude display and GPU work.

## Input during playback

Chrome played a local video and changed a corner marker on each of 12
pointer moves. We timed the first parser reply covering each move, including
the wait for a new Chrome frame. Each run lasted 2.7 seconds per size.
These are medians of three run medians at a fixed input interval of 200 ms.
The submitted-frame metric starts later, when casty receives the frame.

| Full-screen video | Input ms | Submitted frame ms | Combined CPU ms | Outputs |
|---|---:|---:|---:|---:|
| [File](data/kitty/stream-file.jsonl), base → fullrgb | 92.12 → 64.97 | 31.81 → 11.66 | 2,766 → 1,221 | 81 → 82 |
| [Shared memory](data/kitty/stream-shm.jsonl), base → fullrgb | 81.37 → 65.47 | 31.32 → 11.11 | 2,760 → 1,260 | 81 → 81 |

The shared memory sender used 272 → 1,227 ms of CPU, while kitty parsing
fell from 2,479 to 33 ms. These medians are calculated separately. Chrome
CPU and GPU work remain outside the sum. For a 480 × 270 video both RGB
variants still produced PNG crops due to the byte thresholds. Their shared
memory reply medians were 11.61 and 11.58 ms, yet the input medians were
29.48 and 50.41 ms. Sampling at the same phase of a video can skew a short
run. A separate experiment varies the interval and records arrival time.

## Early cancellation under load

In the local sender a new frame can cancel a comparison after half the
previous full-frame reply time. A raw frame parses so quickly that this
can leave almost no time to prepare the next one. The immediate fallback
sends a whole PNG. We replayed 24 frames in four rotating runs using
shared memory. Packed changes the addition, recycled also returns the
RGB allocation to the Worker, patient adds a 22 ms minimum before
cancellation. Viewport movement still cancels immediately.

| Film | Mixedrgb | Packed | Recycled | Patient |
|---|---:|---:|---:|---:|
| [60 Hz](data/kitty/pool60.jsonl), outputs | 17 | 20 | 18.5 | 24 |
| 60 Hz, median reply ms | 24.55 | 10.56 | 28.14 | 10.33 |
| [90 Hz](data/kitty/pool90.jsonl), outputs | 9 | 14.5 | 11.5 | 19.5 |
| 90 Hz, median reply ms | 29.36 | 13.46 | 21.59 | 11.19 |

Buffer reuse alone did not consistently help. Dropped frames have no
reply time, so read both rows together. The film runs first with a cold
Worker. [Readback](data/kitty/pool10.jsonl) ran separately at 10 Hz.

A [48-frame follow-up](data/kitty/budget60.jsonl) counts cancellations
directly. Each cell shows median outputs / cancellations over four runs.
Rolling uses twice a smoothed comparison duration bounded to 6–40 ms.
The fixed minimums apply only when a newer frame arrives.

| Film | Recycled | 22 ms | Rolling | 80 ms |
|---|---:|---:|---:|---:|
| 60 Hz | 40.5 / 4.5 | 48 / 0 | 48 / 0 | 48 / 0 |
| [90 Hz](data/kitty/budget90.jsonl) | 17 / 10 | 42 / 1 | 42 / 1 | 45 / 0 |
| [120 Hz](data/kitty/budget120.jsonl) | 13 / 7 | 36 / 0 | 31 / 1 | 34 / 0 |

At 120 Hz the 22 ms floor sent 36 updates and used 460 ms of combined
CPU against 13 updates and 514 ms for recycled. The queue can still
replace pending frames during a comparison. The best floor varied with
load. These rates stress the queue beyond the live video cadence.

## The cost of a larger video crop

[Staggered pointer moves](data/kitty/area-stagger.jsonl) separate time
until Chrome delivers an image carrying the change from time until kitty
parses it. We ran four rotations with shared memory. Wide allows 512 KiB
and wider allows 768 KiB for RGB crops. Both relax the compressed-size
budget. The rows below compare independent medians with the baseline.

| Live scene and variant | Arrival ms | Input to reply ms | Combined CPU ms | Payload KiB |
|---|---:|---:|---:|---:|
| 1280 × 720 mixedrgb | 50.19 → 51.05 | 86.24 → 62.75 | 2,848 → 1,266 | 83,156 → 213,300 |
| 480 × 270 wide | 23.52 → 24.78 | 38.95 → 28.50 | 1,307 → 432 | 18,068 → 30,357 |
| 640 × 342 wide | 25.25 → 24.91 | 42.25 → 42.01 | 1,458 → 1,488 | 28,689 → 25,860 |
| 640 × 342 wider | 25.25 → 26.19 | 42.25 → 33.86 | 1,458 → 727 | 28,689 → 49,096 |

An early readback run failed in the parser harness. The exact failure
was not isolated. The harness now stops capture and drains outstanding
replies before releasing shared memory. A [new readback run](data/kitty/area-verified.jsonl)
passed for all 592 measured outputs across the two smaller sizes.
Verification changes queue pressure and is excluded from timing.
A [second pass](data/kitty/area-repeat.jsonl) with staggered moves and
copied marker prefixes verified another 1,200 measured outputs.

## Does measurement change the result?

The timing harness originally indexed eight recent frames by their entire
Base64 strings and retained a short slice for each marker. The lean variant
keeps eight records in an array and copies the 512-character prefixes.
In [four runs each](data/kitty/tracking.jsonl), film input latency went
from 92.21 to 60.59 ms with the original harness and 88.68 to 63.10 ms
with the lean one. Combined CPU fell from 2,871 to 1,318 ms and from
2,861 to 1,332 ms respectively. The broad result survived both methods.
[Separate V8 samples](data/kitty/tracking-samples.jsonl) showed few samples
in the callback itself. A single profile per condition and end-to-start
heap differences do not establish peak retention.

## Recompressing the restored pixels

Kitty can also receive the restored RGB with zlib compression (o=z).
The [shared memory control](data/kitty/zip.jsonl) compares full frames only,
using the same eight images in rotating batches. Each cell gives ms/frame
and KiB/frame. [Readback](data/kitty/zip-check.jsonl) verified 160 images.

| Scene | PNG | RGB | RGB level 1 | RGB level 1 with RLE |
|---|---:|---:|---:|---:|
| Animation | 11.79 / 29.5 | 2.78 / 2,700 | 8.97 / 34.4 | 40.36 / 963.7 |
| Platform | 11.73 / 21.6 | 2.99 / 2,700 | 8.69 / 29.0 | 39.59 / 883.8 |
| Article | 17.18 / 410.5 | 4.77 / 2,700 | 19.60 / 386.0 | 22.11 / 525.6 |
| Film | 29.61 / 979.5 | 10.60 / 2,700 | 70.03 / 1,812.2 | 56.31 / 2,538.4 |

A long run of identical pixels can still alternate three different
channel values. Byte-level RLE performed poorly on the flat scenes.
The extra cost of compressing film outweighed all savings in parsing.

## A one-pixel shift

A 640 × 360 video exactly fills a quarter of the screen. Move it one
pixel right and down and its 10 × 18 cell bounds grow to 650 × 378.
A blinking pixel far from the aligned video also tips it over the 25%
limit. In [24-frame replay](data/kitty/panels.jsonl), wider sent 23 crops
when aligned and zero in both other cases. Raising the limit to 75%
recovered 23 updates with the blink and only 18 with the offset.

The [classifier audit](data/kitty/panel-probe.jsonl) counts matches in two
channels against the adjacent pixel in filtered rows. At 32 matches out of
128, the classifier stops treating a crop as dense. The aligned video
scored 15–31. In the offset case exactly five frames reached 32. The
960 × 540 video scored 36–57, rejecting all 23 changes.

For [the next trial](data/kitty/relative.jsonl) we asked what would happen
on rejection. If the sender will transfer an entire RGB image, a smaller
RGB rectangle already saves bytes. Relative skips this density requirement
above the original area limit for these inputs. Lanesrgb also restores
four bytes at once inside each crop. Four runs at 30 Hz with shared memory.

| Video | Crops, cutoff 32 → relative | KiB, cutoff 32 → relative | Median reply ms, cutoff 32 / relative / lanesrgb |
|---|---:|---:|---:|
| Offset | 18 → 23 | 27,121 → 17,220 | 11.65 / 11.00 / 12.19 |
| 800 × 450 | 6 → 23 | 52,972 → 25,002 | 11.78 / 11.88 / 11.21 |
| 960 × 540 | 0 → 23 | 62,864 → 35,695 | 13.01 / 13.53 / 12.67 |

Raising the cutoff to 64 also recovered all 23 updates on these clips.
The byte savings are clearer than the timing differences. Separate
[area](data/kitty/panels-check.jsonl) and [classifier](data/kitty/relative-check.jsonl)
runs verified the reconstructed pixels.

## Doubling device scale

The [2560 × 1440 control](data/kitty/retina-raw.jsonl) used a 1280 × 720
CSS viewport. With shared memory the film took 97.00 ms/frame as PNG and
32.15 ms as RGB. Each RGB image occupies 10,800 KiB. The original film
PNGs exceeded the sender's 2 MiB limit for transferring decoded Base64
to the Worker. Mixedrgb could no longer return the raw full frame.

The [15 Hz replay](data/kitty/retina-paced.jsonl) used the normal queue,
24 inputs and four rotations. Large allows the Worker to return RGB after
receiving a string. Handoff raises the decoded input limit to 9 MiB.
Both also relax the crop budget. The two full-frame paths have similar
reply times. This test does not measure input-thread stalls.

| Film | Outputs | Median reply ms | Node CPU ms | Combined CPU ms | Payload MiB |
|---|---:|---:|---:|---:|---:|
| Base | 16 | 133.77 | 171 | 1,733 | 44.2 |
| Mixedrgb | 16 | 132.01 | 165 | 1,722 | 44.2 |
| Large | 24 | 34.39 | 870 | 1,014 | 245.2 |
| Handoff | 24 | 33.88 | 844 | 987 | 245.2 |

Small video stayed at 28.50 ms for base and large. Animation has only
12 distinct states. Its payload grew from 596 to 11,316 KiB for large,
while combined CPU rose from 533 to 560 ms. A single full RGB fallback
can dominate the bytes for a compact animation. [Control](data/kitty/retina-check.jsonl)
and [queue](data/kitty/retina-verified.jsonl) readback used separate runs.

## What the Worker profiles show

For 69 forced 960 × 540 crops the scalar and four-byte loops recorded
434 → 188 self samples in crop on Node 24 and 423 → 197 on Node 26.
The zlib writeSync counts were 1,062 → 1,063 and 942 → 949 respectively.
The [Node 24](data/kitty/panel-v24/) and [Node 26](data/kitty/panel-v26/)
profiles use 250 µs sampling. Node 24 attributed many samples to an
unnamed function for the scalar offset and wide runs. Avoid interpreting
that missing name as a faster comparison. The full queue measurements
above also include inflation, file or shared memory writes and the parser.

## A size test before decoding

Choose compressed RGB only for small PNGs. With a [new set of 13 scenes](data/kitty/size-gates.jsonl)
we added the per-scene median times for one full frame of each type.
This weights synthetic scenes equally. The original PNG, always recompress,
64 KiB cutoff and 160 KiB cutoff took 187.96, 189.53, 173.28 and 169.07 ms
respectively. At 160 KiB payload rose from 2,537 to 2,565 KiB.
[Separate readback](data/kitty/density-checked.jsonl) verified all four modes.

| Example | PNG ms | RGB level 1 ms | PNG KiB | RGB level 1 KiB |
|---|---:|---:|---:|---:|
| Horizontal bands | 11.62 | 8.25 | 17.5 | 13.5 |
| Vertical bands | 11.50 | 8.47 | 16.8 | 27.2 |
| Colored tiles | 11.84 | 9.82 | 33.2 | 73.1 |
| 24 text lines | 14.64 | 14.00 | 252.7 | 188.9 |
| 512 px photo | 15.35 | 19.48 | 256.5 | 395.4 |

Nearly identical source sizes can hide opposite outcomes in both
dimensions. A fast size check can protect against a costly film encode
while missing the smaller win on a text page.

## Does a prefix tell us enough?

We inflated up to 2 KiB of the first IDAT chunk to look for similar
channel deltas and horizontal runs. The first row often captured only
the white background. Excluding it gave usable signals in the development
set. A prefix with no usable pixels can still cost time. For a photo
near the bottom, [2 KiB expanded to 268,870 bytes](data/kitty/unseen-prefix.jsonl)
and the probe took a median 234 µs. The speed tests include this work
and a second inflate if recompression was selected.

| Equally weighted set | PNG ms / KiB | 160 KiB rule ms / KiB | Prefix ms / KiB |
|---|---:|---:|---:|
| [13 development scenes](data/kitty/density-probe.jsonl) | 187.66 / 2,537 | 169.47 / 2,565 | 176.75 / 2,425 |
| [8 new scenes](data/kitty/unseen-probe.jsonl) | 109.56 / 1,259 | 102.55 / 1,287 | 112.16 / 1,334 |

The prefix rule regressed on the new scenes. With text above a photo
it chose to recompress (15.28 → 18.37 ms and 262 → 357 KiB). Reversing
the layout left the PNG alone. It also missed the win on colored text.
The prefix only selected an encoding. [Original](data/kitty/density-probe-checked.jsonl)
and [new](data/kitty/unseen-probe-checked.jsonl) scene checks compared
the entire decoded image.

## Inline control

For [inline transfer](data/kitty/wire.jsonl) the command bytes include
Base64, chunk headers, positioning and deletion. The measured time also
includes a local JSON pipe to the parser. No SSH link or PTY was involved.
The [readback](data/kitty/wire-check.jsonl) covered seven scenes.

| Scene | PNG → compressed RGB ms | Command KiB |
|---|---:|---:|
| 24 lines | 15.37 → 14.54 | 337.8 → 252.5 |
| 512 px photo | 15.96 → 21.07 | 342.8 → 528.4 |
| Horizontal bands | 11.05 → 7.82 | 23.5 → 18.1 |
| Vertical bands | 11.15 → 8.37 | 22.6 → 36.4 |

## Avoiding the expensive fallback

A separate 24 Hz test kept compact PNGs intact on a comparison miss.
Thin requires 256 KiB of Base64 for full RGB. Screen requires 0.1 PNG
bytes per device pixel. Both avoided the large fallback in these cases.
The table compares large with thin over four runs.

| Scene | Payload KiB | Median reply ms |
|---|---:|---:|
| [720p animation](data/kitty/sparse-frames.jsonl) | 2,935 → 265 | 27.80 → 28.05 |
| 720p platform | 5,875 → 518 | 15.86 → 15.99 |
| [1440p animation](data/kitty/sparse-retina.jsonl) | 11,424 → 705 | 36.25 → 44.12 |

Preserving the smaller payload cost more latency at the higher scale.
Timing and readback were separate at [720p](data/kitty/sparse-frames-check.jsonl)
and [1440p](data/kitty/sparse-retina-check.jsonl).

## How much time does Base64 take on the input thread?

For 2560 × 1440 film the [Node 26 microbenchmark](data/kitty/base64-v26.jsonl)
took 0.341 ms with Buffer.write and 0.341 ms with setFromBase64 into the
same allocation. Allocating a new Buffer took 0.403 ms, a new Uint8Array
0.436 ms. [Node 24](data/kitty/base64-v24.jsonl) took 0.298 ms with
Buffer.write and 0.353 ms for a new Buffer. The two typed methods were
unavailable in the tested Node 24 build.

In the sender the large variant sends the Base64 string to the Worker,
handoff writes to a transferable Buffer on the input thread and typed
uses setFromBase64 there. The timer column is the observed p99 gap for
a 2 ms timer. The synchronous column ends as soon as sendFrame returns.
The parser column ends at the receiver reply. All paths sent 24 frames.

| Shared memory, film at 15 Hz | Synchronous p95 ms | Timer p99 ms | Median reply ms |
|---|---:|---:|---:|
| [Node 24](data/kitty/pulse15.jsonl) large | 0.79 | 3.29 | 34.63 |
| Node 24 handoff | 0.79 | 3.29 | 33.54 |
| [Node 26](data/kitty/typed15.jsonl) large | 0.57 | 3.28 | 34.41 |
| Node 26 handoff | 0.66 | 3.43 | 33.73 |
| Node 26 typed | 0.65 | 3.25 | 33.70 |

At 30 Hz only 10 of 24 film updates went out with both [Node 24](data/kitty/pulse30.jsonl)
variants and 9–10 with [Node 26](data/kitty/typed30.jsonl). The synchronous
median then includes many cheap returns after queuing a frame. Changing
the decoder alone did not restore throughput. [Node 26 readback](data/kitty/typed-check.jsonl)
used a lower input rate.

## Retrying after a larger result

Instead of predicting content from the top, the sender can try compressed
RGB and observe its size. On expansion the trial sends the original PNG,
then skips three or seven attempts unless the incoming size changes by
more than 10%. Each group starts without history. These are sums of
per-scene medians and payloads for one frame from each scene.

| Set | PNG ms / KiB | 160 KiB rule | Skip 3 | Skip 7 |
|---|---:|---:|---:|---:|
| [Development](data/kitty/density-feedback.jsonl) | 188.93 / 2,537 | 170.73 / 2,565 | 183.75 / 2,425 | 180.27 / 2,425 |
| [Additional scenes](data/kitty/unseen-feedback.jsonl) | 110.41 / 1,259 | 103.70 / 1,287 | 114.10 / 1,181 | 109.61 / 1,181 |
| [Mid-batch change](data/kitty/changes-feedback.jsonl) | 80.20 / 810 | 71.55 / 821 | 77.83 / 703 | 80.73 / 747 |

After four photos, four similarly sized text screens appeared. The longer
cooldown missed all four. The shorter one reduced payload from 254.5 to
222.6 KiB per frame but cost 16.05 ms against 15.11 ms. The rejected
trial still pays for inflation, reconstruction and compression.
[Development](data/kitty/density-feedback-check.jsonl),
[additional](data/kitty/unseen-feedback-check.jsonl) and
[transition](data/kitty/changes-feedback-check.jsonl) pixel checks ran
independently.

## Comparison policy or compression?

On [720p animation](data/kitty/compress-frames.jsonl), allowing retries
and recompressing a full miss only when the result fit the original PNG
budget gave 27.52 → 21.59 ms. The same policy hurt platform motion
(14.81 → 17.11 ms). [At 1440p](data/kitty/compress-retina.jsonl),
animation fell from 45.38 to 21.50 ms. We changed two things at once.
[720p](data/kitty/compress-frames-check.jsonl) and
[1440p](data/kitty/compress-retina-check.jsonl) readbacks verified pixels.

To separate them we kept the original PNG encoder and retried comparisons
on small changes. Eager always tries. Grace gives a successful comparison
two more chances. Compact adds RGB and accepts recompression up to 1.5×
the original PNG. The [short run](data/kitty/ablation.jsonl) on animation
already gave 5 → 10 patch updates with grace alone. [Readback](data/kitty/ablation-check.jsonl)
ran separately. The [96-input replay](data/kitty/ablation-long.jsonl)
at 30 Hz repeated each 24-frame clip four times, in four rotations.

| Scene and policy | Inflates | Patches | Combined CPU ms | Reply p50 / p95 ms |
|---|---:|---:|---:|---:|
| Animation, base | 28 | 20 | 1,214 | 22.45 / 39.80 |
| Animation, eager | 48 | 40 | 1,196 | 19.88 / 45.53 |
| Animation, grace | 48 | 40 | 1,190 | 19.91 / 46.40 |
| Animation, compact | 48 | 40 | 1,139 | 20.68 / 34.64 |
| Platform, base | 6 | 0 | 1,322 | 13.22 / 15.49 |
| Platform, eager | 96 | 0 | 1,384 | 13.58 / 14.98 |
| Platform, grace | 6 | 0 | 1,333 | 13.22 / 14.95 |
| Platform, compact | 96 | 0 | 1,326 | 13.15 / 14.29 |

Grace kept both desirable counts. Animation p95 still worsened. The
number of successful comparisons alone cannot settle the choice.

## A larger image needs more time

On 1440p film we repeated the cancellation experiment with a 9 MiB input
buffer cap. Each cell gives median output count out of 24 and median
reply time in ms across four runs. No minimum delays a finished comparison.

| Arrival rate | Original deadline | 22 ms minimum | 50 ms minimum | 80 ms minimum |
|---|---:|---:|---:|---:|
| [24 Hz](data/kitty/deadline24.jsonl) | 16 / 58.99 | 17 / 58.99 | 23 / 31.59 | 23 / 31.55 |
| [30 Hz](data/kitty/deadline30.jsonl) | 11 / 87.92 | 18 / 56.51 | 21.5 / 39.90 | 21.5 / 50.86 |
| [45 Hz](data/kitty/deadline45.jsonl) | 8 / 94.06 | 7 / 95.25 | 15 / 43.66 | 14.5 / 44.52 |

## Reusing work before the restart point

An exact match through a DEFLATE block boundary allows the Worker to
resume inflation there. Keep the compressed base only after a crop below
the top quarter, then build an index after confirming a long prefix.
One spare buffer can retain the verified bytes. If the restart point
moves forward, restore the intervening bytes from the base. Skip the
complete 16-row groups already proven equal. Every suffix still requires
inflation, so this reduces work per call without changing the call count.

We moved the same small square vertically. Values are median ms per
comparison across eight batches, including the seed cost divided over
23 comparisons.

| Position | Current | Restart | + reuse output | + skip equal rows |
|---|---:|---:|---:|---:|
| [Node 24](data/kitty/reuse-tiles24.jsonl) y=40 | 1.778 | 1.776 | 1.784 | 1.790 |
| y=250 | 2.266 | 1.898 | 1.739 | 1.720 |
| y=580 | 2.244 | 1.189 | 1.138 | 1.098 |
| [Node 26](data/kitty/reuse-tiles26.jsonl) y=40 | 1.527 | 1.539 | 1.542 | 1.538 |
| y=250 | 1.900 | 1.656 | 1.523 | 1.631 |
| y=580 | 1.988 | 1.248 | 1.248 | 1.133 |

[Alternating prefix lengths](data/kitty/reuse-check.jsonl) gave 20
byte-exact restarts and three misses. With one ad we measured 2.287 →
1.517 ms on [Node 24](data/kitty/reuse-scenes24.jsonl) and 2.002 →
1.683 ms on [Node 26](data/kitty/reuse-scenes26.jsonl). The differences
on film and gallery were below 0.5%.

[Including the queue and kitty at 24 Hz](data/kitty/reuse-paced.jsonl),
one ad went from 11.76 to 8.56 ms median reply and 340 to 304 ms combined
CPU. Restart alone gave 5.91 ms and 236 ms. The ranking of the additional
optimizations did not carry over. With two ads the median went from 14.46
to 14.03 ms, combined CPU from 429 to 440 ms and p95 from 17.83 to
20.60 ms. Both sent 24 frames with 21 restarts. Separate paced trials
from continuous Worker calls when interpreting these results.

## Where to decode during scrolling

We [replayed identical PNGs at 30 Hz](data/kitty/moved-replay.jsonl)
with synthetic movement flags. Current behavior passes PNGs through on
movement. The viewport prototype also skips pixel comparison but converts
large frames to RGB in the Worker. Each cell compares current → viewport
over four runs. All sent 24 frames. A [separate slower replay](data/kitty/moved-verified.jsonl)
checked pixels.

| Scene | Reply p50 ms | Combined CPU ms | Payload KiB | Worker inflations |
|---|---:|---:|---:|---:|
| Article scroll | 15.52 → 11.77 | 386 → 299 | 7,672 → 62,510 | 0 → 24 |
| Pan | 27.53 → 12.99 | 673 → 347 | 21,876 → 63,011 | 0 → 24 |
| Feed scrolling for the first half | 20.42 → 13.35 | 507 → 414 | 10,535 → 35,251 | 13 → 24 |

For the article, sender CPU rose from 9 to 247 ms while receiver CPU fell
from 377 to 52 ms. This depends on the terminal's PNG decoder. Shared
memory also has to carry the larger payload.

## Combining the changes across 21 scenes

We supplied 24 frames per scene at 720p and 24 Hz for [14 original scenes](data/kitty/blend-frames.jsonl)
and [seven more](data/kitty/blend-holdout.jsonl), rotating order over three runs.
Blend allows full RGB from 256 KiB of Base64 and dense RGB crops up to
1 MiB. It skips comparison during viewport movement, retries after small
successful crops and waits at least 22 ms to cancel a comparison, or
50 ms above 2 MiB. Indexed adds restart, output reuse and skipping verified rows.

| Method | Outputs | Worker inflations | Sender CPU s | Parser CPU s | Combined CPU s | Payload MiB | Reply p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Current | 473 | 318 | 3.29 | 5.27 | 8.56 | 133.7 | 16.87 / 32.78 |
| Blend | 474 | 454 | 4.95 | 1.41 | 6.36 | 405.1 | 11.46 / 19.09 |
| Indexed | 472 | 452 | 4.75 | 1.40 | 6.13 | 405.0 | 10.86 / 18.13 |

[Per-run results and totals](data/kitty/blend.json) sum resources and
counts per rotation and average scene percentiles with equal weight,
then take each column's median. Component medians need not add up.
Only sent frames have reply times. Article and animation accounted for
30 duplicate inputs among 504. Pixel checks at 12 Hz matched all 474
outputs per method over the [first group](data/kitty/blend-frames-check.jsonl)
and [second group](data/kitty/blend-holdout-check.jsonl).

- Indexed reduced median p50 in 18 scenes, including 16 wins in all three
  rotations. HUD, platform and sprite regressed. Sprite used 85 → 113 ms
  combined CPU.
- The same 350 × 180 video near the bottom went from 12.40 to 6.72 ms,
  near the middle from 14.58 to 8.17 ms. Both restarted 21 times in
  the pixel check. Video at the top and video with a separate moving
  indicator at the top had zero restarts.
- A few stalls affect p95. The current version recorded 193 ms on gradient
  and 202 ms on animation. Indexed saw 142 ms on two ads. Taking median
  p95 per scene first and then averaging gives 24.24, 18.70 and 17.55 ms
  respectively. The cause of the stalls remains open.
- Local kitty used less combined CPU despite more Worker inflations.
  Payload more than tripled. This test does not establish the same
  tradeoff for other terminals or SSH.

## Removing a measurement-induced paint

The [first wheel test](data/kitty/scroll-live.jsonl) recolored a fixed
element on scroll. In a [control](data/kitty/stripe-live.jsonl) we drew
a stripe on the document in advance, changing color every 100 px.
The first pixel identifies the offset. For each of 24 wheel events sent
to Chrome, we waited for the first kitty reply at or beyond that position.
Separate 8 Hz runs verified the [fixed marker](data/kitty/scroll-verified.jsonl)
and [stripe](data/kitty/stripe-verified.jsonl) pixels.

For the article with photos at 24 Hz the current version received a
median of 50 frame callbacks with 24 movement flags in both tests.
Removing the fixed marker cut outputs from 48 to 25, patches from 24
to one and Worker inflations from 48 to two. The callbacks remained.
The fixed marker measured both scrolling and a small follow-up paint.

| Prepainted document | Input to frame ms | Input to reply ms | Combined CPU ms | Outputs |
|---|---:|---:|---:|---:|
| Article 24 Hz | 61.45 → 59.53 | 82.42 → 66.15 | 647 → 317 | 25 → 25 |
| Photos 24 Hz | 75.41 → 74.99 | 118.73 → 88.32 | 1,262 → 717 | 29 → 26.5 |
| Article [45 Hz](data/kitty/stripe-stress.jsonl) | 64.84 → 64.88 | 86.58 → 71.16 | 666 → 344 | 25 → 25 |
| Photos 45 Hz | 95.76 → 81.12 | 140.03 → 94.52 | 1,192 → 738 | 28 → 32 |

Current → viewport, medians over four runs. With photos at 24 Hz the
difference in time until frame arrival was under 1 ms. Most of the gain
came later. Input to reply excludes actual terminal display.

## Estimating payload before RGB conversion

The first 32 Base64 characters contain both PNG dimensions. Full RGB
requires width × height × 3 bytes. We allowed it up to four or six times
the estimated PNG size. Stationary frames can still take the normal
comparison path. Neither cap applies to individual crops or total traffic.

[Four rotations](data/kitty/ratio.json) across [eight scenes at 30 Hz](data/kitty/ratio-paced.jsonl)
with [separate 12 Hz verification](data/kitty/ratio-check.jsonl).

| Method | Outputs | Worker inflations | Payload MiB | Combined CPU s | Reply p50 ms |
|---|---:|---:|---:|---:|---:|
| Current | 174 | 74 | 83.9 | 3.62 | 18.56 |
| Blend | 173 | 174 | 281.3 | 2.22 | 10.14 |
| Up to 4× | 173.5 | 135 | 206.5 | 2.58 | 12.62 |
| Up to 6× | 174 | 150 | 232.3 | 2.40 | 10.89 |

At 6× article scrolling went from 24 to zero inflations. Reply time went
from 9.02 to 15.75 ms, close to the current 15.72 ms. Feed took 11.33 ms
at 6× and 21.05 ms at 4×. Skipping inflation during movement at 4× also
reduced patches after movement stopped.

The [live Chrome article at 24 Hz](data/kitty/ratio-live.jsonl) had a
different proportion of photos. In order of current, blend, 4× and 6×,
input to reply took 83.28, 67.03, 83.02 and 67.50 ms. Only the 4×
candidate matched current traffic of 13.56 MiB. With the photo strip
we measured 125.28, 88.25, 88.14 and 89.46 ms. An article label alone
cannot make this decision. The compression threshold depends on the
relative value of payload and latency.

## Should tiny crops also travel as RGB?

For small crops up to 16 KiB, micro tries RGB and microZip tries a
level-zero PNG when the byte budget allows. We [checked pixels](data/kitty/micro-check.jsonl)
separately and repeated the 24-frame input three times in succession.
These are medians across four rotations for the sprite.

| Test | Method | Reply p50 / p95 ms | Combined CPU ms | Payload KiB |
|---|---|---:|---:|---:|
| [Isolated 24 Hz](data/kitty/micro-alone.jsonl) | Current | 3.03 / 5.86 | 333 | 83 |
| | Blend | 3.03 / 5.08 | 353 | 83 |
| | Micro | 2.76 / 4.89 | 334 | 612 |
| | MicroZip | 3.12 / 5.28 | 345 | 146 |
| [Four scenes at 60 Hz](data/kitty/micro-paced.jsonl) | Current | 2.65 / 3.79 | 235 | 40 |
| | Blend | 2.69 / 5.43 | 286 | 40 |
| | Micro | 2.46 / 4.01 | 238 | 593 |
| | MicroZip | 2.58 / 4.41 | 267 | 77 |

All sent 72 frames. At 60 Hz micro reduced parser CPU from 51 to 33 ms
while sender CPU grew from 184 to 204 ms, nearly canceling the savings.
The isolated and mixed runs have different arrival rates and Worker
warmup histories. They sent 69 and 71 patches respectively.

## Writing into the retired base

Once a full update is certain, the old base can be discarded. Borrow
writes RGB there and keeps the current filtered pixels as the next base.
View does the same with DataView reads and writes on the output side.
In [720p verification](data/kitty/borrow-check.jsonl) both reused buffers
23 times each for film and pan, 12 times for feed and never for the ad.
[Row tests](data/kitty/borrow-rows.jsonl) checked tails, offsets and writes
outside the destination.

| Film | Blend | Borrow | View |
|---|---:|---:|---:|
| [720p at 30 Hz](data/kitty/borrow-paced.jsonl) median reply ms | 12.29 | 12.47 | 12.84 |
| Combined CPU ms | 368 | 362 | 372 |
| [1440p at 24 Hz](data/kitty/borrow-retina.jsonl) median reply ms | 35.92 | 34.50 | 49.91 |
| Combined CPU ms | 1,031 | 1,005 | 1,103 |

Six rotations gave a median 24 outputs at 720p and 23 at 1440p. Borrow
beat blend on median reply in two rotations at 720p and all six at 1440p.
Both widths divide evenly into four-byte groups.

## What costs time on a restart?

With one ad, inflation accounted for 463 of 547 [baseline samples](data/kitty/reuse-prof-base.jsonl).
[Restart and row skipping](data/kitty/ad-skip.cpuprofile) reduced this
to 237 of 458. Building the index took 60 samples and Adler-32 alone took
62. With [two ads](data/kitty/ads-skip.cpuprofile) crop compression took
250 of 763 samples. For [full-screen film](data/kitty/film-skip.cpuprofile)
inflation accounted for 1,838 of 1,926. The Worker received forced
comparisons throughout, bypassing normal cooldowns.

We grouped four bytes at a time with a modulus every 2,048 bytes.
For restart points in the second half we derived the prefix checksum
from the validated base's zlib trailer and the shorter suffix. This
reduces rereading of the base. The compressed input match and zlib
verification of the restored suffix remain in place.

| y=580 | Original loop | Four bytes | + choose shorter side |
|---|---:|---:|---:|
| [Node 24 checksum](data/kitty/sums-24.jsonl) ms | 1.825 | 1.375 | 0.646 |
| [Node 26 checksum](data/kitty/sums-26.jsonl) ms | 4.366 | 1.334 | 0.635 |
| [Node 24 Worker round trip](data/kitty/sums-tiles24.jsonl) ms | 1.154 | 1.128 | 1.101 |
| [Node 26 Worker round trip](data/kitty/sums-tiles26.jsonl) ms | 1.194 | 1.051 | 1.008 |

One base serves 23 comparisons. The standalone speedup applies only
to setup. With one ad the round trip went from 1.553 to 1.598 ms on
[Node 24](data/kitty/sums-worker24.jsonl) and 1.672 to 1.493 ms on
[Node 26](data/kitty/sums-worker26.jsonl). Position and Node version matter.

## Index construction across V8 versions

The [alternate parser](../../scripts/v8/fast-index.mjs) counts code
lengths before building a lookup table. A 256-entry table reverses bits.
Distance entries include the number of extra bits to skip. This is a
lab parser for trusted images already decoded successfully. It agreed
with the original on 9,520 pairs of bit offsets and output lengths in
679 checks. We also verified [moving restart points](data/kitty/index-check.jsonl)
and pixels on 621 frames.

| One ad | Original index | Alternate index |
|---|---:|---:|
| [Node 24 full index ms](data/kitty/index-24.jsonl) | 4.812 | 4.592 |
| [Node 24 Worker round trip ms](data/kitty/index-worker24.jsonl) | 1.665 | 1.688 |
| [Node 26 full index ms](data/kitty/index-26.jsonl) | 4.719 | 4.484 |
| [Node 26 Worker round trip ms](data/kitty/index-worker26.jsonl) | 1.682 | 1.567 |

The Worker indexes just the matching prefix. This is less work than
the full index microbenchmark. Changing both checksum and index reduced
checksum leaf samples on the ad from [64/458](data/kitty/sums-prof-skip24.jsonl)
to [16/431](data/kitty/sums-prof-both24.jsonl) on Node 24 and from
[100/528](data/kitty/sums-prof-skip26.jsonl) to [11/370](data/kitty/sums-prof-both26.jsonl)
on Node 26. See the [Node 24](data/kitty/ad-both24.cpuprofile) and
[Node 26](data/kitty/ad-both26.cpuprofile) V8 profiles. Totals include
idle samples. Inlining can affect attribution, so sample counts alone
do not measure elapsed time savings.

## Cost of the decision

We extracted the dimensions from 32 Base64 characters in 12 batches
of 65,536 decisions. The direct lookup assumes valid Base64 and both
dimensions at most 16,384.

| Fixed resolution, median ns per decision | Allocate Buffer | Reuse Buffer | Match prefix | Direct lookup |
|---|---:|---:|---:|---:|
| [Node 24](data/kitty/header24.jsonl) | 125 | 88 | 85 | 22 |
| [Node 26](data/kitty/header26.jsonl) | 106 | 78 | 82 | 19 |

Switching resolution every frame raised the prefix cache to 299 and
271 ns respectively. Every method stayed under a microsecond. These
measurements alone cannot establish a gain for the sender.

## Following one slow frame

Select a Frame trace experiment and a run in the [offline comparison](explorer.html#en).
The slider compares the same input. Longest reply jumps to the slowest
input across the selected pair. CPU and GC overlap the elapsed intervals
and are excluded from the stacked bars.

We supplied 48 inputs at 24 Hz in three rotations over [five scenes](data/kitty/timeline-frames.jsonl)
and [three more](data/kitty/timeline-holdout.jsonl). Each Worker wrote
timestamps into shared memory. Both threads collected GC notifications.
[Stage summaries](data/kitty/stages.jsonl) pool sent frames within each
scene and method. This instrumented trial is separate from the 21-scene sweep.

| Method | Outputs | At least 33,333 µs | Of those, receiver and reply longest | Film reply p95 ms |
|---|---:|---:|---:|---:|
| Current | 1,076 | 50 | 49 | 47.54 |
| Blend | 1,080 | 16 | 14 | 26.75 |
| Indexed | 1,080 | 14 | 12 | 26.06 |

For the current version with two ads, [run 3, input 30](explorer.html#en/timeline-frames/ads/base/indexed/3/30) took 115.32 ms.
Worker PNG decode took 18.82 ms and comparison and crop generation took
17.41 ms. From output to reply took 78.12 ms, including just 2.20 ms
of parser CPU. Input 31 was never sent. Input 32 spent about 29 ms in
the queue. This trace cannot attribute the stall to PNG inflation, GC
or OS scheduling alone.

## Restarting after the scene changes

Indexed kept the initial seed, so the compressed stream was missing
once a new full frame became the base. Retain saves IDAT on each large
full update. Learn waits for the first successful lower crop, then
borrows that candidate's compressed stream. It verifies the filtered
prefix above the crop against the visible base and limits restart
points to that verified extent.

We spliced eight frames and 16 new inputs to simulate a [cut from film](data/kitty/cut-paced.jsonl)
or [stopping a scroll](data/kitty/settle-paced.jsonl) at 24 Hz.
Values are median reply ms / combined CPU ms over four rotations.
Median outputs were 24 per scene. In separate checks after [film](data/kitty/cut-check.jsonl)
and [scroll](data/kitty/settle-check.jsonl), blend after film sent
143 of 144 frames. Each other case sent 144. All sent frames matched.

| Transition | Indexed | Retain | Learn |
|---|---:|---:|---:|
| Film → one ad | 8.25 / 312 | 6.00 / 317 | 5.93 / 333 |
| Film → video low on page | 10.34 / 330 | 6.92 / 329 | 7.60 / 325 |
| Scroll → one ad | 7.76 / 266 | 6.22 / 284 | 6.42 / 296 |
| Scroll → two ads | 8.00 / 301 | 8.00 / 353 | 8.12 / 352 |
| Scroll → video low on page | 9.56 / 315 | 7.36 / 326 | 7.54 / 313 |
| Scroll → video at top | 8.82 / 250 | 8.99 / 297 | 8.90 / 250 |
| Scroll → text | 7.90 / 227 | 6.07 / 241 | 6.86 / 229 |

For the lower video, ads and text we saw zero, 14 and 13 restarts
respectively across the three methods. All had zero restarts on video at
the top. Waiting for a crop avoided the extra CPU that retain spent on
the upper video. Two ads after scroll showed no benefit.

## V8 object shapes during restart

Stable initializes the prefix cache slot, block list, prefix length and
two checksum slots when creating their objects. With both the new index
and checksum loop, the [Node 24](data/kitty/shape-jit24.jsonl) and
[Node 26](data/kitty/shape-jit26.jsonl) traces each recorded two wrong
map bailouts in compare and one in decode. All three disappeared with
stable. One remained in fastIndex on both versions.

With a single ad, changing only those initializers gave 1.574 → 1.558 ms
for a Worker round trip on [Node 24](data/kitty/shape-worker24.jsonl)
and 1.380 → 1.424 ms on [Node 26](data/kitty/shape-worker26.jsonl).
Eliminating these bailouts did not consistently improve throughput.

## Separating parsing from the surrounding wait

In a [second receiver trace](data/kitty/timeline-parser.jsonl) we timed
the parser call with a monotonic clock in the receiving process. Three
methods, 72 inputs per scene and three rotations yielded 1,619 outputs.
[Across those replies](data/kitty/stages-parser.jsonl), time outside the
parser between output and reply peaked at 1.96 ms, including IPC and
the harness. Two ads peaked at 21.78 ms total reply time. The earlier
115 ms stall did not recur and remains unexplained.

On full-screen film, parser wall time p95 fell from 30.34 ms to 0.84 ms
with indexed. On animation it moved from 33.54 to 34.12 ms. The full
RGB size threshold excludes these small animation inputs.

## The same input slowed down after different data

In the [interactive experiment](explorer.html#en/sums), switch Node
versions and grouping. We timed Adler-32 on the same 1,876,467 bytes
of image A before and after an equal length of all-255 bytes. Each
interval had a separate function. The following medians in ms cover
16 batches per condition. Every checksum matched the reference.

| Node and modulus interval | A | All 255 | A again | A after starting a fresh process on all 255 |
|---|---:|---:|---:|---:|
| [24](data/kitty/bounds24.jsonl) 3,852 B | 1.62 | 1.64 | 1.64 | [1.61](data/kitty/bounds-reverse24.jsonl) |
| 24 4,096 B | 1.63 | 1.81 | 1.84 | 1.83 |
| [26](data/kitty/bounds26.jsonl) 3,852 B | 1.63 | 1.64 | 1.64 | [1.62](data/kitty/bounds-reverse26.jsonl) |
| 26 4,096 B | 1.64 | 4.35 | 4.39 | 4.49 |

In the scalar loop each accumulator is at most 65,520 after reduction.
For the next n bytes the second accumulator is bounded by
`65520 × (n + 1) + 255 × n × (n + 1) / 2`. That upper bound fits
in a signed 32-bit integer through 3,854 bytes. We tested multiples
of four on both sides, 3,852 and 3,856.

On [Node 24](data/kitty/bounds-jit24.jsonl) and [Node 26](data/kitty/bounds-jit26.jsonl)
the all-255 input triggered overflow bailouts at 3,856 and 4,096,
with resume offsets 48 and 49 respectively. Other sites also recorded
overflow, so the reason alone cannot identify the loop. At 3,856,
Node 26 went from 1.63 to 4.38 ms on A after all 255. The numeric
result remained correct as V8 left specialized integer code. These
timings isolate the loop and cannot predict whole-frame speedups.

## Restricting index preparation after scrolling

In [six scenes after scrolling](data/kitty/recover-paced.jsonl), lower
required changes to start in the lower half. VideoCrop required one RGB
crop below the first quarter. Neither had access to page names or video
elements. Indexed → videoCrop, medians over four rotations at 24 Hz.
Median outputs were 24 per scene.

| Moving content | Restarts | Reply p50 ms | Combined CPU ms |
|---|---:|---:|---:|
| One ad | 0 → 0 | 7.80 → 7.98 | 261 → 265 |
| Middle video | 0 → 13 | 10.16 → 7.88 | 255 → 278 |
| Lower video | 0 → 13 | 9.85 → 7.23 | 309 → 292 |
| Upper video | 0 → 0 | 8.79 → 8.81 | 247 → 236 |

Both metrics improved for lower video. Middle video cost more CPU and
the lower-half test prevented all restarts there. Learn used 294 ms of
CPU on one ad. Restricting eligibility removed both the cost and the gain.

[At 12 Hz](data/kitty/recover-check.jsonl) indexed missed one middle
video output. We repeated the [film cut](data/kitty/cut-lockstep.jsonl)
and [six post-scroll scenes](data/kitty/recover-lockstep.jsonl) waiting
for pixel verification after every input. All 1,152 outputs matched
across two trials, four methods, six scenes and 24 inputs. These checks
are excluded from timing.

## The first element of an empty array

Verbose deoptimization traces located the fastIndex wrong map at
[line 92](../../scripts/v8/fast-index.mjs#L92) on both Node versions,
with an empty array in the frame. We created an array containing null
and set its length to zero before use to establish object elements.
The bailout disappeared on [Node 24](data/kitty/objects-jit24.jsonl)
and [Node 26](data/kitty/objects-jit26.jsonl).

With [two ads on Node 26](data/kitty/objects-worker26.jsonl) the two
medians were 4.314 → 3.963 ms. Yet the new version won just one of
eight matched batches and the median paired change was a 2.4% slowdown.
Both slowed in later batches at different times. The [Node 24 run](data/kitty/objects-worker24.jsonl)
had six wins.

We added a second unmodified Worker and ran all six permutations of
the three Workers, eight batches each. Values show median per-pair
savings and wins out of 48. Control compares identical implementations
in separate Workers.

| Workload | Array initializer change | Unmodified control |
|---|---:|---:|
| [Node 24 one ad](data/kitty/repeat24.jsonl) | +0.04% / 25 | +0.14% / 26 |
| Node 24 two ads | −0.10% / 23 | +0.22% / 26 |
| [Node 26 one ad](data/kitty/repeat26.jsonl) | −1.61% / 21 | −0.81% / 23 |
| Node 26 two ads | +1.05% / 31 | +0.05% / 24 |

The two-ad Node 26 case showed positive median savings in all six
orders. This did not extend to the single ad.

## Restoring four rows together

With Up filtering, each restored pixel feeds the pixel below it. Restoring
four rows at the same horizontal position lets the next addition use the
previous result directly. The split path uses typed arrays when the width
is divisible by four and DataView otherwise. The [980 checks](data/kitty/borrow-rows.jsonl)
vary widths and starting offsets.

| Restore 1440 rows, ms | DataView | Split | Four rows | Aligned stores |
|---|---:|---:|---:|---:|
| [Node 24](data/kitty/odd24.jsonl), width 2560 | 7.129 | 4.585 | 3.306 | 7.650 |
| Same, width 2559 | 8.279 | 7.779 | 8.803 | 8.635 |
| [Node 26](data/kitty/odd26.jsonl), width 2560 | 5.981 | 4.476 | 3.386 | 6.965 |
| Same, width 2559 | 5.897 | 6.802 | 6.941 | 6.686 |

For 24 film inputs at [1440p and 24 Hz](data/kitty/strips-retina.jsonl),
reply p50 was 34.88 ms with the previous buffer reuse path, 35.00 with
the width split and 44.36 with four rows. All three sent a median of 23
frames. At [720p and 30 Hz](data/kitty/strips-paced.jsonl) the same
sequence gave 12.29, 12.41 and 12.25 ms.

Repeat the 24 inputs three times in one process. On the [third pass at
15 Hz](data/kitty/warmup.jsonl), four rows reduced comparison including
restoration from 3.90 to 3.37 ms and reply time from 33.48 to 32.64 ms
on Node 24. Node 26 gave 4.00 to 3.06 and 33.11 to 32.02 ms.
At [24 Hz](data/kitty/warmload.jsonl) Node 24 reply time went from 41.96 to
63.53 ms on the first pass and 32.59 to 33.42 on the third. Node 26 gave
56.12 to 52.76 and 33.19 to 31.91 ms. Startup and steady state lead to
different conclusions. The first PNG held up later frames at the receiver
before the new loop had even run.

## Who should inflate the first frame?

The previous prototype sends the first PNG to kitty and also seeds the
Worker with it. Letting the Worker produce RGB for the first frame saves
one PNG decode at the receiver. It also puts Worker startup on the critical
path and writes a larger buffer to shared memory.

| 24 film inputs, Node 24 | First reply ms | Outputs | Reply p50 ms | Combined CPU ms | MiB |
|---|---:|---:|---:|---:|---:|
| [720p at 24 Hz](data/kitty/first-frames.jsonl) | 31.89 → 32.93 | 24 → 24 | 13.48 → 13.66 | 437 → 405 | 61.6 → 63.3 |
| [1440p at 24 Hz](data/kitty/first-retina.jsonl) | 99.24 → 55.08 | 23 → 24 | 37.64 → 33.81 | 1064 → 971 | 234.7 → 253.1 |
| [1440p at 30 Hz](data/kitty/first-30.jsonl) | 100.11 → 55.61 | 20.5 → 23 | 55.06 → 55.22 | 966 → 920 | 208.3 → 242.6 |
| [1440p at 45 Hz](data/kitty/first-45.jsonl) | 100.61 → 55.57 | 9 → 16 | 52.47 → 45.35 | 750 → 615 | 71.6 → 168.8 |

Medians of six rotations. First reply runs from scheduled replay start to
the earliest kitty parser reply. Reply p50 covers sent frames only and can
hide drops. Extending the first comparison budget to 110 ms left median
output counts unchanged on this clip. These local shared memory results
exclude actual display time.

## Choosing the first format by pixel count

Restart the Worker at every scene and rotate the order six times. The
same ad layout gives different results across resolutions.

| Resolution | First reply, PNG → RGB, ms | RGB wins | MiB for 24 frames |
|---|---:|---:|---:|
| [720p](data/kitty/first-low.jsonl) | 19.2 → 26.9 | 0/6 | 0.41 → 2.65 |
| [1080p](data/kitty/first-fhd.jsonl) | 37.6 → 31.5 | 6/6 | 0.70 → 5.95 |
| [1440p](data/kitty/first-mix-retina.jsonl) | 61.3 → 38.1 | 6/6 | 0.97 → 10.58 |

The first prototype declined RGB when overlays from a previous scene
remained visible. That happened on all six small-video starts at 1440p.
The firstClean variant replaces these overlays with the new image.
The firstArea variant also reads 24 PNG header bytes and tries RGB at
1.6 million pixels or above. This is a proposed separator between 720p
and 1080p. It also sets the initial floor to 55 ms, so comparing these
variants measures both changes.

Against a PNG start, firstArea brought [1080p](data/kitty/start-fhd.jsonl)
film from 78.22 to 53.69 ms and small video from 44.87 to 34.25 ms.
At [1440p](data/kitty/start-retina.jsonl) small video went from 66.78 to
37.10 ms. In one 1080p ad trial it took 78 ms to enter the Worker and the
first input was superseded at 83 ms. Timing only the first frame sent
would omit that wait.

For [1440p animation](explorer.html#en/start-retina/animation/borrow/firstArea/1/3),
first reply fell from 74.03 to 46.93 ms while reply p50 rose from
25.69 to 46.12 ms. Both sent 12 of 24 inputs. Treating an intentional
initial full frame as a failed comparison suspended comparisons for
roughly 500 ms. The parser decoded successive large PNGs while the
Worker inflate count fell from 12 to 7.

Each animation image arrives twice. During an outstanding comparison,
a duplicate could inherit the end of the original event. After verifying
identical PNG bytes we rejoined one event in first-fhd and three in
start-retina. The original timing is retained in originalClock. Absolute
first reply times did not change.

## An initial image cannot miss a comparison

The firstSeed variant exempts only the initial RGB output from the
firstArea miss rule. Replay animation alone in a fresh process and
count the PNG area sent to kitty. Each row is a median of six runs
with 24 inputs and 12 outputs. Startup differs from the multi-scene
experiment above.

| Resolution and method | First reply ms | p50 ms | Combined CPU ms | Worker inflates | Parser PNG area in screens | MiB |
|---|---:|---:|---:|---:|---:|---:|
| [1080p](data/kitty/seed-fhd.jsonl), PNG first | 27.52 | 25.51 | 417 | 12 | 3.94 | 0.31 |
| firstArea | 26.04 | 29.29 | 398 | 7 | 6.98 | 6.37 |
| firstSeed | 26.02 | 24.47 | 403 | 12 | 2.94 | 6.19 |
| [1440p](data/kitty/seed-retina.jsonl), PNG first | 46.11 | 28.20 | 454 | 12 | 3.94 | 0.43 |
| firstArea | 30.75 | 42.06 | 523 | 7 | 6.98 | 11.16 |
| firstSeed | 30.78 | 27.70 | 429 | 12 | 2.94 | 10.90 |

[Input three](explorer.html#en/seed-retina/animation/firstArea/firstSeed/1/3)
shows how the first frame affects the next distinct image. Patch outputs
recover from five to ten. At 1080p the first reply gains about 1.5 ms at
the expense of an extra 5.9 MiB.

## The cost of copying a compressed suffix

The inPlace variant rewrites a short region near the restart point and
the trailer during synchronous inflation in the Worker. A finally block
restores both. Across eight bit offsets [193 cases on Node 24](data/kitty/place-check24.jsonl)
and [190 on Node 26](data/kitty/place-check26.jsonl) matched the expected
suffix. Damaging each trailer triggered the expected error. Both paths
left the input and surrounding guard bytes unchanged.

Across [Node 24](data/kitty/place-frames24.jsonl), its [holdouts](data/kitty/place-holdout24.jsonl),
[Node 26](data/kitty/place-frames26.jsonl) and its [holdouts](data/kitty/place-holdout26.jsonl),
median paired savings over eight batches ranged from −0.9% to +0.7%.
Patch bytes matched. Skipping filter checks on verified prefix rows
(checkedRows) and extending the Adler-32 modulus interval from 2048 to
3852 in isolation (interval) also failed to produce consistent gains.

For [two ads on Node 26](data/kitty/place-prof-stable26/ads.cpuprofile),
284 of 700 samples were in inflation and 258 in recompression.
With [inPlace](data/kitty/place-prof-inPlace26/ads.cpuprofile) these were
282 and 257 of 687. The difference is too small to isolate copy savings.
This test forces PNG crops in the Worker and excludes RGB selection.

## Counting PNG volume at both ends across 21 scenes

Replay [14 original scenes](data/kitty/count-frames.jsonl) and [seven
holdouts](data/kitty/count-holdout.jsonl) once per method at 24 Hz.
Each sent 474 frames for 504 inputs. Divide actual Worker inflate output
by the filtered image size, subtracting the reused prefix on restart.
At the terminal, sum the cell areas of PNGs actually sent as a fraction of
the screen. This measure excludes RGB transfers, copies and rendering.
It does not predict CPU time.

| Method | Worker calls | Worker screens | PNGs sent | Parser screens | Total screens | MiB |
|---|---:|---:|---:|---:|---:|---:|
| Current | 318 | 318.0 | 599 | 205.0 | 523.0 | 133.7 |
| blend | 454 | 454.0 | 308 | 49.8 | 503.8 | 405.1 |
| indexed | 454 | 402.8 | 308 | 49.8 | 452.6 | 405.1 |

The 147 restarts saved 51.2 screens. Combined volume fell about 13.5%
from current to indexed. [Video at the bottom](explorer.html#en/count-holdout/bottomvideo/base/indexed/1/5)
went from 26.73 to 13.96 screens. Moving it to the top gave 26.73 to
25.00. Evaluate transfer costs separately. Use repeated runs for timing.

## Can the end of a frame be reused?

For [31 sequences](data/kitty/suffix-study.jsonl), first inflate and index
both PNGs completely. Exclude identical streams. Of 708 comparisons against
the initial image, 570 had matching final rows. Requiring matching preceding
32 KiB and a block boundary at the same output position in both streams
left 60. Two had the same bit alignment. Neither matched through the
end of the compressed payload.

With adjacent distinct frames, 20 of 671 pairs matched to the end.
Together they covered 19,513,818 bytes, about 0.77% of the output.
[Realigning bits while excluding stored blocks](data/kitty/suffix-shifted.jsonl)
found no additional matches. This retrospective test relies on decoded
bytes and cannot authorize skipping any unknown input.

## How much does the 24-byte check cost?

Read dimensions from 27 Base64 strings and test for 1.6 million pixels.
Medians over 12 batches on [Node 24](data/kitty/header24.jsonl) were
125 ns with Buffer.from on the first 32 characters, 90 ns with buffer
reuse and 32 ns with a direct character lookup. [Node 26](data/kitty/header26.jsonl)
gave 105, 78 and 30 ns. One check at startup cannot explain millisecond
differences. Direct lookup assumes canonical input and leaves validation
to the decoder.

## When only one ad stops

A colored marker moves on every input. A separate photo changes on
every input, every second or sixth input, or just once. All whole PNGs
are distinct. A comparison with the original base still includes the
stationary photo.

- After restoring the first crop row, reuseCrop compares the width and
  all packed bytes including filters before returning cached PNG bytes.
  Only multi-crop updates qualify, with 16–256 KiB per uncompressed crop.
  Up to three slots retain both the packed pixels and the PNG.
- probeCrop requires the middle four bytes and dimensions to repeat before
  retaining a crop. Exact comparison remains mandatory for reuse. With
  updates every other input the picture changes just after admission.
- slots separately retains up to 256 KiB of visible multi-crop payloads.
  A slot with matching image ID, coordinates, dimensions and bytes can
  stay in place even if whole-frame history is unavailable. cachedSlots
  combines this with reuseCrop.

For the stopped photo [Node 24 Worker calls](data/kitty/crop-worker24.jsonl)
went from 4.01 to 3.01 ms and [Node 26](data/kitty/crop-worker26.jsonl)
from 3.71 to 2.59 ms. All eight pairs improved on each version.
[Node 26 V8 samples in recompression](data/kitty/crop-base26/cadenceStill.cpuprofile)
fell from 249/828 to [15/568](data/kitty/crop-reuseCrop26/cadenceStill.cpuprofile).
With updates every other input, median paired savings on Node 26 were
15.1% for reuseCrop and −0.1% for probeCrop. Waiting to admit a crop
lost almost the entire benefit.

[Skipping recompression alone](data/kitty/cadence-paced.jsonl) brought CPU
from 332 to 288 ms on a stopped photo with the same 1691 KiB transferred.
The table compares current and cachedSlots in the [retransmission test](data/kitty/slots-paced.jsonl).
Node 24, 720p, shared memory, 30 Hz, 24 outputs, six-run medians.

| Photo changes | KiB | Combined CPU ms | Reply p50 ms | p95 ms |
|---|---:|---:|---:|---:|
| Every input | 1733 → 1729 | 344 → 346 | 10.60 → 10.41 | 14.64 → 13.23 |
| Every second | 1714 → 1118 | 351 → 321 | 10.84 → 9.54 | 22.13 → 19.19 |
| Every sixth | 1698 → 683 | 319 → 262 | 12.47 → 8.79 | 17.30 → 22.32 |
| [Once](explorer.html#en/slots-paced/cadenceStill/base/cachedSlots/1/12) | 1691 → 523 | 319 → 262 | 11.31 → 9.01 | 18.30 → 15.25 |

The sixth-input case regressed at p95. Continuous change saved no CPU.
[Adding slots alone to indexed at 24 Hz](data/kitty/visible-cadence.jsonl)
brought every-sixth traffic from 2427 to 805 KiB and reply p50 from
12.72 to 8.72 ms. Once the photo stopped, 3094 to 584 KiB corresponded
to only 7.36 to 7.29 ms. Already fast RGB output can save many bytes
with little latency change.

### The 21-scene control and pixel checks

[Four rotations of 21 scenes](data/kitty/visible.json) compared indexed
with visible, which adds only retention of visible crops. Both had a
median of 474 outputs and 291 patch updates. Traffic went from 414,810
to 414,766 KiB and combined CPU from 6364 to 6424 ms. The median across
rotations of the equal-weight mean of scene p50s went from 10.72 to
10.62 ms. Thirteen scenes improved on median p50 and two won all four
rotations.

Film and stripes regressed at p95 from 31.44 to 35.19 ms and 11.36 to
13.72 ms. Film sent only full images and stripes sent one image per
update. Neither could reuse a multi-image slot. Replay each alone with
48 inputs per run, six rotations and a second copy of indexed as a
control. In indexed, duplicate and visible order, p95 was 21.23, 20.64,
21.27 ms for [film](data/kitty/control-film.jsonl) and 11.89, 13.76,
11.04 ms for [stripes](data/kitty/control-texture.jsonl). The regressions
did not reproduce in isolation. Scene order and warmup still differ.

Change a single corner pixel, move the photo, remove and restore it, or
add a third crop. Across [recompression](data/kitty/guards-cache-crops.jsonl),
[placement reuse](data/kitty/guards-slots.jsonl) and [indexed reuse](data/kitty/guards-visible.jsonl)
there were eight method runs, each with four scenes and 24 inputs.
All 768 lockstep composites matched the original pixels.

## Combining first RGB with restart

Transferring the first PNG as binary to produce RGB disabled the restart
path that retained only string seeds. Compare sending the first input as
a string (initialText) and copying compressed data during decode
(initialCopy). Four runs at 24 Hz. The ad scene sent all 24 inputs.

| Resolution and method | First reply ms | Restarts | Worker screens | p50 ms | Combined CPU ms |
|---|---:|---:|---:|---:|---:|
| [1080p](data/kitty/initial-fhd.jsonl), indexed | 37.12 | 21 | 17.15 | 9.27 | 349 |
| initial | 32.00 | 0 | 24.00 | 12.25 | 331 |
| initialText | 32.47 | 21 | 17.15 | 8.33 | 313 |
| initialCopy | 32.47 | 22 | 16.82 | 9.27 | 304 |
| [1440p](data/kitty/initial-retina.jsonl), indexed | 60.50 | 21 | 15.65 | 12.25 | 459 |
| initial | 39.49 | 0 | 24.00 | 14.20 | 409 |
| initialText | 39.99 | 21 | 15.65 | 12.67 | 404 |
| initialCopy | 41.20 | 22 | 17.26 | 12.94 | 427 |

At 1440p initialCopy restarted once more yet inflated 1.61 extra screens.
The index extent chosen on the first qualifying comparison affects every
subsequent restart. Small video at 1440p sent medians of 23–24 frames
across methods, complicating direct CPU comparisons.

## Three bytes can change a restart point

[Change the step](explorer.html#en/seek) · [Block coordinates](data/kitty/index-window.jsonl)

Compare the compressed data of the 1440p ad base with its first candidate.
The 32 KiB steps stop at 606,228 verified bytes. The last usable block
boundary requires 608,675 bytes. The actual matching prefix is 608,678
bytes. Even refining the last interval to 256-byte steps only verifies
608,532 bytes. Over 22 later comparisons the difference amounts to about
two screens of additional inflate output.

| First candidate | Verified bytes | Bytes through boundary | Matching bytes | Extra bytes |
|---|---:|---:|---:|---:|
| 1440p ad | 606228 | 608675 | 608678 | 3 |
| 720p bottom video | 300247 | 323933 | 323937 | 4 |
| 720p small video | 201917 | 227726 | 227739 | 13 |
| 720p text updates | 196608 | 227726 | 227741 | 15 |

On the [1440p ad](data/kitty/range-retina.jsonl), both the original and
256-byte search inflated 17.26 screens in the Worker. Indexing a further
32 KiB of the base and verifying the prefix on each use reduced that to
15.25. [720p bottom video](data/kitty/range-holdout.jsonl) went from 12.96
to 9.75 screens and reply p50 from 6.90 to 6.93 ms. Checking just the
used bits of the final boundary byte made no further difference to volume
on this bottom video.

### Binary search to a single byte

The precise variant refines only the last interval after the 32 KiB steps,
testing 15 successively smaller lengths down to one byte. fastPrecise
also includes the faster index, grouped checksum and stable object shapes.
Every candidate still checks the compressed prefix through the chosen
boundary.

[Node 24 across 21 scenes](data/kitty/precise.json) at 24 Hz, three
rotations. Each rotation gives equal weight to the p50 and p95 of each
scene. The table reports medians across rotations.

| Method | Outputs | Combined CPU ms | p50 ms | p95 ms | Scenes with lower p50 |
|---|---:|---:|---:|---:|---:|
| indexed | 474 | 6476 | 11.12 | 19.25 | — |
| precise | 473 | 6289 | 10.57 | 19.32 | 16 |
| fastPrecise | 474 | 6331 | 10.71 | 19.95 | 18 |

Only four scenes reused more of the base. Bottom video, small video, text
updates and gradient each sent 24 outputs with 21 restarts. Together they
saved an additional 9.61 screens. CPU across the [seven holdouts](data/kitty/precise-holdout.jsonl)
went from 2033 to 1934 ms. The search cannot explain all 16 lower p50s.
In rotations where precise dropped [film and gallery](data/kitty/precise-frames.jsonl)
frames those scenes had zero restarts. We found no overall p95 gain.

In the [Worker alone](data/kitty/window-worker24.jsonl) text updates went
from 1.970 to 1.819 ms on Node 24 and from 1.755 to 1.606 ms on
[Node 26](data/kitty/window-worker26.jsonl). Both won all eight pairs
with identical patch data. Node 26 inflate samples went from
[258/392](data/kitty/window-skip26/reader.cpuprofile) to
[225/369](data/kitty/window-precise26/reader.cpuprofile).
Node 26 bottom video won four of eight pairs with precise and all eight
with fastPrecise. The latter includes several other changes.

[Repeating 21 scenes on Node 26](data/kitty/precision26.json) gave 474,
473 and 474 outputs with 6133, 6161 and 6051 ms of CPU for indexed,
precise and fastPrecise respectively. Mean scene p50s were 10.49, 10.47
and 10.05 ms, p95s 16.95, 18.18 and 16.54 ms. Precision alone did not
reproduce the CPU gain. fastPrecise improved p50 in 15 scenes but won all
three rotations in just four. [Article scroll](data/kitty/precision26-frames.jsonl)
regressed at p95 from 10.30 to 15.22 ms.

## Keep one more completed block

The indexer finishes a block that starts inside the requested range.
Previously it discarded the end coordinate if it lay beyond the limit.
The overrun variant keeps that extra endpoint. The base has already been
inflated. Each new candidate must match through the byte containing the
endpoint before using it. onDemand delays the extra checksum until use.
fastOverrun combines the endpoint with the fast index and grouped sum.

[Full decode checks](data/kitty/overrun-proof.jsonl) found 184 of 345
pairs could use the extra endpoint. The other 161 fell back to a previous
boundary. All 1035 results across three methods matched. Flipping only
the last indexed bit prevented endpoint selection on all 15 sequences.

For [four holdouts, 24 Hz, five rotations](data/kitty/overrun-holdout.jsonl),
bottom video p50 was 7.00 ms for indexed, 6.38 for byte precision, 6.54
for overrun and 6.38 for fastOverrun. Small video gave 8.29, 7.48, 7.47
and 7.40 ms, text updates 5.79, 5.24, 5.29 and 5.39 ms. For stripes,
where the extra endpoint did not match, onDemand combined CPU fell from
265 to 209 ms. Even parser time varied widely for the same count of PNGs.
The difference cannot be attributed solely to checksum scheduling.

For [one and two ads](data/kitty/overrun-frames.jsonl), precise gave
5.57 and 7.38 ms. Keeping the extra boundary gave 5.78 and 7.73 ms.
Neither eager nor lazy preparation helped both. The six scenes passed
720 output checks across five methods.

## Moving the change down the screen

[Follow the restart point](explorer.html#en/motion) over 23 updates to
one 1280×720 base. A 62×18 marker moves across a static article. We
vary its height without scrolling the viewport. Each green bar counts
bytes of filtered rows reused by the Worker. A restart still inflates
the suffix. The first two updates have no usable index.

| Marker path | Fixed | Extend after reply | Extend immediately |
| --- | ---: | ---: | ---: |
| Down | 5.63 | 10.24 | 10.80 |
| Up | 10.24 | 10.24 | 10.24 |
| Jump | 9.93 | 10.24 | 10.39 |
| Occasional top change | 14.13 | 14.13 | 14.13 |
| Fixed height | 17.46 | 17.46 | 17.46 |

[Screen equivalents skipped](data/kitty/grow-paths.jsonl) assume every
update stays a crop. Downward motion leaves the first index behind.
When its last block matches, compare another 4 KiB at a time and extend
the index from that block. To use new endpoints immediately, verify
any bytes beyond the matched range too. A four-byte end probe may
reject a candidate but cannot authorize reuse.

On Node 26, downward motion reduced inflate samples from 251/402 to
174/372 but checksum samples rose from 5 to 59. The [Worker round trip](data/kitty/grow-worker26.jsonl)
lost 2.8% with delayed extension. At [30 Hz on Node 24](data/kitty/now-paced.jsonl)
immediate extension lowered median reply time from 5.07 to 3.98 ms
but raised p95 from 6.50 to 15.96 ms.

## Reusing the nearest checksum

Start at either end of the base or an already checked boundary, whichever
is closest. Add or subtract the intervening Adler-32 contribution.
[Node 24](data/kitty/near-check24.jsonl) and [26](data/kitty/near-check26.jsonl)
each passed 1164 checks. On Node 26 the downward run dropped from
[64 checksum samples out of 379](data/kitty/near-growNow26/sweepDown.cpuprofile)
to [17 out of 359](data/kitty/near-nearby26/sweepDown.cpuprofile).
Against a fixed index it won 8/8 Worker pairs going down (9% median
saving), only 2/8 at a fixed height (2.6% slower).
[Node 24 at 30 Hz](data/kitty/near-paced.jsonl) gave p95 of 15.61 ms
for immediate extension, 7.85 with reuse and 6.90 for the fixed index.

Preparing sums after posting the Worker result can overlap the receiver.
For downward motion, preparing just the last endpoint from the shorter
side gave p50/p95 of 3.81/5.41 ms versus 4.99/7.76 for fixed on
[Node 24](data/kitty/after24.jsonl). Combined CPU rose from 210 to 218 ms.
On [Node 26](data/kitty/after26.jsonl), using the nearest sum for that
endpoint gave 3.38/5.17 versus 5.22/7.08 ms and 227 versus 197 ms CPU.
Going up gave 4.13/8.07 versus 3.79/6.84 ms. All four groups passed
2040 separate pixel checks. These paced results include the Kitty parser
and exclude display scanout.

## Which checkpoint will the next frame need?

In the [fixed-base audit](data/kitty/direction-usage.jsonl) a stationary
marker used only one of six precomputed checksums. Upward motion used
five. Preparing one earlier checkpoint on a backward step cut cold uses
from four to one going up. [At 30 Hz](data/kitty/direction30.jsonl),
that moved p50/p95 from 4.33/7.55 to 4.21/7.46 ms, but jumping between
heights gave 4.56/8.30 versus 4.47/7.78 ms. Preparing only the last
boundary inside the scanned range missed all five first uses going down.
The block just beyond it was useful after full prefix verification.

[At 90 Hz](data/kitty/confirmed90.jsonl), all 80 runs had their slowest
reply within the first four inputs. Downward motion with the last
endpoint prepared gave p95 of 17.36 ms overall and 2.59 ms from input
five onward. With fixed height, the median of the maximum later Worker
handoff was 0.95 ms for that endpoint and 6.48 for all endpoints.
A small p95 can hide a single delayed input in a 20-input window.

## A real mouse path with byte-identical frames

Chrome redrew the same marker in response to CDP mouse moves at 24 Hz.
We retained each output's original PNG until after timing and matched
its entire Base64 string against the 24 fixtures. No timing stripe
changed the compressed prefix. Each scene started in a fresh process.
All four methods returned 23 patches. The extra retained strings affect
memory, so compare within this test. Times are medians across four runs.

| Path | Worker decode total, ms | Arrival to parser reply p50, ms | Input to reply p50, ms | Node + parser CPU, ms |
| --- | ---: | ---: | ---: | ---: |
| [Down](data/kitty/live-sweepDown.jsonl) | 56.75 → 28.24 | 3.48 → 2.21 | 25.70 → 23.25 | 170 → 187 |
| [Up](data/kitty/live-sweepUp.jsonl) | 57.11 → 30.09 | 3.50 → 2.20 | 23.02 → 23.93 | 169 → 172 |
| [Fixed height](data/kitty/live-sweepFixed.jsonl) | 57.09 → 16.01 | 3.44 → 1.41 | 23.66 → 22.38 | 168 → 158 |

The table compares the unmodified baseline with afterSum. Decode includes
restart lookup and verification. CPU excludes Chrome. The time from input
to Chrome's frame varied across runs. Going up, its median rose from
19.11 to 21.54 ms. A faster Worker alone did not guarantee faster input.

## Reading more from each 32-bit word

[Compare the loops by scene](explorer.html#en/reads). The base PNG
has already passed full zlib inflation. Its trailer gives the indexer
room for a 32-bit little-endian DataView read even at the last block.
The cursor is local to the symbol loop. After alignment at least 25
bits remain. The extra length needs up to five bits and the distance
code up to fifteen. The same loaded word covers both.

Each column is a separate loop, measured in ms to index the entire frame.
Fifteen timed rounds rotate which method runs first. The final column
also expands the symbol table to hold lengths and extra-bit counts.

| 720p | Original | Local cursor | 32-bit | Share bits | Larger table |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Node 24](data/kitty/index-loop24.jsonl), ad | 4.64 | 3.66 | 3.18 | 3.04 | 3.01 |
| Node 24, film | 17.42 | 13.72 | 11.69 | 11.43 | 12.02 |
| [Node 26](data/kitty/index-loop26.jsonl), ad | 5.89 | 3.34 | 3.03 | 2.80 | 2.84 |
| Node 26, film | 21.58 | 12.48 | 11.26 | 11.00 | 11.36 |

Sharing bits cut median index time in all 11 cases by 34–36% on Node 24
and 49–53% on 26. Each version matched 17,019 block ends across 976 streams.
On the upward path the Node 26 Worker went from
[49 index samples out of 339](data/kitty/loop-afterSum26/sweepUp.cpuprofile)
to [25 of 293](data/kitty/loop-splitLoop26/sweepUp.cpuprofile).
Downward motion gave 30 to 60, while self samples in the caller
prepare fell from 27 to 2. A single function label misses that change.
At [90 Hz on Node 24](data/kitty/loop90.jsonl) the downward path used
175 versus 168 ms CPU, yet p95 rose from 17.24 to 19.06 ms.

A second test reads another symbol if the first literal used at most
ten bits. Even a 15-bit code then fits. For a match, reuse the word only
if the remaining bits cover the length extension and the maximum distance
code width of this block. This combination saved another 11–17% on
[Node 24](data/kitty/pair-index24.jsonl) and 7–12% on
[Node 26](data/kitty/pair-index26.jsonl) against the repeated shared-word
control. Actual patches usually index only a prefix, often just once.

## What survived the 21-scene replay?

[Compare a run](explorer.html#en/general-holdout/bottomvideo/base/bothLoop/1/1) ·
[Three rotations](data/kitty/general.json). Each rotation includes 504
inputs at 24 Hz. Sum CPU, payload and output count per rotation, average
the scene percentiles, then take medians across rotations. Volume adds
actual Worker zlib output and the area of PNGs in the terminal parser.
Different columns may have different median runs. Five methods over
three rotations leave order effects possible.

| Method | Outputs | PNG equivalents | Payload MiB | CPU ms | p50 ms | p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline | 474 | 523.0 | 133.7 | 8855 | 17.37 | 24.59 |
| Earlier indexed RGB path | 474 | 452.6 | 405.1 | 6244 | 10.81 | 17.95 |
| Extend after reply | 474 | 443.0 | 405.1 | 6373 | 11.05 | 18.35 |
| Share bits | 470 | 443.0 | 397.0 | 6210 | 10.37 | 19.78 |
| Also look ahead | 473 | 443.0 | 400.6 | 6430 | 10.90 | 20.80 |

Only seven scenes ever restarted. These were one and two ads, bottom
and small video, changing text, a gradient and stripes. Within that group,
the earlier indexed path and lookahead both had 147 restarts. Worker
output fell from 116.8 to 107.2 images with extension, but combined CPU
rose from 1875 to 1931 ms. Article and sprite CPU also rose despite
identical payloads and no restarts. The lower total CPU versus the
baseline includes changing the transfer format. The extra traffic on
local shared memory would matter on a network.

On the first lookahead run for bottom video, the initial reply took
78.77 ms, including 73.36 ms of parser wall time and 30.72 ms of parser
CPU. That output preceded the first comparison. The following input
waited another 36.05 ms in the sender queue. We retained both observations.

## Spreading index construction across replies

After each reply stop at a complete block once the new output spans a
quarter or half screen, or check a 1.5 ms target after the first usable
point. The next frame can extend only after verifying a match.
[With a fixed base](data/kitty/pace-paths.jsonl), fixed-height reuse fell
from 17.46 to 16.59 screens with quarter slices. Going down still saved
10.24. At [30 Hz](data/kitty/pace30.jsonl) half slices raised fixed-height
p50 from 3.08 to 3.59 ms. At [90 Hz](data/kitty/pace90.jsonl) that fell
from 2.43 to 2.10 ms with median outputs increasing from 23 to 24 but
p95 rising from 11.64 to 15.97 ms. No slice size won throughout.

## Holding PNG transfer constant

[Six scenes](data/kitty/only-frames.jsonl) and [four more](data/kitty/only-holdout.jsonl)
ran in four rotations at 24 Hz over shared memory. Disable the RGB changes
in every variant. Both baseline and lookahead returned 222 images and
24,114 KiB at the median. Lookahead restarted 92 times in 211 inflations.
Worker output fell from 211 to 168 equivalent screens. The Worker decode
timer fell from 1048 to 849 ms. Combined CPU fell only from 3293 to 3236 ms.
The average scene p50 fell from 12.09 to 11.63 ms. The earlier indexed
variant gave 11.41 ms. The separate decode reference found no extra hits
in these ten scenes.

[Inspect the transition](explorer.html#en/only-frames/pause/base/bothLoop/1/17).
A video runs for 12 inputs, then freezes while a small marker moves.
The p50 across all 24 inputs moved from 24.62 to 24.48 ms. Split each
run at the known transition, then take medians over four runs.

| Input numbers | Baseline ms | Earlier index ms | Lookahead ms |
| --- | ---: | ---: | ---: |
| 1–12 playing | 25.07 | 25.08 | 24.93 |
| 13–24 paused | 11.77 | 6.37 | 5.78 |
| 17–24 late subset | 11.42 | 5.43 | 5.22 |

The first two stopped frames still went through whole in the first
lookahead run. Two comparisons then prepared the base for eight restarts.
One ad improved from 7.04 to 5.33 ms and two from 15.28 to 13.51 ms.
Bottom video fell from 13.87 to 13.30 ms, but CPU rose from 413 to 435 ms.
Text updates fell from 6.93 to 5.20 ms with p95 rising from 10.04 to
10.71. The sampled upper region changes on every ticker frame.

## A recurring header over a different video frame

A 32×20 marker moves at the top of an article. A 350×180 video near
the bottom changes every frame. The PNGs differ even when the marker
returns. In a [36-sequence audit](data/kitty/recurrent.jsonl) we grouped
compressed streams by their first 128 KiB. For two marker positions,
one extra reference raised potential restarts from 11 to 22. For four
positions we needed three extra references to reach 20. Of the original
21 scenes, only paused video offered extra matches in this fixed-seed
audit. The running sender can replace its visible base after a miss,
so the audit does not predict actual hits.

A reference supplies only a dictionary for inflation. Compare the
restored image from row zero against the visible base. Otherwise a
changed header could disappear. [Full references at 24 Hz](data/kitty/family24.jsonl)
improved the two-state p50 from 7.52 to 5.90 ms with one extra slot,
and four states from 8.94 to 6.79 with three slots. Eight states cycled
too quickly for three slots, increasing p50 from 9.03 to 9.54 ms.

### Retaining just the changed interval

[Compare the alternatives](explorer.html#en/interval24/badgeFour/familyThree/sparseSeven/0).
Save a verified compressed prefix plus up to 128 KiB of differing filtered
bytes. Reconstruct the rest of that prefix from the visible base in the
shared spare buffer. The table gives restarts, Worker volume in screens
and the peak extra reference budget used in MiB. The full version budgets
a spare per slot. These are storage estimates, excluding common buffers,
temporary copies, object overhead and allocator retention.

| Positions | Visible base | Three full slots | Seven interval slots |
| --- | ---: | ---: | ---: |
| 2 | 10 / 17.21 / 0 | 18 / 11.78 / 5.80 | 19 / 11.10 / 0.50 |
| 4 | 4 / 21.28 / 0 | 12 / 15.85 / 17.39 | 15 / 13.82 / 1.50 |
| 8 | 1 / 23.32 / 0 | 1 / 23.32 / 17.39 | 7 / 19.25 / 3.50 |
| 24 unique | 0 / 24 / 0 | 0 / 24 / 0 | 0 / 24 / 3.50 |

For four states, seven interval slots gave 9.14 ms p50 versus 7.65 ms
with three full slots. The extra prefix copying matters. On unique inputs
we saved nothing. In [a separate admission test](data/kitty/key24.jsonl)
we retained four bytes per 4 KiB to predict a useful endpoint on a second
encounter. Before any reuse we still compare the entire learned prefix.
Unique inputs now reserved just 2716 bytes. Two states still restarted
19 times, but Worker volume rose from 11.10 to 12.47 screens. The first
rotation overlapped a separate V8 trace, so use this run for byte counts.
[Node 24](data/kitty/reference24.jsonl) and [26](data/kitty/reference26.jsonl)
each compared 690 outputs and rejected all 150 mutations at the last
indexed bit. The check includes switches back to the visible base.

### Learning recurring prefixes over time

In [24 frames](data/kitty/restore24.jsonl) we tried copying the prefix,
undoing the previous interval in a spare buffer, sampling four bytes every
4096 or 256 bytes, and combining undo with denser sampling. All four
variants resumed 41 times over 96 inputs versus 15 for the visible base
alone. Worker output fell from 85.81 to 72.13 screen equivalents.
On eight states dense sampling cut p50 from 10.10 to 6.17 ms, but on
unique states p95 rose from 20.72 to 25.47 ms. Both
[24](data/kitty/restore-proof24.jsonl) and [26](data/kitty/restore-proof26.jsonl)
passed 552 comparisons and rejected 156 changes at the last indexed bit.

[96 frames per scene](data/kitty/long-ref24.jsonl) let us charge for
learning and observe a period change. Each column gives p50 in ms over
three rotations. All [1152 pixel checks](data/kitty/long-ref-check.jsonl)
ran separately. The coarse method delivered 95 of 96 outputs at the
median on the slow blink, so compare output counts too.

| Marker above moving video | Visible base | 4 KiB step | 256 B step | 4 KiB, third encounter |
|---|---:|---:|---:|---:|
| Eight positions | 10.62 | 8.23 | 7.75 | 8.27 |
| Blink every twelve frames | 10.12 | 7.18 | 7.46 | 7.48 |
| Unique, two, four, unique | 10.82 | 9.76 | 10.60 | 11.43 |

The coarse step raised eight-position restarts from 10 to 79. On the
changing period, combined CPU went from 1173 to 1104 ms with coarse
sampling and 1222 ms with dense sampling. In isolation the coarse,
dense and immediate interval admissions took 4.07, 32.37 and 20.23 µs
per unique input on [24](data/kitty/hint-cost24.jsonl) and 4.59, 32.99
and 18.54 µs on [26](data/kitty/hint-cost26.jsonl), in order of capture.
These costs alone cannot explain the end-to-end gap. We retain the
full prefix check even on a hint match.

### When to try a local comparison again

[One early retry](data/kitty/depth24.jsonl) during the cooldown after
a miss uses a 32-character Base64 probe at 64 Ki, a quarter of the
shorter string, or at doubling offsets from 64 Ki until a mismatch.
The last method retries on a deeper match. Require a Worker, a local
full reply of at least 5 ms, no overlays or outstanding replies and at
least 256 Ki characters on the failed input. Only exact comparison can
produce a crop. On pause, p50 went from 23.91 to 18.09 ms. Worker
inflations rose from 13 to 15 but combined PNG volume fell from 21.54
to 20.16 screens. On [a stopped pan](data/kitty/depth-pan.jsonl) we
got two more patches near the bottom and none extra near the top.

On [18 inputs](data/kitty/quiet-frames.jsonl), also retrying after two
small consecutive size changes helped [top scores](data/kitty/quiet-transitions.jsonl)
but cost two extra inflations on film and gallery. With the adaptive
threshold, gallery p50 went from 30.89 to 34.71 ms. The fixed pair run
includes a 295 ms stall and only ten score outputs in rotation one.
Requiring three changes under 0.02% of current length, relaxed to 0.05%
when the previous decaying peak exceeded 1.25% (multiply by 0.8 each
step), kept [film and gallery](data/kitty/guardretry-frames.jsonl) at
four inflations and raised [score](data/kitty/guardretry-transitions.jsonl)
patches from four to nine. Score payload fell from 12792 to 8266 KiB.
Feed payload also fell, but p50 hardly moved (21.70 to 21.56 ms).

## Which part of the integer does V8 need?

Extracting the DEFLATE symbol loop into scanSymbols removed the inner
loop exit on OSR, but introduced a TurboFan "lost precision" bailout.
Downward Worker medians barely changed on [24](data/kitty/separate-worker24.jsonl)
(1.343 to 1.341 ms) and rose on [26](data/kitty/separate-worker26.jsonl)
(1.212 to 1.247 ms). Returning a reusable object did not give a
consistent gain. Bytecode offsets 327 and 335 mapped to a keyed load of
lengths[i]. This identifies the interpreter continuation, not necessarily
the operation that caused the bailout. V8 returned to a less optimized
tier. We saw no incorrect output.

Count independent Worker processes with that bailout out of three.
The [24](data/kitty/number-jit24-1.jsonl) and [26](data/kitty/number-jit26-1.jsonl)
traces include just the relevant scripts. Coercing the loaded word to a
signed integer, coercing match bits or making the lengths a Uint16Array
gave 2/3, 3/3, 3/3 on 24 and 1/3, 3/3, 3/3 on 26. The unmodified
extracted loop varied between runs (1/3 and 0/3 here).

A 32-bit load at a byte boundary always provides at least 25 usable bits
after alignment. A fresh match lookup needs at most five extra length
bits and fifteen distance-code bits. Masking both loads to those widths
removed the bailout in all six traces, as did masking just the match.
The extracted control showed it in 2/3 and 1/3 runs. Each variant
matched the reference on 640 streams and 9168 block endpoints.
Full indexing with both masks took 5.6–8.6% less across six scenes on
[24](data/kitty/mask-index24.jsonl) and 7.3–23.8% less on
[26](data/kitty/mask-index26.jsonl). But downward Worker times on
[24](data/kitty/mask-worker24.jsonl) went from 1.485 to 1.493 ms and
on [26](data/kitty/mask-worker26.jsonl) from 1.294 to 1.353 ms.
The Worker indexes only part of one base and can reply before that work.

### How often does the Worker build an index?

Profile 69 comparisons per direction with a new seed every four or
24 inputs (23 or three groups). Pool the up and down sample counts
within each run. On Node 24, index samples went from
[18%](data/kitty/freq-bothLoop24-4.jsonl) to
[8%](data/kitty/freq-bothLoop24-24.jsonl), on Node 26 from
[21%](data/kitty/freq-bothLoop26-4.jsonl) to
[12%](data/kitty/freq-bothLoop26-24.jsonl). Inflation still took 54–63%
across those four profiles. CPU samples are estimates. They include
preparation after replies.

Putting the masks in the original function saved time on the upward
path with four inputs on [24](data/kitty/inline-worker24-4.jsonl)
(4.596 to 4.135 ms) but cost time with [24 inputs](data/kitty/inline-worker24-24.jsonl)
(1.619 to 1.725 ms). The downward path on
[26](data/kitty/inline-worker26-4.jsonl) went from 3.317 to 3.590 ms
with four inputs. No reliable general win yet.

## A different time and position for each pause

[Later footage from the same source](data/kitty/phases24.jsonl) tests
five methods at 24 Hz. All [960 separate pixel comparisons](data/kitty/phases-check.jsonl)
passed. When only the bottom marker moved after input 16, probing at
doubling offsets gave eight patches instead of zero and cut combined
CPU from 815 to 667 ms. The p50 over 24 inputs moved from 31.87 to
31.69 ms. For inputs 17–24 alone it moved from 31.85 to 3.21 ms
(median of the three run medians).

The three-step adaptive size gate raised top patches from ten to
thirteen. One control rotation displayed just 21 frames. On an inset
that kept playing we paid for two extra inflations without saving any
bytes. On [pause and resume](explorer.html#en/phases24/phaseResume/bothLoop/quietSurge/1/14)
patches rose from two to four but p50 stayed near 32 ms. The chart
separates playing, paused and resumed inputs using the known fixture
boundaries. The sender has no access to those labels.

## A small search before resuming comparisons

[Try the window plot](explorer.html#en/signal). A top marker can move the
compressed data for unchanged rows by several bits. We revisited the
earlier 16-byte search using a 24-bit word in eight alignments and reused
two small buffers. Search near a quarter, half and three quarters of the
shorter Base64 length. A green cell can be a coincidence. It can only
trigger a complete comparison. The chart compares adjacent inputs.
The sender checks the most recent full output, which can be older.

At a radius of 512 characters the three searches together took
[5.06 µs on 24](data/kitty/window24.jsonl) and
[4.32 µs on 26](data/kitty/window26.jsonl) (median of 28 scene
medians). Reducing the radius to 128 took 2.33 and 2.07 µs.
In replay, allow an early retry when matching depth increases or when
length changes by at most 0.2% and enough positions match. On the
[panning photo](data/kitty/win-frames.jsonl), two out of three gave
eight inflations, versus four for the control. Requiring all three
kept it at four. On the [top score](data/kitty/win-transitions.jsonl)
all three recovered one extra patch. On the [later clip](data/kitty/win-phases.jsonl),
top p50 went from 31.59 to 14.28 ms, middle from 31.42 to 16.02 and
inset from 21.84 to 11.76. The continuous inset stayed at four inflations.

Across those 16 scenes the median rotation had 384 outputs for both
methods. Taking equally weighted means of scene percentiles within a
rotation and then medians across three rotations, p50 fell from 28.54
to 25.56 ms but p95 rose from 40.83 to 43.24 ms. Sender CPU rose from
1892 to 2219 ms as parser CPU fell from 8962 to 8168 ms. Count both.

### Can the Worker wait before inflating its first image?

Keep Worker creation and full PNG output. Delay the seed until at least
two prefix samples agree, all three windows match within the length
gate, the input falls below threshold or a deadline passes. Each trigger
compares against the last full image. Include the first pair after a
cache reset with an existing Worker. The [separate check](data/kitty/startwin-check.jsonl)
verified 960 outputs. Here are three-rotation medians on the
[two pan transitions](data/kitty/startwin-transitions.jsonl) and
[eight later scenes](data/kitty/startwin-phases.jsonl), each with 24
inputs at 24 Hz. The control uses the same experimental index.

| Policy | Outputs | Worker inflations | Combined PNG screens | CPU ms | Mean p50 / p95 ms |
|---|---:|---:|---:|---:|---:|
| Normal cooldown | 240 | 87 | 265.81 | 6699 | 29.14 / 40.25 |
| Three windows | 240 | 114 | 259.33 | 6247 | 24.30 / 40.19 |
| Wait up to 500 ms | 240 | 95 | 239.43 | 6057 | 23.95 / 34.14 |
| Wait up to 1250 ms | 240 | 86 | 231.33 | 6012 | 24.50 / 32.75 |

The longer deadline exceeds the clip duration. The movie with no pause
had zero Worker inflations and 24 terminal PNGs. A late stop still
triggered eight crops. These are short transitions with large inputs.

### How the first-image policy can lose

The first 14 scenes plus seven additional ones expose a cost hidden by
the short pause trials. Compare [basic](data/kitty/startwin-frames.jsonl)
and [additional](data/kitty/startwin-holdout.jsonl) inputs under the
same policy. With a 1250 ms wait starting at 256 Ki characters, Worker
CPU plus the rest of the sender fell from 3214 to 2485 ms. Parser CPU
rose from 5431 to 6325 ms. Median combined CPU went from 8645 to 8788 ms,
payload from 137360 to 158387 KiB and combined inflation from 462.55
to 437.14 screen equivalents. Both delivered 474 updates. Medians of
the components need not add up to the median total.

* A small video at the top lost all 23 crops. With a 768 Ki character
  floor it kept them all. The larger floor also spared the ticker.
* A photo with a small moving game overlay lost just one crop. Payload
  almost doubled from 1004 to 1912 KiB, with p95 rising from 17 to 30 ms.
* The moving feed stopped scrolling near the 500 ms deadline. Comparing
  input 13 with input 12 failed. The next ten potential crops went out
  whole. At 1250 ms the first comparison never happened.

[Eight more scenes](data/kitty/startwin-mix.jsonl) produced no restarts
under any policy. Yet waiting up to 500 ms reduced mean p95 from 40.02
to 33.90 ms and combined inflation from 219.63 to 207.83 screens at
192 outputs. A small video plus an ad still lost eleven crops. All
[960 outputs](data/kitty/startwin-mix-check.jsonl) matched in lockstep.

## Which potential crops would we miss?

[Change the rule on 810 pairs](explorer.html#en/judge). Pass each
distinct adjacent pair of large images to the original Worker as a fresh
seed and candidate, ignoring timeouts and prior overlays. The Worker
could crop 435 of them. For a lightweight hint, require length changes
within 0.06% and sample at sixteenths of the shorter Base64 string.
Split the 15 positions into groups of four, five and six.

| Signal | First 28 scenes found / wasted | Eight more found / wasted |
|---|---:|---:|
| At least six matches | 272 / 11 | 85 / 2 |
| Match distribution | 284 / 5 | 53 / 1 |
| Distribution or two successive counts of six or more | 286 / 6 | 80 / 1 |
| Possible crops / full frames | 341 / 285 | 94 / 90 |

The distribution rule accepts three late matches with none early,
three early with at least one middle, or ten anywhere. The history
rule was designed after examining both sets. These [pair counts](data/kitty/bands24.jsonl)
measure scheduling opportunities. An actual comparison can shift
future cooldowns or select a different base.

## If an input is replaced before output

At 18 Hz the interval is 55.56 ms. The parser alone averaged about
58 ms per full movie image at 1080p and 94 ms at 1440p. Comparing
only the replies excludes inputs that were replaced. For each arrival,
also ask when the parser first acknowledged that input or a later one.
This measures catch-up, including the wait for a newer input. It cannot
tell us when a physical display showed a given image.

[1080p](data/kitty/denseseed-fhd.jsonl) and
[1440p](data/kitty/denseseed-retina.jsonl) use identical input streams
within each resolution. Compare the unmodified baseline with the
indexed Worker and with the latter plus a 1250 ms wait starting at 0.85
Base64 characters per pixel, minimum 256 Ki characters. The threshold
came from the 720p experiments. All times are ms, medians of three runs.

| Movie | Replies / 24 | Reply p50 | Catch-up p50 / p95 | CPU per reply |
|---|---:|---:|---:|---:|
| 1080p baseline | 22 | 74.94 | 76.05 / 115.90 | 63.18 |
| 1080p indexed | 22 | 76.49 | 79.17 / 115.21 | 63.39 |
| 1080p wait | 23 | 87.60 | 88.61 / 115.66 | 61.03 |
| 1440p baseline | 13 | 114.76 | 152.21 / 221.67 | 113.00 |
| 1440p indexed | 14 | 127.27 | 153.62 / 221.57 | 106.24 |
| 1440p wait | 15 | 119.47 | 138.16 / 188.75 | 101.38 |

[Inspect the 1440p comparison](explorer.html#en/denseseed-retina/film/base/skipWatch/0/12).
The same method can improve throughput and hurt median response
time. At 1440p the sender CPU median fell from 232 to 93 ms but
parser CPU rose from 1237 to 1428 ms as it processed two more frames.
At that resolution an ad went from 19.02 to 16.58 ms p50. The indexed
control already took 15.85 ms. For the inset, 27.05 became 23.80 ms,
almost the indexed control's 23.75 ms. The wait cannot claim those gains.
The [1080p](data/kitty/denseseed-check-fhd.jsonl) and
[1440p](data/kitty/denseseed-check-retina.jsonl) correctness runs each
checked 420 outputs. The animation repeated every input twice.

## Does a longer video change the outcome?

[Four seconds, 24 Hz, 96 inputs](data/kitty/denseseed-motion.jsonl).
Use the same area-adjusted 1250 ms wait. The baseline and the candidate
both delivered 96 outputs at the median in each scene. The same three
rotations led to the following results.

| Scene | Patches | Worker inflations | Payload KiB | Combined CPU ms | Reply p95 ms |
|---|---:|---:|---:|---:|---:|
| Continuous movie | 0 → 0 | 8 → 6 | 100045 → 100045 | 2985 → 2979 | 37.42 → 35.79 |
| Stop after 48 inputs | 8 → 48 | 15 → 53 | 91118 → 49006 | 2822 → 2256 | 34.11 → 31.09 |
| Three short stops | 8 → 23 | 15 → 32 | 91410 → 75855 | 2857 → 2660 | 36.05 → 39.65 |
| Small top video | 95 → 95 | 96 → 96 | 10889 → 10889 | 1569 → 1480 | 17.43 → 18.25 |

[On the long stop](explorer.html#en/denseseed-motion/longPause/base/skipWatch/1/49)
the first crop moved from input 89 to 49. During the last 48 inputs the
median of the three p50s fell from 30.21 to 15.74 ms. The picture was
still changing near the top, so we needed the original pixels for each
crop. More Worker inflations saved time by sparing the terminal.

[Repeated pauses](explorer.html#en/denseseed-motion/longCycle/base/skipWatch/1/33)
show a different cost. In all rotations the three stopped intervals
gave 0, 0, 8 crops on the baseline and 8, 8, 7 with the prototype.
The first run paid 51.9 and 50.0 ms on inputs 33 and 65 as motion
resumed. The sustained movie saved only two Worker calls in four seconds.
The zero count in the one-second test did not persist.

## Do the matching words shift together?

A [15-position replay](data/kitty/edges-frames.jsonl) recovered all
ten feed crops lost under the delayed policy and the one missed HUD
crop. On the pan, six matches anywhere still cost eight inflations.
The history rule used two. On the [continuous inset](data/kitty/edges-phases.jsonl)
history paid for five, the simple wait for zero. The first rotation of
the latter corpus briefly overlapped an offline offset audit.

For each word, record the nearest matching position in bits, including
any intervening PNG chunk bytes. Four matches within a 512-bit span
gave 371 correct hints and eight unnecessary ones on the 810 pairs.
Six errors combined fixed positions from a stationary header with
nearby shifted positions. Requiring four exact positions or four
shifted positions within that span preserved 371 hits with two
unnecessary hints. [Change the word size](explorer.html#en/judge)
or inspect [all recorded offsets](data/kitty/shift-distance.jsonl).
These figures informed the rule. Testing new material separately matters.

### What did the extra probes save in replay?

Combine the [six basic scenes](data/kitty/edges-frames.jsonl), [eight
timing variations](data/kitty/edges-phases.jsonl) and [eight mixed
scenes](data/kitty/edges-mix.jsonl). Each rotation offers 528 inputs.
Here the baseline is the original sender. Every other method includes
the index and area-adjusted wait. History also uses the faster three-byte
search. This comparison cannot isolate the effect of one instruction.

| Method | Outputs | Patches | PNG screens | Payload KiB | CPU ms | Mean p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| Original | 528 | 142 | 605.36 | 376146 | 14265 | 27.21 / 40.13 |
| Wait | 527 | 160 | 533.20 | 350494 | 13300 | 23.77 / 36.69 |
| Six matches | 525 | 197 | 555.35 | 321818 | 13065 | 22.73 / 35.43 |
| Distribution | 528 | 189 | 551.10 | 330688 | 13316 | 23.28 / 33.64 |
| History | 528 | 193 | 551.25 | 328273 | 13169 | 22.93 / 33.97 |

History raised sender CPU from 2974 to 3245 ms while parser CPU fell
from 11290 to 9896 ms. The photo gallery paid about 38 ms more combined
CPU. The small video with an ad sent another 926 KiB. The policy with
the fewest PNG equivalents did not deliver the lowest latency.

### Cost of scanning for a three-byte word

Try a native Buffer search for the complete word, an eight-bit mask of
possible shifts for each first byte, or a JS loop comparing two more
bytes at each match. The original used a one-byte search followed by
a three-byte load. Timings below include decoding the small Base64
windows, measured in µs per 15-position pair. Check each probe against
the original before timing. Use medians of 24 batches and then the
median across three fresh processes.

| Scene | Node 24 original → Buffer.includes | Node 26 original → Buffer.includes |
|---|---:|---:|
| Movie | 29.58 → 21.39 | 27.99 → 23.07 |
| Feed | 28.47 → 20.16 | 27.78 → 21.68 |
| HUD | 17.79 → 13.24 | 17.21 → 13.88 |
| Gallery | 25.61 → 18.32 | 24.98 → 19.44 |
| Ticker | 26.36 → 18.86 | 24.51 → 19.42 |
| Pause and resume | 26.18 → 18.83 | 24.32 → 19.64 |

The three-byte Buffer search beat the original in all 36 scene/process
pairs. The mask was a little faster on the ticker and pause on 26.
[Node 24](data/kitty/solo24-1.jsonl) and [26](data/kitty/solo26-1.jsonl)
have separate files per process. [24](data/kitty/wordjit24.jsonl) and
[26](data/kitty/wordjit26.jsonl) each optimized nativeWord with TurboFan.
Saving a few microseconds by itself cannot account for millisecond gains.

## Slow the film down enough to acknowledge every input

Replay the same full-motion clip at 5 Hz. All 30 runs delivered 24/24
inputs. The largest arrival gap was 202.61 ms, below the 250 ms idle
reset. This separates savings in the Worker from apparent savings due
to replacing a frame. Each row reports the median of three runs.

| Size | Method | Worker inflates | Worker inflate ms | Combined CPU ms | Input to reply p50 / p95 ms |
|---|---|---:|---:|---:|---:|
| [1920×1080](data/kitty/slowseed-fhd.jsonl) | base | 8 | 162.58 | 1945.52 | 73.68 / 107.09 |
| 1920×1080 | skipWatch | 6 | 116.93 | 1857.02 | 70.57 / 108.86 |
| [2560×1440](data/kitty/slowseed-retina.jsonl) | base | 8 | 217.72 | 2831.80 | 107.23 / 159.61 |
| 2560×1440 | skipWatch | 6 | 164.40 | 2758.73 | 106.02 / 160.90 |

Every output was a full PNG. At 2560×1440 the parser alone averaged
about 103 ms per output. The sender saved two inflations but the p95
rose slightly at both sizes. These are replay timings including the
kitty parser, excluding Chrome capture, GPU rendering and presentation.

## Can RGB skip the comparison on a first miss?

The [six scene](data/kitty/motionrgb-frames.jsonl) and [eight mixed scene](data/kitty/motionrgb-mix.jsonl)
replays use local shared memory. Here bothLoop includes the RGB output
path. afterMotion waits for a miss, directMotion can also defer the first
seed. Both still inflate the candidate to send its pixels. They can skip a
comparison only with no visible overlays, at least 256 Ki Base64 characters,
at least 0.85 characters per pixel and a mismatch at offset 131072.
Six matching windows out of fifteen with length change at most 0.06%
veto the shortcut. A run counter forces another comparison. The
[lockstep replay](data/kitty/motionrgb-check.jsonl) checked the visible
pixels on all eight mixed scenes.

| Path | Outputs | Crops | Worker inflates | Sender CPU ms | Both CPUs ms | KiB | Mean scene p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| base | 334 | 110 | 154 | 2202 | 8768 | 220602 | 26.37 / 39.06 |
| bothLoop | 336 | 140 | 336 | 4704 | 5386 | 515753 | 13.24 / 24.20 |
| afterMotion | 336 | 140 | 336 | 4725 | 5410 | 515753 | 12.75 / 24.48 |
| directMotion | 336 | 140 | 325 | 4529 | 5209 | 515753 | 13.16 / 21.04 |

Medians of three 24 Hz rotations. The big change was moving decode to
the sender. On film, base to bothLoop cut p50 from 30.42 to 13.02 ms
but raised sender CPU from 59.63 to 327.06 ms. HUD p50 increased from
13.93 to 15.21 ms. The early seed decision saved just 11 inflates across
14 scenes compared with bothLoop. RGB more than doubled the total
payload. These results do not predict performance over SSH.

## What if the sender received independently encoded crops?

[Replay nine scenes](data/kitty/plan-frames.jsonl) and [eight mixed scenes](data/kitty/plan-mix.jsonl)
at 24 Hz, three rotations. Before starting the clock, run the existing
Worker against a known full image and store its independent crop payloads.
Use them only when the exact base frame number is visible. Otherwise send
the full input. The text path decodes Base64 crop payloads in the timed
section. The byte path has them ready. This simulates a possible contract,
excluding producer-side damage tracking, encoding, CDP traffic and GPU work.
It cannot predict the net gain in Chrome. ARM profiling and benchmarks
ran alongside parts of this replay, so small differences are inconclusive.

| Mode | Outputs | Crops | Worker inflates | Sender CPU ms | Both CPUs ms | KiB | Mean scene p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| base | 394 | 184 | 229 | 2454 | 8249 | 177972 | 21.94 / 34.41 |
| bothLoop | 392 | 184 | 229 | 2133 | 7789 | 174454 | 21.58 / 32.43 |
| alwaysWhole | 396 | 0 | 0 | 346 | 10271 | 290548 | 25.34 / 28.91 |
| givenText | 396 | 219 | 0 | 258 | 5381 | 153095 | 12.26 / 23.55 |
| givenBytes | 395 | 218 | 0 | 264 | 5405 | 153085 | 12.00 / 25.69 |

Always sending full PNGs also eliminated Worker inflations, but cost
more parser CPU. One small ad went from 7.89 to 0.62 ms p50 with
precomputed text crops. On film, none of the frames qualified and
p50 went from 30.75 to 30.52 ms. Both payload types passed pixel
checks on [nine](data/kitty/plan-check-frames.jsonl) and [eight](data/kitty/plan-check-mix.jsonl)
scenes. No timed lookup saw the wrong base. A [separate test](../../scripts/v8/check-plan.mjs)
deliberately changes it. The useful contract includes a base identifier,
placement and recovery via a new complete frame. A rectangle alone still
leaves the client with the cost of extracting pixels from a compressed image.

## Detecting a restart after a pause

In [96-frame replays](data/kitty/wake-motion.jsonl) at 24 Hz we tested
bypassing a comparison when the first large image after a crop loses
its matching prefix. wakeSize requires a size change above 0.2%.
wakeNone requires all fifteen windows to miss. wakeQuick requires over
0.1% and no match in three windows. See the [implementation](../../scripts/v8/retry_probe.py).
The table gives medians across four rotations. The two resume columns
use elapsed time from the arrival of that input to its reply in ms.

| Cycle | Worker inflates | Crops | Resume 33 | Resume 65 | p50 / p95 ms |
|---|---:|---:|---:|---:|---:|
| skipWatch | 32 | 23 | 44.9 | 45.4 | 32.26 / 54.88 |
| wakeSize | 26 | 23 | 35.2 | 34.9 | 33.31 / 40.20 |
| wakeNone | 26 | 22 | 35.7 | 36.9 | 34.13 / 41.98 |
| wakeQuick | 26 | 23 | 35.8 | 34.3 | 33.02 / 41.49 |

After a single pause all four made 48 crops and 53 inflations.
p95 ranged from 36.36 to 51.01 ms even there. The first rotations
overlapped return-path experiments. On [mixed inputs](data/kitty/wake-mix.jsonl)
the flash saved two inflations with all three rules and kept 11 crops.
The other three scenes saw no change in median counts.
[Pixel check](data/kitty/wake-check.jsonl).

## A moving inset near the top

The [15-probe implementation](data/kitty/shift-proof.jsonl) matched
the offline reference at 12,150 positions on 810 pairs. On the
[first new set](data/kitty/shift-proof-fresh.jsonl), a fixed rule of
four nearby shifts or four stationary matches with length change up
to 0.06% found 69 of 105 possible crops. It suggested no unnecessary
comparisons on 79 full pairs. It missed every pair on freshTop, where
an inset at the top and a thin status indicator at the bottom both move.

In [sixteen scenes](data/kitty/cluster-fresh.jsonl) including
[four older](data/kitty/cluster-frames.jsonl) and [four mixed](data/kitty/cluster-mix.jsonl)
scenes at 24 Hz, splitBands saved 41 Worker inflations (211 → 170)
but lost 18 crops (168 → 150). Payload grew from 231414 to 256143 KiB
and combined CPU from 9390 to 9650 ms. Each method delivered 384
outputs in the median rotation. Some measurements overlapped map
generation or a short replay. [Pixel checks](data/kitty/cluster-check.jsonl)
covered the eight new scenes.

### Estimate displacement from the length change

After a miss, if the length changes by at most 0.2%, shift each of
the 15 search centers by the entire encoded length difference.
Changes early in the PNG can move much of the rest together.
Count positions whose residual shifts fit inside 512 bits. Keep the
same exact comparison for any hint. All figures below are **useful /
unnecessary** hints against forced comparisons of adjacent pairs.
The first two groups informed the rule. We recorded the third group
with a different seed and layouts after fixing these variants.

| Rule | [36 scenes](data/kitty/end-align.jsonl) 435 possible | [8 maps](data/kitty/end-wide.jsonl) 105 possible | [8 new maps](data/kitty/end-harbor.jsonl) 115 possible |
|---|---:|---:|---:|
| splitBands | 371 / 2 | 69 / 0 | 30 / 0 |
| Five 3-byte matches | 376 / 4 | 100 / 0 | 72 / 0 |
| Six 3-byte matches | 374 / 2 | 95 / 0 | 68 / 0 |
| Five 6-byte matches | 374 / 2 | 97 / 0 | [69 / 0](data/kitty/end-wide-harbor.jsonl) |

On [freshTop](data/kitty/end-top.jsonl) two initial rotations with
the five-match rule recovered all 23 crops, reducing payload from
32269 to 4134 KiB and p50 from 32.97 to 14.61 ms. The original base
also made 23 crops in its separate run. This recovers a regression of
the delayed seed experiment. A miss still sends the full image.

### Can we check the stationary positions first?

A complete three-byte group maps to four canonical Base64 characters.
Test those four characters at each aligned position before decoding
any windows. If we reach four exact matches, stop. Otherwise omit the
stationary probes from the shifted group and stop if fewer than four
possible hits remain. [Implementation](../../scripts/v8/probe-exact.mjs).
Every decision matched the original on all 23 consecutive pairs of
44 scenes, including pairs outside the length gate. For timing, keep
only the 665 eligible quiet pairs from 41 scenes. Weight each scene's
median of three process medians by its number of pairs.

On [24](data/kitty/exact24-1.jsonl) the cost fell from 9.70 to 8.62 µs
per pair, winning 34 of 41 scenes. On [26](data/kitty/exact26-1.jsonl)
it fell from 10.16 to 8.99 µs, winning 35. On the plot, often resolved
with four early matches, 24 fell from 0.94 to 0.09 µs. The feed still
needed most probes at 20.22 → 19.66 µs. This measures only the decision.

### Replaying with the displacement correction

Take medians over four 24 Hz rotations across
[eight new scenes](data/kitty/compact/align-harbor.jsonl),
[four maps](data/kitty/compact/align-fresh.jsonl) and
[four earlier scenes](data/kitty/compact/align-frames.jsonl).
All methods delivered 384 outputs. We also [checked pixels](data/kitty/compact/align-check.jsonl)
on the eight new scenes.

| Method | Crops | Worker inflates | Sender CPU ms | Combined CPU ms | KiB | Mean scene p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| No correction | 120 | 136 | 2335 | 10315 | 326645 | 24.89 / 30.76 |
| Five 3-byte matches | 169 | 187 | 3001 | 9731 | 268470 | 23.19 / 29.05 |
| Six 3-byte matches | 166 | 184 | 2987 | 9794 | 272199 | 23.25 / 30.25 |
| Five 6-byte matches | 169 | 187 | 3011 | 9739 | 268470 | 23.16 / 29.48 |

On the eight new scenes five 3-byte matches raised crops from 67 to 90.
All extra crops came from harborRow, a moving strip near the top. Its
p50 fell from 30.2 to 16.8 ms. That gain cannot be extrapolated to
scenes that already worked. Sender CPU increased, offset by greater
savings in parser CPU. This control is the same experimental path
without the position correction.

### Replaying 29 scenes on both versions

Rotate the starting method four times across 14 original scenes, seven
additional scenes and eight maps. Each method receives 696 inputs per
rotation. Repeated animation and still frames leave about 665–666
outputs. If the final duplicate has no reply, all-input latency stays
null. Here we time replies to visible outputs. These rules precede
the position correction.

| Node | Method | Worker inflates | Crops | Combined CPU ms | KiB | Mean scene p50 / p95 ms |
|---|---|---:|---:|---:|---:|---:|
| [24](data/kitty/compact/cross24-frames.jsonl) | base | 444 | 385 | 13796 | 242353 | 19.20 / 28.62 |
| 24 | bothLoop | 444 | 385 | 13783 | 242353 | 18.84 / 28.65 |
| 24 | historyBands | 400 | 364 | 13910 | 268488 | 18.57 / 27.26 |
| 24 | splitBands | 398 | 364 | 13949 | 268466 | 18.77 / 27.44 |
| [26](data/kitty/compact/cross26-frames.jsonl) | base | 443.5 | 385 | 13691 | 243010 | 19.21 / 27.82 |
| 26 | bothLoop | 444 | 384.5 | 13778 | 243010 | 18.72 / 28.49 |
| 26 | historyBands | 400 | 364 | 13897 | 268988 | 18.50 / 26.57 |
| 26 | splitBands | 398 | 363 | 13928 | 269143 | 18.64 / 26.83 |

Other inputs include the additional seven on [24](data/kitty/compact/cross24-holdout.jsonl)
and [26](data/kitty/compact/cross26-holdout.jsonl), and the eight maps on
[24](data/kitty/compact/cross24-fresh.jsonl) and [26](data/kitty/compact/cross26-fresh.jsonl).
On 24 splitBands improved freshStill p50 by 13.86 ms and regressed
freshTop by 14.34 ms. The extra 28,134 KiB for freshTop alone exceeded
the net increase across all 29 scenes. A single kind of missed opportunity
dominated the payload regression.

### Put the unmodified Worker back in the comparison

In a separate three-way test on the same [eight](data/kitty/compact/controlalign-harbor.jsonl),
[four](data/kitty/compact/controlalign-fresh.jsonl) and [four](data/kitty/compact/controlalign-frames.jsonl)
scenes, the original made 192 crops on 382 outputs, with 9,614 ms combined
CPU and 241,166 KiB. The position correction made 169 crops on 384 outputs,
with 9,751 ms and 268,470 KiB. Mean p95 improved from 35.61 to 29.42 ms,
but mean p50 increased from 22.50 to 23.18 ms. The vertical strip
harborLane alone lost all 23 crops, adding 25,074 KiB and 11.07 ms p50.
A displacement inferred from total length can miss changes on every row.

## Can the first few rows identify a vertical strip?

The first 4 KiB IDAT payload gave two complete rows of harborLane.
The moving band covered pixels 5–288. Compare the filtered prefixes of
two adjacent inputs. If there is a nonempty change across at most a
quarter of the width, schedule exact comparison. Restrict this to known
RGB8 fixtures with consecutive 4,096-byte IDATs and matching None or Up
filters. Abstain when more than 64 KiB inflates, when no full row fits
or when the layout differs. See the [Worker helper](../../scripts/v8/probe-rows.mjs)
and [checks against full inflation](data/kitty/compact/row-proof.jsonl).

Across 1,178 pairs from 52 scenes, 832 allowed a decision with 4 KiB.
All 23 pairs on harborLane and 23 on freshScan triggered, without
unnecessary comparisons. The 8 and 16 KiB versions also found 46.
They could decide on 816 and 784 pairs. More chunks are required and
the output remains capped. On [24](data/kitty/compact/row-cost24.jsonl)
and [26](data/kitty/compact/row-cost26.jsonl), the median cost of inflating
and comparing two harborLane prefixes was 66.6 / 59.8 µs at 4 KiB and
127.7 / 114.0 µs at 8 KiB, excluding messaging.

Replay [five maps](data/kitty/compact/lane-harbor.jsonl) and
[four earlier scenes](data/kitty/compact/lane-frames.jsonl) five times
at 24 Hz. Check the prefixes in the Worker while sending a full frame.
Use the hint only to trigger exact comparison on a subsequent input.
All methods delivered 216 outputs. Count prefix inflations separately.

| Method | Crops | Worker normal / prefix | Combined CPU ms | KiB | Mean scene p50 / p95 ms |
|---|---:|---:|---:|---:|---:|
| Original | 79 | 105 / 0 | 5892 | 164494 | 24.76 / 37.43 |
| Position correction | 54 | 63 / 0 | 6049 | 191798 | 26.01 / 31.76 |
| 4 KiB up to one pair | 76 | 86 / 14 | 5831 | 167636 | 24.75 / 31.42 |
| 4 KiB up to three | 76 | 86 / 36 | 5838 | 167636 | 24.77 / 31.48 |
| 8 KiB up to three | 76 | 86 / 36 | 5842 | 167636 | 24.76 / 31.28 |

On harborLane this recovered 22 crops from zero and cut p50 from 30.40
to 19.37 ms. The original made 23 at 19.40 ms. The three-pair versions
still triggered only once. Total payload remained 1.9% above the original.
[Pixel checks](data/kitty/compact/lane-pixel.jsonl) covered the lane,
a pan and a moving horizontal strip.

### Wait for a decision on the current frame?

Compare laneNow, which waits for the 4 KiB result on the same frame,
laneLimit with a 2 ms timer, laneOnce on the following frame and the
original. Four rotations on the same [five maps](data/kitty/compact/lanewait-harbor.jsonl)
and [four other scenes](data/kitty/compact/lanewait-frames.jsonl) gave
216 outputs each. The timer depends on event-loop availability and has
no hard real-time guarantee.

| Method | Lane crops by run | Second film output ms | Total KiB | Mean scene p50 / p95 ms |
|---|---|---:|---:|---:|
| Original | 23, 23, 23, 23 | 44.62 | 164494 | 24.80 / 37.46 |
| Following frame | 22, 22, 22, 22 | 28.70 | 167636 | 24.80 / 31.33 |
| Same frame | 23, 23, 23, 23 | 28.90 | 166724 | 24.81 / 31.41 |
| 2 ms timer | 23, 21, 23, 23 | 28.86 | 166724 | 24.79 / 31.40 |

Waiting recovered every lane crop in all four runs. The second film
output cost an extra 0.20 ms compared with using the next frame.
[Pixel checks](data/kitty/compact/lanewait-pixel.jsonl) ran separately.

### Motion just below the top edge

Allow a span up to one quarter of the width. Also accept half the width if two or more
rows differ after at least two matching rows. On the [52 development scenes](data/kitty/compact/row-late.jsonl),
4 KiB found 46 useful pairs out of 1,178. With 16 KiB that became 115, with complete rows
on both sides in 784 pairs under a 64 KiB output cap. We chose the rule on these scenes.

In [six counterexamples](data/kitty/compact/row-edge.jsonl), the same observed change
at x=638–1051 starting at row six (zero based) could cover 168 rows, 710 rows or accompany
a large lower video. Of 115 suggested comparisons, 69 produced crops and 46 wasted work.
Only an exact comparison can authorize a crop.

Node 24, shm, 24 Hz, four rotations. Medians across rotations of scene mean latency quantiles,
combined CPU, full Worker inflates and nominal compressed prefix input across both frames.
The staged version sends both 16 KiB prefixes upfront and inflates 4 KiB first. It restarts
at 16 KiB only when the shorter probes yielded complete matching rows.

| 14 scenes | Outputs | Crops (frames) | Inflates | Prefix KiB | CPU ms | p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| Current | 336 | 158 | 194 | 0 | 8660 | 23.59 / 36.19 |
| 4 KiB | 336 | 159 | 173 | 72 | 8511 | 22.66 / 30.67 |
| 16 KiB | 334.5 | 160.5 | 174.5 | 288 | 8529 | 22.60 / 31.54 |
| Staged | 335 | 161 | 175 | 104 | 8428 | 22.54 / 31.34 |

[Two harbor videos](data/kitty/compact/latelane-harbor.jsonl) recovered 21→23 patch frames.
Across [regular](data/kitty/compact/latelane-frames.jsonl), harbor and [additional scenes](data/kitty/compact/latelane-fresh.jsonl),
p95 rose relative to 4 KiB and output counts differed. In [counterexample replay](data/kitty/compact/edge-test.jsonl)
staging used 160 KiB versus 128 KiB fixed when every probe needed both passes. Staging
recovered 0→23 patches on edgeLower and reduced p50 from 30.20 to 21.31 ms, at the cost of eight
extra full inflates across edgeLong and edgeTwin. Separate pixel checks covered
[harbor](data/kitty/compact/latelane-pixel.jsonl) and [counterexamples](data/kitty/compact/edge-pixel.jsonl).

### Is the middle of the compressed stream quiet?

[End and interior probes](data/kitty/compact/row-tail.jsonl) showed that end matches
could coexist with a large lower video in edgeTwin. Center 8,192-character windows at
6/16, 7/16 and 8/16 of the shorter Base64 length. At eight sites per window look for
a six-byte match under any bit alignment. These fractions represent compressed lengths,
not screen coordinates. Apply this extra check only after matching short rows followed
by a positive deep probe.

- Require eight hits in 24 sites. Four of the 46 wasted pairs still pass.
- In [counterexamples](data/kitty/compact/middle-edge.jsonl) and [harbor](data/kitty/compact/middle-harbor.jsonl),
  ten scenes at 24 Hz over three rotations retained 240 outputs, 138 patch frames and 157,732 KiB.
  Relative to staging, full inflates fell from 152 to 144, CPU from 6,032 to 5,999 ms
  and scene mean p95 from 32.30 to 28.86 ms. [Pixel checks](data/kitty/compact/middle-pixel.jsonl) ran separately.
- For six to ten hits, probe four extra windows at 5.5, 6.5, 7.5 and 8.5 sixteenths
  and require ten hits in those 32 sites. Otherwise retain the initial decision.
  This refinement used the same material.

Deliberately start at a misclassified pair. Start [edgeLower, edgeLong and edgeTwin](data/kitty/compact/refine-edge.jsonl)
at zero-based 16, 17 and 18, and both [harbor scenes](data/kitty/compact/refine-harbor.jsonl)
at ten. Replay the remaining 6–14 frames over four rotations. Median patch count and KiB
went from 24 and 36,546 with the middle check to 33 and 27,147 with refinement.
Refinement matched the current patch count and used 36 full inflates versus 40.
On these short sequences p95 is close to the maximum.

### Testing the middle check on different imagery

[Six more scenes](data/kitty/compact/tail-ridge.jsonl) changed the seed, grain, locations and areas.
Refinement missed all 46 useful pairs in the central strip and inset. A large video at the bottom
still triggered 22 wasted recommendations in 23 pairs. Other decisions and retries in the live
path mean that pair counts do not translate directly into outputs.

| 24 Hz, four rotations | Patch frames | Full inflates | KiB | Combined CPU ms | p50 / p95 ms |
|---|---:|---:|---:|---:|---:|
| [24](data/kitty/compact/ridge24.jsonl) current | 92 | 104 | 90783 | 3504 | 22.01 / 33.67 |
| 24 refined | 73 | 83 | 112704 | 3750 | 24.19 / 32.00 |
| [26](data/kitty/compact/ridge26.jsonl) current | 92 | 104 | 91448 | 3490 | 22.29 / 31.72 |
| 26 refined | 73 | 83 | 113194 | 3719 | 24.27 / 30.53 |

All produced 144 outputs. Fewer inflates and lower p95 coincided with more full-frame
work at the receiver, higher combined CPU and worse p50. Separate pixel checks ran on
[24](data/kitty/compact/ridge24-pixel.jsonl) and [26](data/kitty/compact/ridge26-pixel.jsonl).

### Spreading the probes

Divide the shorter Base64 length into sixteenths. Search eight sites at each of
15 boundaries in reverse order. Reject if the last four windows have no hits.
Require at least 32 matches in 120 sites. A positive short prefix bypasses this
check. The previous failures informed these thresholds, so this reuses development data.

[Six ridge](data/kitty/compact/spread-ridge.jsonl), [three edge](data/kitty/compact/spread-edge.jsonl)
and [four harbor](data/kitty/compact/spread-harbor.jsonl) scenes on Node 24 at 24 Hz,
four rotations. Every method gave 312 outputs, 184 patch frames and 210,347 KiB.
[Pixel checks](data/kitty/compact/spread-pixel.jsonl) covered ridge separately.

| Method | Full inflates | CPU ms | p50 / p95 ms |
|---|---:|---:|---:|
| Current | 212 | 7941 | 22.84 / 34.43 |
| Staged | 210 | 8074 | 22.77 / 34.62 |
| Distributed, repeated search | 194 | 7948 | 22.85 / 29.79 |
| Distributed, batched search | 194 | 7936 | 22.82 / 30.15 |

Staged and distributed versions also attempted 32 partial inflates totaling 296 KiB.
The [isolated search](arm64.md#batching-64-searches--when-to-read-the-assembly) ran about
seven times faster, but only a few inputs needed it. Combined CPU was nearly unchanged
and batched p95 exceeded repeated search.
