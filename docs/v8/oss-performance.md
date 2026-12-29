# Performance experiments from the OSS index

The [index](../oss-references.md) links to the upstream code. Results below
are for casty on Ryzen 9 5950X, Linux x64 under WSL 2, Node 22.24.0,
24.18.0 and 26.15.1. ARM64 runs under QEMU 11.1.4 check code generation
and output only. Machine load varies. Compare paired runs and keep small differences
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

## Consecutive deletions

At `86ab001` a separate Node 24 CPU profile of `delete/(jp|middle|search)`
with repeat count 4 had 274 of 2,874 samples in `graphemeAt` and 245 in
`_searchInput`. [unicode-segmenter](https://github.com/cometkim/unicode-segmenter/blob/5d3c7380a85bf518cb9937427926c27a2159313d/src/grapheme.js#L298-L334)
avoids creating segment objects for counting. Here the previous redraw
already has the segments. Subtract the last segment length or sum the
preceding UTF-16 lengths for an interior boundary. The search cursor
is always at the end. Fall back to segmentation if the cache is missing,
stale or sanitized, since a displayed CRLF can occupy one space.

Use the setup above with `86ab001`. Repeat the following on x64 with
each Node version, adjusting the CPU list for the host.

```sh
filter='^delete/|^type/|^erase/backspace/|^insert/(url|jp|combining)'
CASTY_BENCH_REPEAT=2 taskset -c 10,12,14,16 node scripts/v8/compare-ui.mjs "$base" . 6 "$filter"
node scripts/v8/cli.mjs "$base" . edit 12
```

Time per deletion in µs includes seeding the row every 48 keys. Each
case improved in 17 of 18 pairs.

| Node | Japanese at end | Emoji and accents in middle | Japanese in search |
|---|---:|---:|---:|
| 22 | 25.63 → 15.79 | 48.20 → 35.78 | 26.46 → 18.62 |
| 24 | 13.15 → 8.57 | 22.57 → 17.29 | 14.36 → 8.33 |
| 26 | 21.77 → 13.52 | 40.69 → 25.81 | 20.83 → 15.42 |

Node 24, Japanese at end, took 13.30 → 8.97 CPU µs, about 76,000 →
117,000 keys/s elapsed at 264,240 B per 1,920 keys. ASCII was slightly
slower on 24 (0.66 → 0.70 µs). Resetting the text before every mixed
Backspace misses the boundary cache and took 8.05 → 9.02 µs on 24.
Another 11,250 operations per version matched in review, including
stale metrics, search callbacks and text around the cache limit.

Trace `handleInput` with `'^delete/|^erase/backspace/|^type/ascii'`
and repeat count 1. Both revisions reached TurboFan in all six
environments. Node 24 instruction sizes were 5,240 → 5,184 B on x64
and 4,856 → 4,824 B on ARM64.

With Node 24 and Chrome 159, Backspace at the end of 1,024 Japanese
characters improved in 11 of 12 CLI pairs. The median of p50s went
from 389 to 326 µs and p95 from 606 to 525 µs. A 48-grapheme mixed
string changed little (159 → 151 µs, p95 218 → 223 µs). ASCII varied
in both directions. Here short URL p50 was 119 → 124 µs and long ASCII
116 → 122 µs. The suite was running during this comparison.

## Combined check

Compare the final implementation with `b073d02` using the setup in
[Unicode editing](#unicode-editing) and the default repeat count.
The figures below compare the whole series. Individual savings cannot
be added.

```sh
filter='arrows/|type/|^delete/|tabs/(long|short|common|emoji|resize)|dialog/|input/|paste/edit|insert/(tiny|url|paste|combining)'
node scripts/v8/cli.mjs "$base" . arrows 5
node scripts/v8/compare-ui.mjs "$base" . 6 "$filter"
node scripts/e2e/input.mjs
```

Node 24 and Chrome 159, key write to complete row on a pipe, µs.
Each pair starts two fresh processes. The timed section has 480 keys
per case after 140 warmups. No physical display is included.

| Cursor movement | Median of p50s | Median of p95s | Faster p50 |
|---|---:|---:|---:|
| 1,024 wide characters | 438 → 114 | 671 → 160 | 5/5 |
| Same after `/b ` | 380 → 106 | 553 → 152 | 5/5 |
| Five Japanese characters | 118 → 111 | 167 → 153 | 4/5 |
| Short ASCII URL | 108 → 117 | 162 → 184 | 2/5 |

Node 24 isolated UI medians in µs per operation, excluding terminal
I/O. A burst is 16 mouse reports per read. A split is one report in
two reads. The paste includes queue dispatch and a redraw.

| Operation | Elapsed | CPU | Faster elapsed |
|---|---:|---:|---:|
| Type Japanese | 26.81 → 11.25 | 28.51 → 14.62 | 6/6 |
| Backspace in Japanese | 20.74 → 9.82 | 21.94 → 10.73 | 6/6 |
| Delete inside mixed text | 44.58 → 18.54 | 45.66 → 24.34 | 6/6 |
| Paste 16 KiB | 55.13 → 38.06 | 67.63 → 47.73 | 6/6 |
| Mixed dialog | 282.54 → 33.22 | 319.21 → 61.75 | 6/6 |
| Long Japanese tab titles | 91.54 → 63.46 | 106.96 → 74.28 | 6/6 |
| Mouse burst | 3.02 → 0.79 | 3.02 → 0.79 | 6/6 |
| Split mouse report | 0.58 → 0.60 | 1.32 → 1.24 | 2/6 |

The Chrome input replay delivered all 480 key events in order and the
full 12,000 px wheel delta. Key p95 in ms was 2 idle, 3 during animation,
2 with hover and 60 with wheel input, in line with the [previous
wheel results](../../test/README.md). This replay starts after decoding.

## Input queue representation deferred

At `db546e4`, we reviewed [Denque's ring buffer](https://github.com/invertase/denque/blob/v2.1.0/index.js#L106-L150)
for `drainInput`. In a separate Node 24 replay of
`scripts/e2e/input.mjs`, we recorded `inputQueue.length` just before each
normal shift, resetting the histogram for each mode. Every dequeue
saw length one at idle, during animation and with hover. With wheel
input the median was 11, p95 was 14 and maximum was 16 over 181
dequeues. This instrumented run under load delivered 11,900 of
12,000 px. The queue can drop stale wheel events.

For a favorable estimate, we timed just a shift and push at constant
length in six alternating pairs of fresh Node 24 processes. Cycle
through 128 objects, sum each removed object's ID, warm both loops
for 200,000 iterations and time one million. Our fixed 32-slot prototype
clearing each consumed reference took 1.9 ns at depth one and 1.8 ns
at 16. Arrays took 13.0 and 13.1 ns. Even saving 12 ns for all 181
dequeues would save about 2 µs over the whole wheel replay. Our prototype
also lacks the required filtering, indexed removal and growth.
Keep the existing array. Revisit if a trace finds much longer queues.

With the tested workloads, the remaining large costs include Chrome
input completion, native terminal writes and segmentation of changed
text. Further frame changes need evidence beyond these UI workloads.
See the [PNG and CDP decisions](decisions.md) for counterexamples.

## Validation

At `db546e4` the combined filter selected 30 workloads. Run
`node scripts/v8/ui.mjs "$root" "$filter" --verify` against both
`b073d02` and the trial, using the same harness. Their output digests
matched on Node 22, 24 and 26, on x64 and emulated ARM64. The digests
also matched between architectures for each Node version.

The [throttled PTY replay](../../scripts/e2e/tty-input.py) passed
with plain and tmux-wrapped bytes. This exercise verifies that input
can be delivered during output. The frame writer was unchanged.

With `CASTY_TEST_HEADLESS_SHELL` set as above, `node --test` on Linux
x64 passed 439 tests and skipped five native Kitty and macOS checks on
each Node version. One Node 26 run with concurrent experiments failed
the continuous hover color assertion for cell coordinates. It passed
on a full rerun without those experiments during the hover check.
The cause is unresolved. No timeout or rendering threshold changed.
