# Further profiles from the OSS index

Continue from [the second pass](oss-performance-2.md), revision
`468d5b6`. Run this checkout's harness against both trees. The host was
a Ryzen 9 5950X on Linux x64 under WSL 2 with Node 22.24.0, 24.18.0
and 26.15.1. Use QEMU with ARM64 Node for generated code and correctness
only. Chrome measurements use Headless Shell 159.0.8154.59. Other
processes can change wall times considerably on this machine.

```sh
base=$(mktemp -d)
git archive 468d5b6 lib bin package.json | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
```

## Streamed PDF export

In a Node 24 profile with a 120 µs sampling interval, the page regexp
accounted for 729 of 4,409 samples. Another 512 samples were in savePdf
on the line containing the match and 389 in latin1Slice. Node's
[Buffer search](https://github.com/nodejs/node/blob/v24.18.0/src/node_buffer.cc#L1085-L1155)
uses [nbytes](https://github.com/nodejs/node/blob/v24.18.0/deps/nbytes/include/nbytes.h#L289-L349)
directly on the bytes. Decode successive chunks into the same allocation,
retaining the last 11 bytes for a possible split page marker. Wait for
the whole file write before reusing the buffer. Only the 12th byte
needs the original non-word test. This retains the existing heuristic
for Chrome PDFs, including the distinction between Page and Pages.

For a local Chrome PDF, run `node scripts/v8/pdf.mjs "$base" FILE 3`
and `node scripts/v8/pdf.mjs . FILE 3`. The harness uses one MiB per
base64 read and a final empty reply, verifies exact saved bytes during
warmup, and reports the page count. Compare that count between revisions.
Alternate the process order. The table shows seven pairs on CPUs
25,27,29,31, replaying the three files in succession in each process.
The timed section includes claiming, writing, closing and removing
the file. Printing, network transfer and the verification reads are
excluded.

Print A4 with 12 mm margins. Start each page with a numbered heading
and ten short paragraphs. Use 60 iterations for one page (44,094 B),
14 for 350 pages (1,144,619 B) and three for 16 pages each with a
600×380 canvas of opaque pseudorandom RGB pixels (11,044,369 B).
Times are ms per PDF.

| Node | One page | 350 pages | Images | Images CPU |
|---|---:|---:|---:|---:|
| 22 | 1.28 → 1.17 | 6.88 → 4.66 | 54.67 → 25.54 | 58.79 → 26.63 |
| 24 | 0.84 → 0.80 | 5.03 → 3.83 | 44.48 → 17.95 | 45.99 → 17.66 |
| 26 | 1.25 → 1.36 | 7.50 → 4.26 | 68.12 → 31.28 | 71.69 → 30.25 |

Images improved in all 21 pairs, with Node 24 throughput rising from
22 to 56 files/s. A separate six-pair Node 24 run used a real CDP
connection, timing from the print stream handle to file close. Images
took 367.52 → 319.30 ms elapsed and 171.56 → 96.97 ms Node CPU.
Small files showed no clear benefit over CDP. One page took 5.58 →
6.79 ms and 350 pages 54.96 → 56.86 ms. All saved bytes matched each
stream and all page counts matched the known lengths. Across 842
additional cases per Node version, variable splits, all delimiter byte
values, empty chunks and mixed UTF-8 and base64 reads agreed.

For a separate `--trace-opt --no-concurrent-recompilation --print-opt-code
--print-opt-code-filter=savePdf` run, call savePdf 120 times with 16
reads per file and 260 page markers. On both architectures the original
Node 22 caller did not report an optimizing compilation. The trial
reached TurboFan (20,000 B x64, 17,012 B ARM64). On 24 and 26 both
revisions reached Maglev. Typical single exports may stay cold.

## Linux shared memory and tmux replies

[Kitty's reader](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/graphics.c#L542-L549)
unlinks the object after mapping it. In a Node 24 sender profile at
`468d5b6`, `unlinkSync` itself took 7.8% of samples with that behavior
simulated, plus native unlink work. [Node's existence check](https://github.com/nodejs/node/blob/v24.18.0/src/node_file.cc#L958-L975)
avoids a thrown ENOENT on a normal retirement. The extra lookup cost
up to 19% CPU for unread 1 KiB frames in isolation. [Node's UUID implementation](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/crypto/random.js#L318-L371)
suggested batching random input. Each Linux frame consumes a distinct
16-byte slice from `randomBytes(512)` even on failure. The probe and
Darwin retain individual allocations. In a tmux profile `wrapKitty`
took 7.7% of samples. Prepare the constant DA1 envelope whenever
passthrough changes. Skipping a one-element join gave mixed results
once the output string was encoded.

Ryzen 5950X WSL2, Linux x64 Node 22.24.0 / 24.18.0 / 26.15.1.
Median of five alternating process pairs. CPU is process time per send.
Wall time includes the mock consumer, with throughput in thousands of
sends/s. The last column shows separate Node 24 p95 samples from three
pairs using `performance.now()` around send and reply. No TTY, browser,
terminal decode or real acknowledgement delay was measured.

|1 KiB Base64|CPU change, 22 / 24 / 26|24 CPU µs|24 wall µs|24 k/s|24 p95 µs|
|---|---|---|---|---|---|
|shm consumed|−26 / −32 / −37%|86.2 → 58.8|87.6 → 73.3|11.4 → 13.6|142 → 73|
|shm unread|−13 / −17 / −16%|59.1 → 49.1|60.0 → 58.2|16.7 → 17.2|83 → 69|
|tmux inline, DA1 only change|−9 / −17 / −7%|3.37 → 2.79|3.36 → 2.78|298 → 359|6.61 → 6.03|

At 64 KiB consumed shm CPU fell 18–26%. Unread shm ranged from −10% to
+0.6%. At 4 KiB tmux on Node 26 a 13% increase reversed on a longer run
(−17%, seven pairs of 190k sends). Plain inline Node 24 p95 was
4.87 → 4.91 µs. Large inline results varied. Avoid extrapolating
small-packet measurements to frame rate.

To reproduce, use `CASTY_PARTIAL=0` and `TERM_PROGRAM=kitty`, no inherited
multiplexer or SSH variables and `setDisplaySize(128, 32, false)`.
Cycle five `Buffer.alloc(size * 3 / 4, 100 + i).toString('base64')` inputs.
Call `sendFrame` then `frameAcknowledged`. In the stdout stub encode
string writes with `Buffer.from` and return true. For consumed shm decode
the command path and unlink under `/dev/shm` in the stub. For tmux set
`SSH_TTY`, call `detectRemoteTmux` with an XTVERSION tmux 3.5a reply
and refresh a remote origin at (3, 7). Pin each pair on one logical CPU
among 10/12/14/16. Warm up min(20000, n >> 3) calls and then measure
`process.cpuUsage()` and elapsed time for n = 4,500 / 1,800 shm (1/64 KiB)
or 125k / 80k / 3,200 tmux (1/4/64 KiB). Use 9k shm or 140k inline for
latency. Run `--cpu-prof --cpu-prof-interval=100` separately with a counting
sink and no string encoding.

In separate `--trace-opt --trace-turbo-inlining --print-opt-code` runs
on x64 and QEMU ARM64, TurboFan inlined `releaseShm` into `publish` on
all three versions. `--no-concurrent-recompilation` with 18k shm and 40k
tmux calls produced `publish` and `beginFrameOutput` code (Node 22 inlined
the latter into `outputFrame`, so also inspect a default 12k tmux run).
Node 24 x64 / ARM64 DA1 caller instruction bytes fell from 6128 / 5604
to 5424 / 4932. `publish` grew from 4368 / 4008 to 4632 / 4296.
ARM64 timings were excluded.

Fifty comparisons matched the output bytes after normalizing random names
and PID-dependent IDs. These included file/shm contents, DA1 disabled,
4,096-byte chunks and tmux DCS splits. At 1 KiB, 100 shm sends totaled
13,779 command bytes and 12 plain inline sends totaled 13,251 bytes.
`node --test test/kitty.test.js` passed all 91 tests per version with
Kitty 0.41.1 (Debian build) running both native parser checks via `+runpy`. An extra x64 and QEMU ARM64 run forced the second
refill to throw and checked 128 successful names against all generated
slices, mode 0600, contents, cleanup and recovery.
