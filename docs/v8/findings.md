# Reading a hot loop in V8

[日本語](findings.ja.md) · [Results](README.md)

A PNG Up byte is a difference from the byte above it. In a crop, the
first row loses that reference. The rest can keep their original deltas.
See [prefix and crop](../../lib/png-patch.js).

1. **Do less work first.** If the previous row covers every requested
   byte and belongs to the same base, count how many rows separate it
   from the target. When closer than the top, copy that span and move
   down by adding deltas or up by subtracting them. Never copy across
   a gap in a partially reconstructed row.
2. **Count stores.** Four additions modulo 256 can share one final byte
   store. TurboFan on ARM64 loaded four input bytes and one accumulator
   byte and stored once. The x64 loop had the same access pattern. This
   assumes wrapping bytes. Clamped arrays and floating-point sums have
   different semantics.
3. **Check the caller.** Measure both directions and the final zero to
   three rows. Inspect the generated code separately from timing. An
   isolated loop can dominate a microbenchmark and barely register in
   a Worker that spends most of its time in zlib.
4. **Count opportunities.** A queue that suspends comparisons after
   misses can skip the optimized code entirely. Include the cost of
   detection and measure latency at the page as well as the terminal.

[Assembly and controls](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/field.ja.md) · [More Node examples](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/recommendations.md) · [x64 replication](https://github.com/sanohiro/casty/pull/117)
