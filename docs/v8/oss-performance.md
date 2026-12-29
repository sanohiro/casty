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

A final three-pair CLI check of the editor above still improved the
long Japanese p50 (557 → 167 µs), but short URL p50 reversed (131 → 168 µs).
No claim of faster ASCII editing.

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

## Mixed dialog pagination

The first profile above put 665 samples in dialogPageStarts. Starting
at `c0eb0f6`, use the same edge handling as textWidth. Like
[Bun](https://github.com/oven-sh/bun/blob/dab3439b11934ae6b0d43a7aa57f18eb7a420723/src/jsc/bindings/stringWidth.cpp#L901-L948),
keep a neighboring ASCII character for boundary decisions. Count whole
ASCII pages at either end and stop measuring width after overflow.
The latter avoided a second full scan on Japanese messages, where the
ASCII change alone had mixed results. On resize the lower bound only
needs refreshing if the new width can accommodate it.

Run the UI comparison above with `c0eb0f6`, `CASTY_BENCH_REPEAT=2` and
`'dialog/|prompt/'`. All 18 pairs improved on 1,024 ASCII characters,
three Japanese characters and 1,024 more ASCII characters. Time per
dialog in µs went from 1,194 → 37 on Node 22, 296 → 30 on 24 and
296 → 26 on 26. Node 24 CPU was 314 → 36 µs, elapsed throughput
3,380 → 33,800/s, 177 B each. The all-Japanese case went from 64 → 46 µs
on 24. ASCII alone varied slightly (Node 22, 30.9 → 31.5 µs).
A separate 32,832 layouts per version agreed on page boundaries,
labels and selected page, including one-column windows and resizes.

Trace `dialogPageStarts` with `'dialog/'` and repeat count 1. On both
architectures the baseline reached TurboFan, as did the trial on 22 and
24. The Node 26 trial reached Maglev and began compiling for TurboFan.
The trial increased Node 24 instruction sizes from 5,048 → 9,168 B on
x64 and 4,600 → 7,936 B on ARM64. After review the remaining space
calculation and the enlargement check were simplified.

## Paste and search

The Node 24 insertion profile included 240 control-regexp samples across
three stacks out of 2,271 samples. Like the clean-input case in entities,
avoid repeating work on sanitized text. Move paste trimming into the
common insertion path after sanitization. Search already counts the final
query. The intermediate prefix count was unused.

Use the UI comparison with `e1457de`, six pairs, `CASTY_BENCH_REPEAT=2`
and `'insert/(tiny|url|paste|mixed|combining)|paste/edit'`.
The 16 KiB paste through the input queue and redraw improved in all 18
pairs. Elapsed µs were 72 → 51, 52 → 41 and 44 → 38 in Node version
order. On 24 this was 65 → 52 CPU µs and 19,300 → 24,200 pastes/s
with 112 output bytes per operation. Direct 64 KiB insertion improved
in 15 pairs. A combining mark typed after an ASCII letter was slower
on 26 (10.34 → 11.04 µs). Separately changing the printable ASCII
regexp slowed 64 KiB insertion on 22, so it stays unchanged.

Trace `_insert` with `'insert/tiny|insert/url|insert/paste|insert/mixed'`.
Both versions reached TurboFan in all six environments. Node 24 code
grew from 5,292 → 5,500 B on x64 and 4,612 → 4,808 B on ARM64.

## Tab label truncation

The initial CPU profile had 873 samples in padEndByWidth. When an
overflowing Unicode label leaves only printable ASCII before the ellipsis,
the remaining width is known, including the one-cell ellipsis. Avoid the
second ICU pass. Keep the existing grapheme logic for all other prefixes.

Use `a066185`, five pairs, `CASTY_BENCH_REPEAT=2` and `'tabs/'`. All 15
pairs improved for both long Japanese and emoji titles. These cases
alternate a leading ASCII character in 30 titles in 80 columns. On Node
24 the long case took 96 → 59 µs per row, 108 → 64 CPU µs, about
10,400 → 17,100 rows/s and 640 bytes/row. Resizing was mixed (Node 22,
140 → 153 µs, Node 26, 35 → 32 µs). The comparison checks the actual
terminal byte stream. Another 16,640 truncations per version matched
including whitespace, combining marks, flags and isolated surrogates.

Trace `padEndByWidth` with `'tabs/short|tabs/common|tabs/long|tabs/emoji'`
at repeat count 1. Both architectures reached TurboFan except for the
Node 26 trial (last compilation Maglev). Node 24 instruction sizes
were 5,344 → 5,200 B on x64 and 5,032 → 4,960 B on ARM64.

## Growing Unicode edits

Starting at `9fb1a3a`, avoid looking up an already known end position.
Count the new graphemes once and share the measurements with the next
draw. A regional indicator or a joiner can change the last grapheme.
Never derive the new count by adding the length of the suffix.

Use six pairs and `'type/|insert/(url|tiny|paste|jp|combining)|paste/edit'`.
The type cases clear the line every 64 keys. Both Japanese and emoji
improved in all 18 pairs. For Japanese, including the clears, each run
of 1,200 keys wrote 168,714 bytes. Medians in µs/key follow.

| Node | Elapsed | CPU | Keys/s |
|---|---:|---:|---:|
| 22 | 54.29 → 24.08 | 58.48 → 28.73 | 18,420 → 41,530 |
| 24 | 68.00 → 25.17 | 75.94 → 31.96 | 14,710 → 39,730 |
| 26 | 42.47 → 18.04 | 49.54 → 22.87 | 23,550 → 55,430 |

An early version scanned large pastes for non-ASCII before checking
the cache limit. Node 22 paste time increased from 51 to 58 µs. Check
the limit first. Short ASCII typing still varied (0.81 → 0.84 µs on 22).
The suite ran concurrently with some of these comparisons. Node 24
paste/edit increased from 64 to 77 µs under load. In a separate run
against `b073d02` it went from 62 to 49 µs. A further 12,000 mixed
editing operations per version matched the original output and cursor,
including search, prompts and resizing.

Trace `_insert` with `'type/|insert/url|insert/jp'`. Both revisions
reached TurboFan on all six combinations. Node 24 code sizes were
8,112 → 7,676 B on x64 and 7,448 → 4,820 B on ARM64.
