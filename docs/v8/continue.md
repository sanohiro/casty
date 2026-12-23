# Resume PNG inflation after an inconclusive prefix

[Detailed Japanese report](continue.ja.md) · [Reproduction](../../test/README.md#continue-an-inconclusive-png-prefix) · [Data](data/continue/) · [Previous experiment](front.md)

**A unique frame can cost less to compare if we can prove that a patch
would be too large.** Two independent createInflate streams keep their
state while the Worker checks the area. On a miss, each stream consumes
only its remaining bytes. On a proven rejection, send the original PNG.
The receiver still decodes it. No cropped image comes from a partial
decode, whose unread trailer has not been checked.

This research uses temporary b077496 Workers from the 7c52095 checkout,
Apple M1, macOS, Node 24.1.0 and 26.15.1, kitty 0.45.0. Results below
give the two versions in that order. Production code is unchanged.

## A conservative decision

Only consider a fresh base and candidate, both at least 256 KiB, local
transport, 1280×720 RGB8 on a 128×40 grid. The second scanline of each cell
is useful when both filters are None or both are Up. A difference proves
that a pixel changed there or in the preceding row, both within the same
cell. Count each cell once. More than 1,280 exceeds the local quarter-area
limit. A match proves nothing. Resume inconclusive streams, validate and run
the existing comparison. Serialize Worker messages across zlib callbacks.

For 1,557 pairs of consecutive distinct images in 69 scenes, both versions
gave the following counts. Each run fell back 57 times. Each rejection was
checked against the original Worker and every resumed byte against inflateSync.

| Method | Early stops (pairs) | Resumed pairs | Avoided full image equivalents | Film / feed / harbor overlay stops out of 23 each |
|---|---:|---:|---:|---:|
| stream | 203 | 1,297 | 275.23 | 10 / 0 / 0 |
| step | 301 | 1,199 | 313.51 | 18 / 10 / 23 |
| refine | 366 | 1,134 | 406.45 | 23 / 12 / 23 |

Stream compares all 30 bytes per sampled cell at 30% of compressed input.
Step reads just four bytes. At 512–1,280 changed cells it checks again at
60%, recounting from zero. Refine also skips identical sampled rows and
checks the remaining 26 bytes on ties. All three stopped 23 pans and zero
HUD pairs. Subtract partial output bytes from two full images per stop,
using 2,765,520 bytes per image. The 13.1% saved by refine assumes both
images would otherwise be decoded for each pair. Normal scheduling often
reuses the base or skips comparison altogether.

## What actually got faster?

Eight paired rotations with four fresh pairs each after two warmups.
These are medians of paired time changes. A narrow 72-row banner defeated
the previous synchronous restart (+25.7 / +27.5%). With the same 4 KiB
hint, serial resume cost +4.7 / +3.7%, parallel resume −33.0 / −29.3%.
Without the hint, stream took −33.5 / −30.1%. Even parallel full decode
without sampling took −34.3 / −30.8%. With one pool thread the stream
change was +2.6 / +0.8%. With four threads process CPU grew 6.8 / 6.7%.
In contrast, pan saved 64.9 / 63.7% elapsed and 64.0 / 57.9% CPU even
with one pool thread.

The synchronous pan Worker spent 1,754 of 1,837 and 1,691 of 1,765 samples
in inflate. Stream showed 583 of 735 and 527 of 656 idle. The libuv pool
is outside this V8 profile. Measure process CPU separately without tracing.

The real Worker produced ARM64 TurboFan bodies of 1,432 / 1,464 bytes
for stream's predicate, 2,368 / 2,480 for step and 3,984 / 3,744 for
refine. See the [24](data/continue/code24/) and [26](data/continue/code26/)
mnemonics and tier logs, with separate forced early optimization controls.
Replacing Buffer.compare with a single DataView word alone missed evidence
and cost 19.4 / 20.0% more CPU on film. Always starting at 60% raised pan
CPU 81.4 / 70.8%. Refine cut film CPU 33.2 / 30.2% versus stream in all
eight rounds on both versions. Feed changed +17.4 / −12.6% with only
three and four wins. A smaller loop can leave more work for zlib.

## Picking a second checkpoint

With the same 281 pairs eligible for a second check, a cut at 45%, 60%
or 75% stopped 264, 366 or 400 pairs overall. The corresponding avoided
work was 340.14, 406.45 or 374.54 image equivalents. Waiting longer can
save less even with more stops. Checking all 1,297 unresolved pairs at 60%
added just seven stops over checking 281. These estimates omit scheduling.

Of the 53 pairs with 896–1,280 proven changes at 30%, all could stop at
45%. Of the 406 with 256–511 changes, none could stop at 45%, but 64
could at 75%. Density therefore checks again at 45% for 896–1,280,
60% for 512–895 and 75% for 256–511. Below that it resumes to the end.
These thresholds were chosen on this corpus.

## Normal queue and receiver

Three rotations at 24 Hz via shared memory to the headless kitty parser,
24 frames per scene. Median of rotation totals for CPU, median of the
mean per-scene p95 for queue-to-reply latency. This excludes Chrome,
GPU presentation and input-to-screen latency.

Across eight scenes stream reduced work from 121 to 112.99 images.
p95 fell from 28.64 to 23.44 / 28.09 to 24.52 ms. Combined CPU moved
from 3,929 to 3,927 / 3,955 to 3,920 ms. Bulk reached 24.88 / 24.90 ms
but increased CPU to 4,010 / 4,014 ms. In five post-selected scenes step
reduced work from 69 to 65.95 images and p95 from 32.39 to 24.77 /
30.17 to 26.13 ms. Combined CPU was 2,821 to 2,776 / 2,771 to 2,773 ms.
Stream delivered 190/192 in one eight-scene rotation on Node 26 and
117/120 in one five-scene rotation on Node 24.

In ten scenes refine reduced work from 138 to 126.94 images.
A first run also activated an older experiment of the same name and
produced zero patches. We excluded it, isolated the name as resumeRefine,
added a guard and repeated the run.

| Node | Method | Sender CPU ms | Combined CPU ms | p50 ms | p95 ms | Outputs per 240 inputs |
|---|---|---:|---:|---:|---:|---|
|24|base|1,539|5,493|22.38|31.08|240 / 240 / 240|
|24|refine|1,503|5,465|22.23|25.09|240 / 240 / 239|
|26|base|1,469|5,475|22.47|30.17|240 / 240 / 240|
|26|refine|1,421|5,429|22.48|24.89|240 / 238 / 240|

Combined CPU changed by less than 1%. The median response barely moved.
Some rotations delivered fewer updates. The improvement in slower replies
does not establish higher visible FPS.

## Testing the variable checkpoint

Density made 687 second checks. It stopped 430 pairs, resumed 1,070
and fell back on 57, saving 454.71 image equivalents (14.6% under forced
fresh comparisons). Both Node versions matched the predicted stops and
byte counts exactly. Versus refine, film elapsed fell another 7.1 / 6.9%
and CPU fell 12.1 / 10.8%. The top banner was 0.8% slower on Node 24
with losses in all eight rounds.

Three scenes selected for additional stops had fresh-pair CPU changes
versus the synchronous Worker of −24.6 / −19.0% for gallery, −30.3 /
−28.9% for edgeTwin and −19.3 / −9.9% for embedded. On separate portable
images with nine stationary cell rows at the top, refine raised CPU
4.0 / 5.8%, while density cut CPU 41.7 / 43.3%. With 14 stationary rows
density raised CPU 5.9 / 4.7%. With 36 it raised CPU 1.7 / 1.1%.
A quiet prefix can still conceal broad changes below it.

In normal replay of these three selected scenes, density delivered all
72 outputs in every rotation. Work fell from 12 to 9.44 images. Sender
CPU fell from 283 to 213 / 256 to 175 ms, combined CPU from 2,376 to
2,304 / 2,331 to 2,257 ms and p95 from 49.12 to 36.41 / 47.62 to
36.18 ms. Refine still decoded 12 and raised combined CPU to 2,400 /
2,351 ms. Selection favors density here.

Separate lockstep pixel checks cover 3,744 outputs across four sets, three
methods per set and both versions. Nine queued messages also check damaged
trailers, returned buffer ownership, discard, reseed and close. Density
needs unseen workloads and native Intel replication. Check input latency,
shared pool contention and peak memory with both images in flight before
considering adoption. There is no case here for a Node-specific branch.
