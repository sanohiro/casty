# Performance experiments from the OSS index

The [index](../oss-references.md) links to the upstream code. Results below
are for casty on Ryzen 9 5950X, Linux x64 under WSL 2, Node 22.24.0,
24.18.0 and 26.15.1. ARM64 runs under QEMU 11.1.4 check code generation
only. Machine load varies. Compare paired runs and keep small differences
in perspective.

## Unicode editing

Starting at `b073d02`, a separate Node 24 CPU profile of the UI harness
(`CASTY_BENCH_REPEAT=4`, 150 µs interval, filter
`arrows|command|insert|tabs|dialog|prompt`) attributed 2,851 of 22,831
samples to three `characters` stacks. The harness counts writes and UTF-8
bytes without a terminal. See [entities](https://github.com/fb55/entities/blob/v8.1.0/src/escape.ts#L139-L154)
for skipping replacement work on clean input. Skipping the per-grapheme
replacements alone gave inconsistent times. Reusing the segmentation and
cell offsets across cursor moves also avoids ICU work. Keep one entry up
to 4,096 UTF-16 units per editor to bound retained arrays. Recompute
scrolling and visible text for each cursor and terminal size.

Six pairs of separate processes, with exact output checked before timing.
For 1,024 wide characters, alternating left and right, medians in µs/key:

| Node | Elapsed | CPU | Keys/s | Bytes/key |
|---|---:|---:|---:|---:|
| 22 | 787 → 4.64 | 794 → 9.32 | 1,271 → 216,000 | 150 |
| 24 | 450 → 3.37 | 465 → 3.58 | 2,221 → 297,000 | 150 |
| 26 | 380 → 3.10 | 411 → 3.40 | 2,629 → 323,000 | 150 |

All 18 pairs improved for each of long Japanese, short Japanese and emoji
movement. Short ASCII URL movement was mixed (Node 26, 0.67 → 0.76 µs).
Changing Japanese text missed the cache (Node 22 insertion, 112 → 120 µs).
Repeated deletion of the same fixture can hit the cache, unlike typing.
An additional 20,250 comparisons of visible text, counts, widths and
cursor positions per version agreed, including controls and split surrogates.

With Chrome Headless Shell 159.0.8154.59 and Node 24, five pairs of CLI
sessions measured stdin write to complete address row on a pipe. For the
long Japanese case p50 went from 529 to 139 µs and p95 from 791 to 193 µs.
This excludes physical terminal painting. After review, count reuse was
limited to selection and movement. The timed arrow path is unchanged.

In separate traces of `_editView`, both revisions reached TurboFan on x64
and ARM64 except Node 26 ARM64 (Maglev). The last Node 24 instruction
sizes were 9,944 → 1,464 B on x64 and 4,232 → 1,580 B on ARM64. Code can
move into helpers and tiers can change during a run.

Run from the checkout with dependencies installed. Set
`CASTY_TEST_HEADLESS_SHELL` to the shell executable for the CLI run.

```sh
base=$(mktemp -d)
git archive b073d02 lib bin package.json | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
filter='arrows|command|insert/(url|jp|mixed|end-jp|combining)|erase/backspace/(short|mixed)'
node scripts/v8/compare-ui.mjs "$base" . 6 "$filter"
node scripts/v8/cli.mjs "$base" . arrows 5
for root in "$base" .; do
  node --trace-opt --print-opt-code --print-opt-code-filter=_editView \
    scripts/v8/ui.mjs "$root" 'arrows/url|arrows/short-jp|insert/jp|arrows/long-jp'
done
```

## Terminal input

A final three-pair CLI check of the editor above still improved the
long Japanese p50 (557 → 167 µs), but short URL p50 reversed (131 → 168 µs).
No claim of faster ASCII editing.

Starting at `b4f2b36`, a Node 24 CPU profile of single mouse moves with a
mock CDP client put 32% in queueInput, 14% in dispatch, 11% in read and
about 4% each in TOKEN and PARTIAL. Like
[xterm.js](https://github.com/xtermjs/xterm.js/blob/32553b413592d236a386b905e8331444df1f0364/src/common/parser/EscapeSequenceParser.ts#L653-L715),
separate complete sequences from continuation handling. Here the existing
tokenizer already identifies complete reports. Only the ESC and Alt
fallbacks can still be incomplete. Keep split focus, clipboard and paste
routing intact. A broader shortcut for sequences ending in u was rejected
because it could also pass a malformed theme report to the key handler.

Six alternating process pairs per Node. For 16 SGR moves per read, the
decoder took 3.54 → 1.00 µs on Node 22, 3.53 → 1.00 on 24 and 3.51 → 1.03
on 26. Node 24 CPU was 3.53 → 1.01 µs per batch, about 4.5 → 16 million
reports/s elapsed. The harness verifies event content and boundaries
before timing. No terminal writes or Chrome events are included. A single
move through the actual input queue with a mock CDP client took 824 → 598 ns
on Node 24. Two reads for one report cost 0.71 → 0.73 µs in the decoder.
16 KiB paste time varied (1.26 → 1.37 µs on 24, 1.39 → 1.18 µs on 22).
Separate split-point checks agreed on 4,888 chunks on Node 22 and 24.

Repeat the setup above with `b4f2b36` as base, then run:

```sh
node scripts/v8/compare-ui.mjs "$base" . 6 'input/|paste/(short|16k)'
for root in "$base" .; do
  node --trace-opt --print-opt-code --print-opt-code-filter=read \
    scripts/v8/ui.mjs "$root" 'input/(letter|mixed|mouse|burst|split)'
done
```

Both versions reached TurboFan in all six environments. The last Node 24
instruction sizes for read were 12,632 → 8,248 B on x64 and 10,768 → 7,208 B
on ARM64.

## Inline output buffer reuse deferred

On `782134c`, revisited the
[earlier prototype](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/scripts/v8/inline.patch)
after reviewing timg and SonicBoom. Retain at most one 8 MiB backing
store, only after synchronous completion. With Node 24 and 1 MiB
frames, writeBuffer dominated the baseline CPU profile (2,382 of 2,652
samples). The [PTY test](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/scripts/v8/tty-test.py)
and tty-run.mjs from that revision matched the entire output, including
a slow reader. The ownership test also passed.

Five alternating pairs on Node 24 lowered CPU per 256 KiB frame from 1.86
to 1.73 ms but 1 MiB elapsed time varied. Repeated on all three versions
with reader pinned to CPU 10 and writer to 14, 128 frames at 256 KiB and
56 at 1 MiB per process after 16 warmups. On Node 26, 1 MiB elapsed time
increased in all five pairs (median 16.29 → 17.35 ms, p95 18.54 → 19.99 ms).
Keep the existing allocation policy. No SSH link or terminal renderer was
involved.
