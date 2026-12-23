# Stop inflating when a patch cannot fit

[Detailed Japanese report](front.ja.md) · [Reproduction](../../test/README.md#prefix-rejection-without-repeated-frames) · [Data](data/front/) · [Earlier exact reuse trial](retention.md)

**A frame can be unique and still permit early rejection.** If changed cells
already exceed the local patch limit, send the original PNG to the terminal.
This saves work in the sender. The terminal still decodes the whole image.

The experiment uses temporary b077496 builds from the bde15ef research
checkout, Apple M1, macOS, Node 24.1.0 and 26.15.1, and kitty 0.45.0.
No retention variants are active. Native Intel replication is pending.

## When is the decision safe?

The [baseline profile](data/front/prof.jsonl) attributed 1,855 of 1,946
samples on film and 1,716 of 1,771 on panning to inflation. Neither scene
returned any patches in 69 forced comparisons.

In [69 scenes](data/front/pairs.jsonl), removing identical PNGs left 1,557
adjacent pairs. Of those, 918 could be patched. Sampling five spans of
the first row after inflating 4 KiB of IDAT selected 190 pairs, all full
updates. But a [constructed example](../../scripts/v8/front-fixtures.py)
with only the top 72 rows moving shared its first 4,141 PNG bytes with
full-screen motion. Trusting the hint lost all 23 patches and increased
combined CPU from 338 to 651 ms in a single Node 24 replay.

The [confirmation step](../../scripts/v8/front.mjs) checks the second
scanline of each 10 × 18 cell. With matching None or Up filters, unequal
bytes prove a change in that cell. An Up difference in the first scanline
could instead come from the cell above. After 1,281 distinct cells change,
no split fits 25% of a 128 × 40 grid. Exactly 1,280 is inconclusive.
The original comparison handles misses. Restrict this experiment to the
fixed 1280 × 720 local RGB8 fixtures. Never apply this threshold to inline
output or a grid with a different area policy.

The 30% version rejected 187 pairs and the 38% version 190, with no lost
patch opportunities in the independent [24](data/front/verify24.jsonl)
and [26](data/front/verify26.jsonl) checks. The 30% version retains binary
bytes after rejection and the 38% version retains a Base64 string. The
timings include that difference.

## Normal scheduling

Eight sequences of 24 distinct frames at 24 Hz over shared memory, three
rotations. Each value is a median across rotations. CPU includes the
sender and headless parser. The latency column averages per-scene p95
input-to-parser replies. Chrome, GPU presentation and user input are outside
the measurement.

| Node and method | Outputs | Full inflations | Sender inflated frame equivalents | Sender CPU ms | Combined CPU ms | Reply p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| 24 base | 192 | 121 | 121 | 1343 | 4192 | 30.14 |
| 24 38% | 192 | 109 | 114.87 | 1346 | 4176 | 29.36 |
| 24 30% | 192 | 109 | 113.71 | 1274 | 4133 | 27.14 |
| 26 base | 192 | 121 | 121 | 1297 | 4186 | 30.28 |
| 26 38% | 191 | 108 | 113.87 | 1251 | 4140 | 28.49 |
| 26 30% | 192 | 109 | 113.71 | 1255 | 4142 | 26.88 |

The 30% variant made 34 partial calls and 109 full calls, up from 121
calls despite 6% fewer inflated bytes. Output allocation can still be large.
It sent 192 frames every run. Node 26 base sent 189 once. Some 38% runs
also missed outputs. Separate lockstep checks matched all 1,152 outputs.

## Misses, code generation and decision

Eight paired Worker rotations with a fresh seed per comparison cut median
time on panning by 65.5% and 65.0% and on film by 14.3% and 15.6%.
Top-only movement cost an extra 24.9% and 23.2% because the partial work
had to be repeated. Under normal scheduling the decoded base stays warm
after a successful patch. Top-only sender CPU changed from 249 to 244 ms
on 24 and from 242 to 248 ms on 26.

A [nine-budget sweep](data/front/sweep.jsonl) minimized the estimated
inflated bytes at 27% for these inputs. That cut panning time by another
7.8% and 10.5% compared with 30%, with little change on film. The portable
control improved by 4.8% and 7.5% on whole-screen movement. The 27% version
has no paced results yet.

A first-byte check before Buffer.compare increased normal TurboFan code
from 1,432 to 1,644 bytes on 24 and 1,464 to 1,676 on 26. Paired panning
time changed by less than 1%. The [24](data/front/code24/) and
[26](data/front/code26/) traces come from real Worker calls in separate
processes. The listings contain relative offsets and mnemonics only.

Keep 30% as a replication reference. Adoption remains open until other
grids, top-only miss frequency and Intel have been measured.
