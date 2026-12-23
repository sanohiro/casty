# Reading V8’s ARM64 output

[日本語](arm64.ja.md) · [Experiments](README.md) · [Reproduction](../../test/README.md#reading-arm64-code-generated-by-v8) · [Instruction counts](data/arm64/instructions.jsonl) · [Compare ARM64 instructions](arm64.html#en/0/dense/aligned/26/26/rev) · [Explore sampling intervals](sampling.html#en/26/bottomvideo/500)

**Did a shorter instruction sequence save any time?** On an Apple M1 we
ran the same JavaScript under Node 24.1.0 (V8 13.6.233.10-node.16) and
26.15.1 (14.6.202.34-node.59). The initial examples come from casty 2.0.1's
PNG comparison and an experimental compressed data index. Nothing has
been selected for release. These initial measurements overlapped a
separate replay. Small differences are inconclusive.

## Try it without casty

Save [arm-demo.mjs](../../scripts/v8/arm-demo.mjs) alone and run `node arm-demo.mjs 512`.
Each measurement processes about 64 MiB. The argument is the block size in bytes. Try 32 or 4096 too.

| Question | Observation |
|---|---|
| [Where should a stable option be tested?](arm64.html#en/3/packedFlag/packedDispatch/26/26/cbnz) | Dispatching outside the loop removed four branches and increased code size. |
| [What if a library function dominates the profile?](arm64.html#en/4/scanBytes/scanView/26/26/ldrh) | Batching searches of the same region exposed a JS scan as the next target. |
| [When can the ranking reverse?](arm64.html#en/5/MaglevView/TurboFanView/26/26/blr) | The same DataView operation became a call in Maglev and a single load in TurboFan. The faster form changed. |
| [Where did the bailout happen?](arm64.html#en/6/sumMultiply1/sumMultiply2/26/26/fmul) | A return expression changed after a large result. The resume point was a length check. |
| [Can I multiply sample count by the requested interval?](#do-sample-counts-represent-elapsed-time) | In one profile 17.74% of samples accounted for about 1.35% of the interval-weighted estimate. |
| [Why can a warm function stall?](arm64.html#en/8/firstHit1/firstHit2/26/26/ldrb) | After a streak of first-element hits, advancing to another element triggered a bailout. |
| [Do fewer calls mean less work?](area.html#en/24/feed/area/1) | Including partial work and restarts changed the sign of the result. |

## Pick a target from a profile

In 70 forced feed comparisons, with a new seed every eight frames, the
[Node 24 CPU profile](data/arm64/asm-prof-scalar24/feed.cpuprofile)
had 1,033 of 1,761 samples in PNG inflation and 644 in comparison.
[Node 26](data/arm64/asm-prof-scalar26/feed.cpuprofile) had 874 and
632 of 1,581. There is work to save after inflation. Even a free
comparison would leave inflation on the critical path.

- Sample the Worker, then trace normal compilation and inlining in a separate process.
- For the isolated functions compile synchronously and compare the last
  TurboFan listing. Offsets are hexadecimal from the function entry.
  Listings include opcode words up to the constant pool.
- Measure time in separate processes without compiler flags. Static
  counts cannot tell us the number of executed instructions or cycles.
  Branches, memory traffic, inlining and tiering all matter.

## 1. Does byte order matter here?

To track differences between Up-filtered rows we need the low eight
bits of each byte's `sum + next - old`. We can work on four bytes at a
time if the arithmetic cannot borrow from the next retained byte.

The initial grouped implementation used DataView's default byte order
for three reads and a write. In [Node 26](data/arm64/dense-26.txt)
we found the following instructions, omitting intervening work.

```asm
  ec  ldr w10, [x13, x10]
  f0  rev w10, w10
  ...
 180  rev w10, w10
 184  str w10, [x11, x13]
```

Hypothesis: applying the same permutation to all reads and writes
preserves the result of independent, identical byte operations.
Pass true to all four DataView accesses. Then leave the upper bytes
in place when adding and subtracting.

```js
const mask = 0x00ff00ff;
const x = next.getUint32(start + i, true);
const y = old.getUint32(start + i, true);
const z = sum.getUint32(i, true);
const lo = 0x100 + (z & mask) + (x & mask) - (y & mask);
const hi = 0x10000 + (z & ~mask) + (x & ~mask) - (y & ~mask);
sum.setUint32(i, (lo & mask) | (hi & ~mask), true);
```

Adding 256 to the lower lane gives a range of 1–766. Neither carry nor
borrow can reach the next retained byte. Any bits above the upper lane
are discarded. In the other pair the bias is shifted left by eight.
Do not apply this reasoning to numeric file fields or operations that
weight channels differently.

| Per iteration | Node 24 code B | Node 26 code B | rev / lsr | 512 KiB ms 24 / 26 |
|---|---:|---:|---:|---:|
| Four bytes, default order | [736](data/arm64/dense-24.txt) | [712](data/arm64/dense-26.txt) | 4 / 3 | 0.515 / 0.540 |
| Little endian throughout | [720](data/arm64/little-24.txt) | [696](data/arm64/little-26.txt) | 0 / 3 | 0.490 / 0.502 |
| Bias only the lower lane | [712](data/arm64/bias-24.txt) | [688](data/arm64/bias-26.txt) | 0 / 3 | 0.481 / 0.501 |
| Keep upper bytes in place | [696](data/arm64/aligned-24.txt) | [672](data/arm64/aligned-26.txt) | 0 / 0 | 0.456 / 0.480 |
| Unroll twice | [956](data/arm64/double-24.txt) | [876](data/arm64/double-26.txt) | 0 / 0 | 0.353 / 0.341 |

These are 512-byte blocks with 50% probability of changing a word.
Take the median of 12 batches, then the median of three processes on
[24](data/arm64/block-hot24-1.jsonl) and [26](data/arm64/block-hot26-1.jsonl).
The largest code object was fastest here. The [boundary test](../../scripts/v8/check-arm-block.mjs)
matched all 4,104 cases per method including lengths 0–512, view
offsets, carries, borrows and untouched margins.

### What survives outside the loop?

| Scope | Node 24 scalar → eight bytes ms | Node 26 scalar → eight bytes ms |
|---|---:|---:|
| Decoded feed comparison | 2.752 → 1.885 | 3.002 → 1.964 |
| Feed Worker round trip | 7.339 → 6.581 | 7.101 → 6.038 |
| Small sprite Worker round trip | 0.519 → 0.547 | 1.074 → 1.215 |

[Comparison](data/arm64/block-loop24-1.jsonl) uses identical decoded inputs.
[Worker time](data/arm64/block-worker26.jsonl) includes seed preparation
and divides by seven comparisons. Short runs under 128 bytes on the sprite
still use the scalar loop. The cause of small regressions remains uncertain.

In the [Worker trace](data/arm64/worker-code.jsonl), both versions
inlined the four-byte addBlock into the last emitted compare. That
caller contained four rev instructions with the original byte order
and zero with the upper bytes in place. Neither inlined the eight-byte
version there. Self samples by helper name alone would miss work moved
into the caller. Feed comparison samples went from 644 to 451 on
[24](data/arm64/asm-prof-double24/feed.cpuprofile) and from 632 to 438 on
[26](data/arm64/asm-prof-double26/feed.cpuprofile). Total samples also varied.

## 2. Where should an index range be made explicit?

The partial inflation experiment scans a validated base for DEFLATE
block boundaries. With a new base every four frames,
[downward motion on Node 26](data/kitty/freq-bothLoop26-4.jsonl)
spent 135 of 786 samples in indexing. We extracted its symbol scanner.

Here is a 16-bit table lookup from the
[original Node 26 scanner](data/arm64/separateLoop-26.txt).

```asm
3e0  and  w23, w22, w15
3e4  sxtw x23, w23
3e8  cmp  x23, x4
3ec  b.hs #+0x66c
3f0  add  x25, x14, x20
3f4  ldrh w23, [x25, x23, lsl #1]
```

A JavaScript bitwise AND returns a signed 32-bit result. This code
sign-extends it to 64 bits before checking the range. A validated
stream here has codes no wider than 15 bits. Test giving V8 that
information once, when computing the table masks outside the loop.

```js
const lm = (lit.length - 1) & 0x7fff;
const dm = (dist.length - 1) & 0x7fff;
```

The control matchMask limits a freshly read match to 20 bits. Both
tableMask and uintIndex keep that change. uintIndex applies `>>> 0`
to each index. tableOnly adds just the two table bounds to separateLoop.
Every method matched the reference at 9,168 points in 640 streams,
including separate checks for resuming inside the stream.

| Method | Node 24 sxtw / b.lt | Node 26 sxtw / b.lt | Movie full index ms 24 / 26 |
|---|---:|---:|---:|
| separateLoop | [3 / 1](data/arm64/separateLoop-24.txt) | [6 / 2](data/arm64/separateLoop-26.txt) | 10.124 / 9.737 |
| matchMask | [3 / 1](data/arm64/matchMask-24.txt) | [6 / 2](data/arm64/matchMask-26.txt) | 10.109 / 9.657 |
| uintIndex | [0 / 4](data/arm64/uintIndex-24.txt) | [0 / 8](data/arm64/uintIndex-26.txt) | 9.330 / 8.633 |
| tableMask | [0 / 1](data/arm64/tableMask-24.txt) | [0 / 2](data/arm64/tableMask-26.txt) | 9.379 / 8.656 |
| tableOnly | [0 / 1](data/arm64/tableOnly-24.txt) | [0 / 2](data/arm64/tableOnly-26.txt) | 9.362 / 8.641 |

In isolation both changes removed sxtw. Under Node 26 uintIndex gained
cmp and b.lt starting at 0x3f4. tableMask avoided those instructions.
Both retained the upper bound check cmp and b.hs. Node 26 has two copies
of the lookup sequence. That does not imply twice as many executions.
In 15-run medians across six scenes [24](data/arm64/arm-index24.jsonl)
and [26](data/arm64/arm-index26.jsonl) both favored tableMask over matchMask.
Yet the [Node 24 four-frame batch](data/arm64/arm-worker24-4.jsonl)
took 3.930 → 3.985 ms per comparison moving down. The amount of indexing
on the critical path changes with the workload.

**Check the compilation that actually ran.** In a normally compiled
eight-frame Worker batch the Node 24 tableMask trace showed only an
on-stack replacement (OSR) TurboFan version entered inside the loop.
It retained three sxtw instructions. Node 26 later produced a regular
entry version with zero. The isolated listing alone cannot describe
both. Never mask an arbitrary index to 15 bits. First prove its range
or the program may silently read a different element.

## 3. Look past the loop exit

OSR can optimize a hot loop before V8 has enough feedback for the
result object after the loop. With `{bit: cursor, out}`, some deoptimizations
resumed at DefineNamedOwnProperty ([bytecode](data/arm64/returns.jsonl)
offset 441 on 24 and 449 on 26). A continuation alone does not
identify the cause. Hold the loop fixed and vary the return path.

| Result | Three runs on Node 24 | Three runs on Node 26 |
|---|---|---|
| Object | 15, 50, 50 | 14, 4, 9 |
| Array | 50, 5, 50 | 19, 19, 4 |
| Allocate object before loop, assign on exit | 50, 50, 50 | 8, 14, 14 |
| Return cursor, store out in a dedicated slot | 0, 0, 0 | 0, 0, 0 |

Each number counts insufficient-feedback deoptimizations of scanSymbols
in a fresh Worker. Transitions into OSR are excluded.
[24](data/arm64/ret24-1.jsonl) and [26](data/arm64/ret26-1.jsonl)
have one trace summary per trial. The stores near 0x38c of the
[Node 24 object return](data/arm64/tableMask-24.txt) gave way to a
context store at 0x388 and subsequent checks in the
[slot version](data/arm64/slotReturn-24.txt).

Still, downward four-frame round trips changed from 4.080 to 4.372 ms
on [24](data/arm64/return-worker24-4.jsonl) and from 3.896 to 3.691 ms
on [26](data/arm64/return-worker26-4.jsonl). A dedicated slot assumes
synchronous, non-reentrant execution. An overlapping call can overwrite
the result. Zero deoptimizations is insufficient reason to use it.

## Applying the method elsewhere

1. Profile representative inputs. Include the caller when selecting a target.
2. Write down the invariants that permit a change, including numeric ranges,
   byte order and reentrancy.
3. Change one factor at a time. Inspect instructions, inlining, OSR and regular entries.
4. Check boundary values against the original. Time the whole operation without tracing flags.
5. Repeat across Node versions. Keep inputs that regress alongside the wins.

## Follow-up: did the tail run during warmup?

In the eight-byte version, the second word reused DataView pointers but
index additions retained overflow branches. With four words Node 26 had
nine b.vs sites. The offsets here stay below 32 MiB, so we constrained
the addition just before the access, as in `(start + i + 4) | 0`.
Three b.vs sites remained, with all twelve b.hs upper-bound checks.
Time for 1,024 blocks of 512 bytes fell from 0.278 to 0.259 ms.
Outside the signed 32-bit range this conversion can change the result.

Use separate processes for each input length. Three words cover 12 bytes,
four cover 16. The [Node 26 results](data/arm64/tail-report.jsonl)
below time 1,024 equal-length blocks per row. Byte counts vary across rows.

| Length | Code B, three / four words | ms, three / four words | ms, 16 / 32 words with 32-bit offsets |
|---|---:|---:|---:|
| 512 | 1396 / 1156 | 0.294 / 0.278 | 0.218 / 0.212 |
| 504 | 1016 / 1536 | 0.291 / 0.278 | 0.246 / 0.266 |
| 509 | 2008 / 2148 | 0.291 / 0.280 | 0.245 / 0.268 |
| 129 | 2008 / 1768 | 0.084 / 0.078 | 0.065 / 0.064 |

512 divides evenly by 16 and 504 by 12. The extra four-byte cleanup
path appeared on opposite sides and the relative code sizes reversed.
With 509 bytes both had strb byte stores. At 504 bytes the 32-word loop
left 120 bytes for cleanup and lost to 16 words. Before generalizing
from neatly divisible inputs, measure the distribution of remainders.

## Repeat without overlapping benchmarks

Run the benchmarks serially on the same machine. Here are Worker
round trips in ms for the scalar and eight-byte loops on
[24](data/arm64/repeat/block-worker24.jsonl) and
[26](data/arm64/repeat/block-worker26.jsonl). Feed and embedded video
moved in the same direction on both versions in both studies.
The sprite changed direction on 24. A microbenchmark speedup cannot
predict the change in total transfer time.

| Scene | Node 24 | Node 26 |
|---|---:|---:|
| Feed | 7.742 → 6.773 | 6.744 → 5.844 |
| Embedded | 9.003 → 8.360 | 8.232 → 7.554 |
| Small sprite | 0.604 → 0.584 | 0.656 → 0.711 |
| HUD | 9.426 → 9.347 | 8.959 → 8.949 |

### Replay at 24 Hz through the terminal parser

Transfer PNGs via shared memory and wait for kitty's parser. Exclude
GPU display and Chrome capture. Average per-scene p50 and p95 over
eight equally weighted scenes. Sum sender and parser CPU. Take the
median of four rotations. Separate pixel checks on
[24](data/arm64/repeat/block-pixel24.jsonl) and
[26](data/arm64/repeat/block-pixel26.jsonl) covered four variants
each and 1,440 outputs in total.

| Node | Method | Outputs / crops | Combined CPU ms | p50 / p95 ms |
|---|---|---:|---:|---:|
| [24](data/arm64/repeat/block-replay24.jsonl) | Scalar | 180 / 84 | 3510 | 18.61 / 27.70 |
| 24 | Four bytes in place | 180 / 84 | 3494 | 18.18 / 26.86 |
| 24 | Eight bytes | 180 / 84 | 3566 | 18.56 / 27.73 |
| [26](data/arm64/repeat/block-replay26.jsonl) | Scalar | 179.5 / 84 | 3569 | 18.77 / 28.70 |
| 26 | Four bytes in place | 180 / 84 | 3578 | 18.73 / 27.88 |
| 26 | Eight bytes | 180 / 84 | 3513 | 18.24 / 27.12 |

[Counting the bytes](data/arm64/arm-paths.jsonl) that reached the
accumulator across seven decoded pairs gave 12,944,007 on the feed
and 7,392 on the sprite. Both included 512-byte blocks, 23,928
and five respectively. A block length alone does not predict work
per frame.

For indexing, changing matchMask to tableMask again reduced time
on all six inputs by 7.4–11.0% on [24](data/arm64/repeat/arm-index24.jsonl)
and 9.6–13.8% on [26](data/arm64/repeat/arm-index26.jsonl).
Yet across three movement patterns and six rotations, every method
delivered 72 outputs with 69 crops. Mean p50 moved from 7.27 to
7.46 ms on [24](data/arm64/repeat/arm-replay24.jsonl) and 7.01 to
6.82 ms on [26](data/arm64/repeat/arm-replay26.jsonl). One index can
serve many frames. Its isolated speedup applies only to the frames
waiting for that work.

### Cleaning up in smaller groups

A 128-byte stride leaves 120 bytes of a 504-byte block. Finish those
in groups of 32, 8, 4 and 1. On Node 26, 1,024 blocks of
[504 bytes took 0.253 → 0.212 ms, and 512 bytes took 0.201 → 0.202 ms](data/arm64/steps-report.jsonl).
Larger strides make the choice of cleanup path more significant.

| Bytes per iteration | Feed comparison ms 24 / 26 | Worker ms 24 / 26 |
|---|---:|---:|
| 1 | 2.677 / 2.671 | 7.064 / 6.314 |
| 8 | 1.831 / 1.738 | 6.304 / 5.498 |
| 64, 32-bit indices | 1.483 / 1.352 | 5.933 / 5.093 |
| 128 with staged cleanup | 1.474 / 1.328 | 5.918 / 5.111 |

Within this set on [24](data/arm64/steps-worker24.jsonl) and
[26](data/arm64/steps-worker26.jsonl), large improvements in comparison
coexisted with small differences between 64 and 128 bytes on the Worker.
Sprite round trips went from 0.511 to 0.523 ms on 24 and 0.583 to
0.606 ms on 26 between the scalar and staged versions.

## Inspect the code generated in a Worker

These are the last TurboFan listings per function in the first trace.
The Worker repeatedly processed eight frames with normal concurrent
compilation. See [compile order and inlining](data/arm64/worker-code.jsonl).

| Function | Node 24 | Node 26 |
|---|---|---|
| Original compare | [Scalar](data/arm64/worker/scalar-compare-24.txt) | [Scalar](data/arm64/worker/scalar-compare-26.txt) |
| compare calling the four-byte version | [Default order](data/arm64/worker/dense-compare-24.txt) · [In place](data/arm64/worker/aligned-compare-24.txt) | [Default order](data/arm64/worker/dense-compare-26.txt) · [In place](data/arm64/worker/aligned-compare-26.txt) |
| Eight-byte version | [Caller](data/arm64/worker/double-compare-24.txt) · [addBlock](data/arm64/worker/double-addBlock-24.txt) | [Caller](data/arm64/worker/double-compare-26.txt) · [addBlock](data/arm64/worker/double-addBlock-26.txt) |
| scanSymbols | [Original](data/arm64/worker/separateLoop-scanSymbols-24.txt) · [Table](data/arm64/worker/tableMask-scanSymbols-24.txt) · [Index](data/arm64/worker/uintIndex-scanSymbols-24.txt) | [Original](data/arm64/worker/separateLoop-scanSymbols-26.txt) · [Table](data/arm64/worker/tableMask-scanSymbols-26.txt) · [Index](data/arm64/worker/uintIndex-scanSymbols-26.txt) |

On 26 look for ldrb at 0x1854, a subtraction and addition, then strb at
0x1864 in the original compare. The four-byte in-place version has str
at 0x2208. The eight-byte addBlock has 32-bit stores at 0x19c and 0x220
and a third at 0x380 for cleanup. The isolated 512-byte workload only
had the first two.

### When to enter the wider loop

The afterBytes experiment switches to 64 bytes once runs of at least
128 bytes total 8 KiB in one comparison. Other tests required an exact
512-byte block, eight such blocks first, or a span of at least 1,024
bytes between the edges of the change. None consistently beat the original
Worker on sprites on [24](data/arm64/gate-worker24.jsonl) and
[26](data/arm64/gate-worker26.jsonl). On the feed afterBytes took
7.048 → 5.932 ms on 24 and 6.325 → 5.077 ms on 26.

Replay eight scenes at 24 Hz in four rotations. Compare with the
original in this set. Values are mean scene p50 / p95 and combined CPU.

| Method | [24](data/arm64/wide-replay24.jsonl) p50 / p95 ms | CPU ms | [26](data/arm64/wide-replay26.jsonl) p50 / p95 ms | CPU ms |
|---|---:|---:|---:|---:|
| Original | 18.77 / 28.55 | 3566 | 19.03 / 29.51 | 3603 |
| 64 bytes | 18.54 / 27.39 | 3587 | 19.24 / 28.08 | 3658 |
| 128 with staged cleanup | 18.85 / 27.90 | 3678 | 19.20 / 28.21 | 3693 |
| afterBytes | 18.49 / 28.54 | 3546 | 19.09 / 27.51 | 3655 |

All made 84 crops. The original on 26 produced 179 outputs, the others
180. The 128-byte variant raised sender CPU on both. The 8 KiB gate
reduced that penalty but combined CPU on 26 still exceeded the original.
Separate pixel checks covered [24](data/arm64/wide-pixel24.jsonl) and
[26](data/arm64/wide-pixel26.jsonl).

## Standalone experiment — where to test a loop-invariant argument

[Compare the instructions side by side](arm64.html#en/3/packedFlag/packedDispatch/26/26/cbnz)

Save [this one file](../../scripts/v8/arm-demo.mjs) and run `node arm-demo.mjs 512`.
No Chrome or npm packages required. Three DataViews start at offsets 1, 2 and 3.
Each byte independently computes `c = (c + a - b) mod 256`. A consistent permutation
on all loads and stores preserves the result. A numeric field in a file format still
requires its specified byte order.

Alternate byte order on successive calls. packedFlag passes the flag to three loads
and one store. Both [24](data/arm64/demo/packedFlag24.txt) and [26](data/arm64/demo/packedFlag26.txt)
retain four copies of this pattern inside the loop. A true flag skips the reversal.

```asm
cbnz w9, #+0x8
rev w19, w19
```

That suggests branching once per call. packedDispatch calls loops with constant flags.
Both [24](data/arm64/demo/packedDispatch24.txt) and [26](data/arm64/demo/packedDispatch26.txt)
inlined both loops. V8's reported instruction size grew from 1,324 to 1,996 bytes
on 24 and from 1,204 to 1,796 on 26. The length adjustment branches before each
load on 24 disappear from the repeated body on 26. All three bounds checks remain.
Only disassembly disabled OSR to compare normal entries.

Median ms for 64 MiB plus one block, twelve rotations, byte reference checked outside
each timed region. Each entry reads flag → dispatch.

| Node | 32 bytes | 512 bytes | 4 KiB | Inlining off, 512 bytes |
|---|---:|---:|---:|---:|
| [24](data/arm64/demo/demo24.jsonl) | 60.43 → 41.13 | 43.34 → 34.43 | 42.63 → 35.52 | [43.24 → 32.92](data/arm64/demo/noinline24.jsonl) |
| [26](data/arm64/demo/demo26.jsonl) | 41.36 → 36.58 | 36.01 → 30.75 | 37.20 → 32.11 | [34.65 → 28.85](data/arm64/demo/noinline26.jsonl) |

The gap persisted with TurboFan inlining disabled. Where a constant order is possible,
little endian took 32.89 / 29.26 ms for 512-byte blocks. Even when an option changes
frequently, count how often each value gets reused. This small hot working set says
little about infrequent calls or whole-frame latency.

## Batching 64 searches — when to read the assembly

[Compare the instructions side by side](arm64.html#en/4/scanBytes/scanView/26/26/ldrh)

In a compressed-data experiment, take eight sites from a 6,144-byte window.
Generate a six-byte key for every bit offset from zero through seven. A site
matches if any key occurs anywhere in the other 6,144-byte window. Probe at
most 15 windows. These matches cannot establish pixel equality.

On [24](data/arm64/search/profiles24.jsonl) and [26](data/arm64/search/profiles26.jsonl)
indexOfBuffer initially took 5,111/5,705 and 5,170/5,818 samples. Tuning JS indices
would still leave up to 64 searches of the same buffer.

1. Group keys by their first two bytes. At each position check just the remaining
   four bytes of the candidates. Chain all duplicate keys.
2. Group by the last two bytes instead. If the final pair in the current six bytes occurs
   nowhere in any key, it excludes the current start and the next four starts. Advance
   five bytes. If the pair occurs inside a key, take the shortest possible shift.
   Generation stamps avoid clearing every table entry on every call.
3. Now scanBytes accounted for 483/975 and 462/985 samples. At
   [0xa0 on 24](data/arm64/search/scanBytes24.txt) and [0xa8 on 26](data/arm64/search/scanBytes26.txt)
   an `orr … lsl #8` combines two byte loads. A DataView over the fixed buffer,
   `getUint16((p+4)|0,true)` and integer position updates gave an `ldrh` at
   [0x70 on 24](data/arm64/search/scanView24.txt) and [0x64 on 26](data/arm64/search/scanView26.txt).
   Static `b.vs` counts fell from six to zero on both. On 26 the `b.hs` count grew
   from 13 to 15. Static counts do not measure execution frequency.

First four pairs in each of six scenes, 16 repetitions per rotation, 384 calls.
Median of 12 rotation p50 / p95 values in µs per decision. Includes decoding the
windows from resident Base64 strings. Excludes PNG inflation.

| Search | [24](data/arm64/search/cost24.jsonl) | [26](data/arm64/search/cost26.jsonl) |
|---|---:|---:|
| Repeated Buffer.includes | 326.83 / 531.94 | 331.98 / 543.83 |
| Prefix table, all positions | 112.96 / 161.73 | 111.67 / 159.56 |
| Suffix table with skips | 52.40 / 74.69 | 53.92 / 75.71 |
| Plus DataView and integer coercion | 46.15 / 64.63 | 47.87 / 67.50 |

The [prototype](../../scripts/v8/row-batch.mjs) shares synchronous scratch space.
Bit masks agreed on 5,520 windows across [16 scenes](data/kitty/compact/row-spread.jsonl).
[Separate checks](../../scripts/v8/check-batch.mjs) cover duplicates, both endpoints and all shifts.

## Separating load width from integer conversion

The [factorial control](../../scripts/v8/scan-controls.mjs) kept the candidate check on
the same DataView. Vary only the pair load and whether index updates and offsets
are coerced to 32 bits. Median of 16 rotation means in µs per decision, 24 pairs repeated 24 times.

| Node | Two loads | Two + coercion | One load | One + coercion |
|---|---:|---:|---:|---:|
| [24](data/arm64/search/controls24.jsonl) | 45.62 | 45.01 | 44.98 | 42.75 |
| [26](data/arm64/search/controls26.jsonl) | 47.37 | 47.11 | 45.91 | 44.56 |

The combined difference exceeded the sum of the individual differences here.
Offsets fit in 0–6,143. Applying `|0` without a range proof can wrap large indices.

## What happens when keys cluster?

A two-byte suffix shared by 64 keys can turn one lookup into a long walk.
Exit on a complete match. After 256 candidate checks per window, restart that window
with the original Buffer search. [Reproduction](../../scripts/v8/scan-repeat.mjs).
Median run mean in µs per window. Eight rotations for synthetic inputs and twelve
for 5,520 image windows.

| Input | Original | Batch | Exit on all hits | Also cap checks |
|---|---:|---:|---:|---:|
| [24 all zero](data/arm64/search/repeat24.jsonl) | 3.48 | 594.94 | 2.94 | 3.29 |
| 24 suffix only | 16.86 | 124.42 | 120.49 | 20.50 |
| [24 images](data/arm64/search/natural24.jsonl) | 33.96 | 5.06 | 5.21 | 5.05 |
| [26 all zero](data/arm64/search/repeat26.jsonl) | 3.56 | 501.46 | 3.69 | 3.86 |
| 26 suffix only | 18.24 | 100.01 | 99.95 | 23.86 |
| [26 images](data/arm64/search/natural26.jsonl) | 34.55 | 5.22 | 5.31 | 5.20 |

The suffix-only case still cost more than the original. Bounding candidate checks
does not bound elapsed time. The 13-scene replay predates these exit conditions.

## One call, six calls and steady state

Start 16 new processes per method on [24](data/arm64/search/cold24.jsonl) and
[26](data/arm64/search/cold26.jsonl). Start timing at the first search after imports
and file reads. Visit six scenes in fixed order for 128 passes. On 24 the batched
version took 1,106 µs for the first call, 2,414 µs for the first six, and 282 µs
per six averaged over passes 125–128. Report medians across processes.

A [compact table](../../scripts/v8/scan-small.mjs) packs the generation, step and
head index into 32 bits. On collisions use the shortest shift and verify all six bytes.
In twelve fresh processes per method on [24](data/arm64/search/small24.jsonl) and
[26](data/arm64/search/small26.jsonl), steady-state six-call times were 242 / 241 µs
with 256 KiB, 256 / 252 µs with 64 KiB, 306 / 306 µs with 16 KiB and 508 / 505 µs
with 4 KiB. A smaller table introduces more candidates. A
[separate test](../../scripts/v8/check-small.mjs) exercises generation rollover.

Rotate the starting image through six positions, six fresh processes per position and method.
The original search had the lower first-call median in ten of twelve comparisons against
the 256 KiB version. Median time for the first six calls fell from 3,672 to 2,376 µs on
[24](data/arm64/search/rotate24.jsonl) and 3,513 to 2,212 µs on
[26](data/arm64/search/rotate26.jsonl). Measure the number of calls the application
actually makes. These timings do not isolate JIT cost from other first-use effects.

## Does the winner change between Maglev and TurboFan?

[Compare the opening 77 instructions](arm64.html#en/5/MaglevView/TurboFanView/26/26/blr).
The DataView read became `ldrh` in TurboFan. Inspecting the preceding tier,
Maglev loads getUint16 at 0x6c on [24](data/arm64/search/magscanView24.txt)
and 0x68 on [26](data/arm64/search/magscanView26.txt). Both call through `blr x16`
at 0x90. Explicit byte reads generate two `ldrb` instructions and an `orr` on
[24](data/arm64/search/magscanBytes24.txt) and [26](data/arm64/search/magscanBytes26.txt).
That suggests two reads could win while the function call remains.

Steady-state µs for six decisions. Eight new processes per method and cap,
median of process means for passes 125–128. The process-wide `--max-opt` cap
allows lower tiers. Disassembly disabled OSR in separate runs.

| Cap | [24](data/arm64/search/bytecaps24.jsonl) bytes / DataView | [26](data/arm64/search/bytecaps26.jsonl) bytes / DataView |
|---|---:|---:|
| Ignition | 5714 / 6071 | 5821 / 6052 |
| Sparkplug | 4829 / 4640 | 3580 / 3476 |
| Maglev | 596 / 843 | 582 / 832 |
| TurboFan | 324 / 283 | 335 / 300 |

The byte version took 29–30% less time under the Maglev cap. DataView took
10–13% less under the TurboFan cap. Holding candidate verification and index
coercion constant on [24](data/arm64/search/midcontrols24.jsonl) and
[26](data/arm64/search/midcontrols26.jsonl) gave 86.00 / 82.25 µs per decision
for byte loads and 125.39 / 125.51 µs for DataView under the Maglev cap, both
with integer coercion. When comparing repeated native searches with batching on
[24](data/arm64/search/tiers24.jsonl) and [26](data/arm64/search/tiers26.jsonl),
repeated search won under the Ignition cap.

## How often did replay actually search?

Six scenes triggered only three searches in each of three runs. Completion events
included both Maglev and TurboFan on [24](data/arm64/search/actual24.jsonl) and
only Maglev on [26](data/arm64/search/actual26.jsonl) for the scan in every run.
Compilation alone does not establish which code ran on the next call.

Without compiler tracing, replay just the three triggering scenes in the same order,
six rotations. Median of the sum of three calls in µs. Decisions matched across methods.

| Node | Repeated | Batched DataView | Batched byte loads |
|---|---:|---:|---:|
| [24](data/arm64/search/sparse24.jsonl) | 1781 | 1626 | 1470 |
| [26](data/arm64/search/sparse26.jsonl) | 1773 | 1411 | 1294 |

Byte loads took the least time in this short run. Scene mean p95 on 24 was
38.76, 39.94 and 39.31 ms respectively. Median output counts on 26 were
72, 70.5 and 71.5. These results do not establish a whole-frame win.

## Summing eight columns

Restarting PNG inflation partway through a stream needs Adler-32 for a verified
prefix or dictionary. Each byte in `a += x; b += a` depends on the preceding step.
Starting from a version that weights four bytes at a time, move the weights out of the loop.

[Source generator](../../scripts/v8/column-sum.mjs). Arrange groups of eight as rows.
Keep the column totals X₀ through X₇. After each row add the cumulative total across all
columns to Y. For n bytes of complete groups update b before a.

```text
b += n × a + 8 × Y − (X₁ + 2 × X₂ + … + 7 × X₇)
a += X₀ + X₁ + … + X₇
```

The first byte contributes to eight additions within its row, the next to seven,
and the last to one. Multiply by eight and subtract the excess. Handle leftover
bytes individually. Reduce modulo 65,521 every 3,584 bytes. Each X is at most
448 × 255 and Y is at most 8 × 255 × 448 × 449 / 2. Both fit in signed 32 bits.
The same range argument holds at widths 2, 4 and 16. Offsets assume the 32 MiB Worker cap.

Measure 1,876,467 image bytes, an equal length of 255s, then the same image.
Median ms over 34 rotations on the first image. Coercing the column accumulations
to 32 bits lowered static `b.vs` counts on the first compilation from 67 to 51 on
[24](data/arm64/checksum/counts24.jsonl) and [26](data/arm64/checksum/counts26.jsonl).

| Node | Weighted groups of four | 8 columns | 8 + coercion | 16 + coercion |
|---|---:|---:|---:|---:|
| [24](data/arm64/checksum/col24.jsonl) | 1.465 | 1.329 | 0.737 | 0.860 |
| [26](data/arm64/checksum/col26.jsonl) | 1.346 | 1.295 | 0.713 | 0.839 |

Also coercing indices lowered `b.vs` from 51 to 36 and `b.hs` from 26 to 21 in
the first compiled code. In a separate 16 rotations the time changed from 0.699 to
0.692 ms on both versions. Branch count and elapsed time did not scale together.

## Separate the cause of a bailout from its resume point

[Compare the two compilations](arm64.html#en/6/sumMultiply1/sumMultiply2/26/26/fmul).
The image returned 810,676,923. All 255s returned 4,278,779,112.
The multiplication in `b * 65536 + a` compiled to `sbfiz` with a range check,
then overflowed on the new input. The next compilation used `fmul`.
On [24](data/arm64/checksum/deopt24.json) and [26](data/arm64/checksum/deopt26.json)
the resume offset was seven, the length lookup. Verbose tracing located the
cause at generated line 26, column 11. The `MulSmi.ExtraWide` bytecode is at
484 on 24 and 487 on 26. The resume offset alone would point to the wrong operation.

- `((b << 16) | a) >>> 0` also bailed out once with lost precision. Results remained correct.
- `(b << 16) | a` avoided this bailout but may return a negative value and changes the unsigned contract.
- `((b - 32768) * 65536 + a) + 2147483648` and `b * 65535.5 + b * 0.5 + a` kept the result
  and avoided the observed bailout. Both are experimental controls.

On returning to the same image, these forms took about 0.70 ms on
[24](data/arm64/checksum/signed24.jsonl) and [26](data/arm64/checksum/signed26.jsonl).
The return runs once per 1.88 million bytes in this experiment. We saw no persistent
slowdown like the [overflow inside the addition loop](receiver.md#the-same-input-slowed-down-after-different-data).

## Do sample counts represent elapsed time?

[Recounting 218 profiles](data/arm64/checksum/profile-time.jsonl) separates the requested
sampling interval from the recorded spacing. Of the first 164, 25 contained zero deltas.
In four, at least 10% of deltas fell below 25 µs. In the feed, inflation's share changed
from 58.66 to 57.23% on 24 and 55.28 to 54.40% on 26 when weighted by adjacent intervals.
Inflation remained the largest component in both.

Among 54 additional profiles, [four columns on the lower video on 26](data/arm64/checksum/prof-columnFour26/bottomvideo.cpuprofile)
had 451 of 1,454 deltas below 25 µs with a requested interval of 250 µs.
Checksums took 258 leaf samples (17.74%). Weighting by the preceding interval gave 1.18%,
the following interval 1.53%, and half of each 1.35%. Capping each gap at 1 ms gave 1.38%.
Multiplying counts by 250 µs would substantially overestimate this cost.

The [report](../../scripts/v8/profile-time.py) assigns half of each adjacent interval to
each sample, using profile start and end for the endpoints. Divide by the total assigned weight.
No interpolation can recover what ran during long gaps. Keep these sensitivity estimates
alongside unprofiled timings.

## Back to nine scenes

Across nine forced-comparison profiles, the interval-weighted share of checksum leaf
samples for the restart prototype bothLoop was 1.19% on [24](data/arm64/checksum/prof-bothLoop24.jsonl)
and 1.63% on [26](data/arm64/checksum/prof-bothLoop26.jsonl). Eight columns gave
1.05% and 1.22%. Halving the reference checksum time with everything else fixed
would save about 0.6–0.8% in this Worker workload.

[Ads and sprite](data/arm64/checksum/worker-frames24.jsonl), [videos](data/arm64/checksum/worker-holdout24.jsonl)
and [vertical positions](data/arm64/checksum/worker-tiles24.jsonl), 24 inputs each, eight rotations.
Both versions produced byte-identical patches to bothLoop with four and eight columns.
The shm replay below includes the receiver at 24 Hz over four rotations. Median across
rotations of combined CPU and scene mean latency quantiles.

| Method | [24](data/arm64/checksum/replay-frames24.jsonl) CPU ms | p50 / p95 ms | [26](data/arm64/checksum/replay-frames26.jsonl) CPU ms | p50 / p95 ms |
|---|---:|---:|---:|---:|
| bothLoop | 2410 | 7.04 / 14.39 | 2131 | 6.05 / 10.05 |
| Four columns | 2394 | 7.03 / 12.95 | 2143 | 6.18 / 10.74 |
| Eight columns | 2455 | 7.06 / 12.56 | 2138 | 6.09 / 11.98 |

These three methods gave 216 outputs and 207 patch frames. Eight columns reduced
p95 on 24 and increased it on 26. Current uses PNG throughout. The prototypes also
send some RGB, raising payload on 26 from 12,637 to 20,101 KiB. Comparing with
current would combine the effects of format and partial inflation. Use bothLoop to
isolate the column change.

## Check different sampling intervals against direct timers

[Switch scenes and intervals](sampling.html#en/26/bottomvideo/500). Instrument the
four-column Worker with elapsed timers. Rotate through sampling off, 100, 250, 500
and 1,000 µs. Five rotations, fresh Worker per condition, one warm-up sequence of
24 frames then three more sequences for 69 comparisons. Scopes include callees.
Comparison includes creating crops. Timers divide by Worker round-trip time.
Estimates divide by total assigned weight. Both instruments have overhead.

| Scene and operation | Interval | Timer | Count | Weighted | Gaps capped at 1 ms |
|---|---:|---:|---:|---:|---:|
| [24 lower video checksum](data/arm64/checksum/interval-bottomvideo24.jsonl) | 250 µs | 1.50% | 13.10% | 1.39% | 1.43% |
| [26 lower video checksum](data/arm64/checksum/interval-bottomvideo26.jsonl) | 500 µs | 1.30% | 25.00% | 1.10% | 1.13% |
| [24 feed inflation](data/arm64/checksum/interval-feed24.jsonl) | 250 µs | 49.56% | 49.61% | 48.87% | 49.56% |
| [26 feed inflation](data/arm64/checksum/interval-feed26.jsonl) | 250 µs | 44.80% | 44.89% | 44.38% | 44.89% |

Six of 80 sampled profiles contained a negative delta of one or two µs, all in the
lower video on 26. Accumulate the original deltas, then stable-sort timestamps with
their respective stacks before assigning weights. A gap cap need not always improve the estimate.

With sampling off, feed inflation / comparison took 50.14 / 46.72% on 24 and
45.46 / 51.79% on 26. Each version retained its ordering at every interval.
This prototype with 24 frames differs from the opening eight-frame baseline
in both implementation and input. Inflation does not dominate every workload.

## Comparison includes recompression

Repeat direct timing without sampling on [24](data/arm64/checksum/scopes24.jsonl)
and [26](data/arm64/checksum/scopes26.jsonl). Subtract `crop` from `compare` in each
run and record `deflateSync` within `crop` separately. Current Worker, first eight frames
ten times or 24 frames three times. Median run totals over five rotations in ms.
Inflation includes the base of each batch.

| Scene | Frames | Patches / comparisons | Inflate 24 / 26 | Compare excluding crop 24 / 26 | Deflate 24 / 26 |
|---|---:|---:|---:|---:|---:|
| Feed | 8 | 0 / 70 | 307 / 256 | 197 / 186 | 0 / 0 |
| Feed | 24 | 33 / 69 | 275 / 230 | 133 / 140 | 133 / 136 |
| Lower video | 24 | 69 / 69 | 225 / 168 | 39 / 33 | 177 / 145 |

In the 24-frame feed on 26, inclusive comparison exceeded inflation. Inflation was the
longest individual operation. In the four-column restart prototype on 26, the lower
video took 85 ms for inflation, 24 for comparison and 147 for recompression.
Partial inflation can move the bottleneck to recompression.

### Full output buffers and elapsed time

Recompressing 382 crops across 12 scenes at level 1, moving from the default
16 KiB to 256 KiB reduced estimated full buffers from 615 on
[24](data/arm64/checksum/chunk24.jsonl) and 649 on
[26](data/arm64/checksum/chunk26.jsonl) to zero. The sums of group medians
weighted by crop counts moved from 230.07 to 229.79 ms and 241.12 to 242.75 ms.
Reserving space based on raw length took 229.13 and 241.03 ms. Compressed bytes
and decoded contents matched throughout. A large change in estimated buffer
boundaries crossed had little impact on total time.

## Does the loop need to run?

Even eight bytes per iteration took about 2 ms per comparison on the first
eight feed frames. All seven comparisons sent full images. Can we determine
the outcome before accumulating differences?

The [first experiment](data/arm64/band/) scanned for row bounds and checked
whether a single band had changes blocking every possible vertical split.
On 24 this took embedded video from 1.47 to 0.18 ms, feed from 1.84 to 2.18 ms
and sprite from 0.14 to 0.22 ms. Failed attempts scanned rows twice.

### Bound the area without locating splits

The [second experiment](../../scripts/v8/cell-proof.js) tries the middle,
quarter and three-quarter rows. Matching middle 64 bytes skip the attempt.
This only controls how much to spend on the test.

1. From a differing row, follow differing rows up and down at steps of two
   cell heights. At most two cell heights minus one row can be unchanged
   between witnesses. The existing horizontal cuts must keep them together.
2. The last Up difference might cancel previous differences. Exclude that
   row before rounding out to the grid. Require a witness below the row we count.
3. Sum widths of changed cells on the starting row. Vertical splits preserve
   them at the same height. If width times minimum height strictly exceeds
   the limit, return a full image. Even equality falls back to normal comparison.

This bounds the current rectangle algorithm. Revisit it if filtering or band
rules change. The PNG has already been inflated.

| Scope (ms) | Node 24 current / eight bytes / eight bytes with cell test | Node 26 same order |
|---|---:|---:|
| Feed comparison | 2.860 / 1.954 / 0.017 | 2.733 / 1.779 / 0.015 |
| Feed Worker | 7.684 / 7.203 / 6.247 | 7.887 / 7.350 / 6.155 |
| Scroll Worker | 4.178 / 3.481 / 1.697 | 3.790 / 3.061 / 1.372 |
| Sprite Worker | 0.499 / 0.499 / 0.512 | 0.640 / 0.644 / 0.653 |
| Sum of 14 scene Worker medians | 74.982 / 72.159 / 66.143 | 72.152 / 69.216 / 63.155 |

The [isolated loop](data/arm64/cells/loop26.jsonl) compares seven frames to
frame zero. The [Worker](data/arm64/cells/worker26.jsonl) receives 24 in sequence
and advances the base on full output. Both report medians of batch means per
comparison. Forced scroll comparisons cannot save time when actual root scroll
metadata already bypasses the Worker. Sampling only the first byte of each cell
took gallery comparison from 0.011 to 0.837 ms on 26. A cheaper detector
can miss opportunities and send far more work to the expensive path.

### How often the test actually fires

Across [12,000 synthetic inputs](data/arm64/cells/check26.jsonl), 4,594 patch
decisions and 7,406 full decisions matched the original. This checks geometry
with compression stubbed. The Worker test compared emitted PNGs byte for byte.
Synchronous kitty composition on [24](data/arm64/cells/pixel24.jsonl) and
[26](data/arm64/cells/pixel26.jsonl) verified 180 outputs per method. Of 83
comparisons, two each on embedded video, gallery and feed avoided accumulation.
This covers more cases than the [earlier five-point test](../../scripts/v8/png.patch).
Backoff after full output limits the opportunities.

In paced 24 Hz replay on [24](data/arm64/cells/replay24.jsonl) and
[26](data/arm64/cells/replay26.jsonl), median sender plus kitty parser CPU
was 3,424 / 3,487 / 3,401 / 3,499 ms and 3,412 / 3,468 / 3,505 / 3,500 ms
for current / eight bytes / cell test alone / both. Median output count was
179 for current on 26 and 180 elsewhere. Avoid ranking small gaps on unequal work.

### Many short comparisons

[Compare the cell loops](arm64.html#en/7/cells/walk/26/26/ldrb).
Replace Buffer.compare on each of 128 spans of 30 bytes with JS stopping
at the first difference. In the last TurboFan compilation, whole-function
blr sites fell from 14 to 13 on both versions. The ldrb counts rose from
0 to 4 on 24 and 0 to 10 on 26. Static counts cannot tell us execution
frequency. Feed decisions took 9.11 to 4.18 µs on [24](data/arm64/cells/hot24.jsonl)
and 8.85 to 4.20 µs on [26](data/arm64/cells/hot26.jsonl). Peeling the
first byte took 4.16 µs on each. Reading to the end if necessary preserves
the full cell test. These are short spans with frequent early mismatches.

### Full decode counts versus actual bytes produced

In a [21-scene model](data/arm64/cells/partial24.jsonl), we forced 24 inputs
per scene and actually inflated 30–80% prefixes of IDAT. Failed attempts also
charge a fresh full decode of any incomplete base. Always trying 80% cut
504 full inflations to 370, but 483 partial inflations brought the total to
734.52 screens. Trying 80% only after a successful area proof required 377
full and 133 partial inflations for 481.59 screens. This measures decoded bytes.

### Predict the prefix from the previous proof

Use fixed full-image coordinates in order of quarter, middle and three-quarter
height. After success, step the final witness back two cell heights at a time
while the area still exceeds the limit. Multiply the required row count plus
slack by estimated compressed bytes per row from the previous decode. Recover
any incomplete base when the test fails. A prefix alone can never authorize a crop.

| IDAT inflation and proof, 21 scenes | Full / partial | Decoded screens | 24 / 26 (ms) |
|---|---:|---:|---:|
| Full only | 504 / 0 | 504 | 1,831 / 1,570 |
| 80% after success | 381 / 133 | 485.59 | 1,737 / 1,479 |
| Required rows + 36 | 414 / 133 | 489.68 | 1,718 / 1,462 |
| Required rows + 90 | 388 / 132 | 472.99 | 1,638 / 1,404 |

On [24](data/arm64/cells/adaptive24.jsonl) and [26](data/arm64/cells/adaptive26.jsonl)
IDAT concatenation and reference base decisions were outside timing. The changed
probe coordinates distinguish this 80% case from the previous one. Different
images cost different amounts per decoded screen.

Forced Worker comparisons include transfer, recompression and copying the
compressed input to retain a recoverable base. Sums of 21 scene medians in
ms per comparison on [24](data/arm64/cells/actual24.jsonl) and
[26](data/arm64/cells/actual26.jsonl) follow.

| Node | Current | Area only | Then 80% | Then required rows + 90 |
|---|---:|---:|---:|---:|
| 24 | 108.07 | 99.43 | 95.67 | 92.09 |
| 26 | 100.14 | 91.65 | 88.47 | 85.02 |

Relative to area alone, pan on 26 went from 7.62 to 3.69 ms, film from
8.09 to 5.95 ms and feed from 5.87 to 6.17 ms. For gallery the fixed 80%
took 6.55 ms and adaptive took 7.12 ms. We used these inputs to choose the
parameters. Gains on unseen inputs are unknown.

### What if only the first candidate ever succeeds?

Across three implementations, four initial hits followed by the feed led to
a deoptimization on the first later advance to another row. V8 reported
insufficient type feedback for a unary operation. Matching bytecode in the
same process identified `Inc` at offset 546 on 24 and 559 on 26 for walk.
Replacing two of the initial four hits with unchanged images took deopts
from one to zero and TurboFan compilations from two to one in
[all six pairs](data/arm64/cells/feedback.jsonl). Count which paths warmup
exercises as well as the number of warmup calls.

### Reproduce with an eight-byte array

[feedback-demo.mjs](../../scripts/v8/feedback-demo.mjs) runs alone. It finds
the first nonzero element in an eight-element Uint8Array.

```sh
node --trace-deopt feedback-demo.mjs first hit
node --trace-deopt feedback-demo.mjs first mixed
node --trace-deopt feedback-demo.mjs advance hit
```

The first four calls hit index zero in hit. In mixed two of those four hit
the last index. Both then hit index zero 250,000 times. Set the first byte
to zero and look for the last match. The type and length stay the same.
In the [initial Node 26 listing](data/arm64/feedback/first-hit26-1.txt),
ldrb at 0x4c reads the first byte. A nonzero byte takes cbnz at 0x50 to
success. Zero goes through the branch at 0x54 to leave optimized code.
[Recompiling](arm64.html#en/8/firstHit1/firstHit2/26/26/ldrb) grew the
listing from 46 to 127 instructions and from one ldrb to five. Changing
`i++` to `i = i + 1` moved the bailout from Inc to AddSmi. The advance
variant saves the current index and increments before the branch, so even
a match at zero exercises addition.

| Timed caller | Node | Early hits then late (µs) | Mixed then late (µs) | Advance then late (µs) |
|---|---|---:|---:|---:|
| Warm | 24 | 9.27 | 0.13 | 0.13 |
| Warm | 26 | 6.79 | 0.13 | 0.13 |
| Fresh | 24 | 10.90 | 0.71 | 0.71 |
| Fresh | 26 | 8.44 | 0.75 | 0.75 |

Medians of 18 independent processes per cell. The [warm timed caller](data/arm64/feedback/traces.jsonl)
also deoptimized. [Warming the clock in another function](data/arm64/feedback/fresh/traces.jsonl)
left a difference on the first late match. Single-call measurements include
clock overhead and resolution. Steady alternating searches took about 5 ns
each. The first-call gap did not persist. Measure when rare paths first
appear in the real workload before choosing how to write the loop.

### Why the same JS produces four or ten byte loads

Compare [walk](arm64.html#en/9/normal/noUnroll/26/26/ldrb) with automatic
loop unrolling and peeling independently disabled. Each cell shows static
ldrb sites in the function and µs per feed decision across eight processes
(median of process medians).

| Node | Default | No unrolling | No peeling | Neither |
|---|---:|---:|---:|---:|
| [24](data/arm64/cells/unroll/time24.jsonl) | 4 / 4.11 | 4 / 4.11 | 2 / 4.65 | 2 / 4.66 |
| [26](data/arm64/cells/unroll/time26.jsonl) | 10 / 4.14 | 4 / 4.11 | 2 / 4.64 | 2 / 4.64 |

Disabling unrolling on 26 eliminated the instruction count difference.
Disabling peeling had the larger timing effect. These flags affect the
whole process. They cannot assign the timing difference to an individual
instruction. Flags and listing lengths for [24](data/arm64/cells/unroll/code24.jsonl)
and [26](data/arm64/cells/unroll/code26.jsonl) are included.

### Did the Worker savings survive replay?

[Explore replay alongside forced comparisons](area.html#en/24/feed/area/1).
Eight scenes ran at 24 Hz including the kitty parser. After a full send,
backoff delayed the next comparison. Clearing the prediction with each new
seed left no opportunity for partial inflation. We then tried an 80%
prefix on the first candidate after each seed.

| Median of four rotations | Full | Partial | Worker screens | Outputs | Sender + parser CPU (ms) |
|---|---:|---:|---:|---:|---:|
| [24 current](data/arm64/cells/area-paced24.jsonl) | 90 | 0 | 90 | 192 | 4,376 |
| 24 after proof | 90 | 0 | 90 | 192 | 4,382 |
| 24 from first | 81 | 14 | 91.87 | 192 | 4,385 |
| [26 current](data/arm64/cells/area-paced26.jsonl) | 90 | 0 | 90 | 192 | 4,364 |
| 26 after proof | 90 | 0 | 90 | 192 | 4,271 |
| 26 from first | 81 | 14 | 91.87 | 192 | 4,258 |

Nine fewer full inflations came with five more zlib calls overall and
more decoded bytes including retries. On 26 CPU time also fell when the
partial path never ran. The CPU difference cannot be attributed solely
to partial inflation. Lockstep runs on [24](data/arm64/cells/area-pixel24.jsonl)
and [26](data/arm64/cells/area-pixel26.jsonl) verified pixels for 192 outputs
per method. The number of patches can change with timing.

#### Did predictions cross scene boundaries?

We retained the previous fraction for retries and applied it to both the new
seed and candidate. A reused Worker can keep that fraction across scenes
even after releasing all images. We played gallery, pan and pause in that
order and added a control clearing only the prediction at scene boundaries.
Median decoded volumes agreed on [24](data/arm64/cells/reset-paced24.jsonl)
and [26](data/arm64/cells/reset-paced26.jsonl). Clearing predictions took
pan from 2.69 to 2.93 screens and pause from 15.04 to 14.27. Total volume
went from 21.48 to 20.94. Previous scenes can help or hurt. To isolate
prediction history from startup and JIT costs, keep the Worker alive
and reset only the prediction.

In the [eight-scene run](area.html#en/26/pan/carry/1), medians on
[24](data/arm64/cells/carry-paced24.jsonl) and [26](data/arm64/cells/carry-paced26.jsonl)
were 90 screens for current, 92.66 for predicting the candidate alone
(86 full and 10 partial) and 95.31 for predicting both (82 full and 20 partial).
Current on 26 delivered a median 191.5 outputs, the others 192. Predictions
carried across scenes here. Savings on pan did not generalize to the suite.
