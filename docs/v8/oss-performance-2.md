# Second pass through the OSS index

The baseline is `c6fe333`, after the [first pass](oss-performance.md).
For upstream sources by operation, see the [index](../oss-references.md).
Times are local to a Ryzen 9 5950X running Linux x64 under WSL 2 with
Node 22.24.0, 24.18.0 and 26.15.1. ARM64 Node runs under QEMU check
output and generated code only. Use separate untraced processes for
timings. Run the current harness against both revisions.

```sh
base=$(mktemp -d)
git archive c6fe333 lib bin package.json | tar -xf - -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
```

## Terminal window title

A Node 24 CPU profile of `title/` with three repetitions at 150 µs
intervals put 1,674 of 2,815 samples in windowTitle. Long titles used
to visit every grapheme up to the terminal's byte limit. [V8's
containing implementation](https://github.com/v8/v8/blob/13.8.258.31/src/objects/js-segments.cc#L62-L90)
can ask ICU for a single boundary, including when the index lands on a
trailing surrogate. After sanitizing, slice ASCII directly. Otherwise
binary search the first overflowing UTF-16 prefix and keep everything
before its last grapheme. The search needs at most eight byte counts.

An earlier [encodeInto](https://github.com/nodejs/node/blob/v24.18.0/lib/internal/encoding.js#L360-L370)
trial lost valid text in 20 of 22,733 cases on Node 26. With U+0600
repeated 123 times followed by ab, the 247-byte destination took only
246 bytes. The final implementation matched all 22,733 titles on each
version. The harness compares the resulting UTF-8 bytes. Tests also check
raw strings, combining marks, flags, ZWJ sequences and lone surrogates.

```sh
CASTY_BENCH_REPEAT=2 node scripts/v8/compare-ui.mjs "$base" . 6 '^title/'
for root in "$base" .; do
  node --trace-opt --print-opt-code --print-opt-code-filter=windowTitle \
    scripts/v8/ui.mjs "$root" '^title/'
done
```

Median elapsed µs per new title, including UTF-8 sizing of the result.
Cached redraws bypass this function. All 18 pairs improved for each
overflowing case. This measures title creation before terminal I/O.

| Node | Short ASCII | 256 ASCII | 255 Japanese + prefix | 51 emoji + prefix |
|---|---:|---:|---:|---:|
| 22 | 0.13 → 0.12 | 83.64 → 0.41 | 35.05 → 5.41 | 15.09 → 4.99 |
| 24 | 0.16 → 0.13 | 23.21 → 0.50 | 10.72 → 4.44 | 6.82 → 3.88 |
| 26 | 0.16 → 0.14 | 22.56 → 0.41 | 12.90 → 4.45 | 7.25 → 3.81 |

For the Japanese case on 24, CPU was 10.73 → 5.08 µs and elapsed
throughput 93,000 → 225,000 titles/s with 255 B each. Both revisions
reached TurboFan in all six environments. Final Node 24 instruction
sizes were 3,628 → 3,556 B on x64 and 3,272 → 1,096 B on ARM64.
