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
