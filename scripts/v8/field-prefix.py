"""Replace only the inner prefix expansion in a disposable Worker."""
from pathlib import Path
import sys
root=Path(sys.argv[1])
src=(root/'base.mjs').read_text()
a=src.index('    for (let line = 0; line < y; line++)',src.index('function expand('))
b=src.index('\n  }',a)
for name,body in [('four','''    // Four independent rows share a destination. Truncating once
    // preserves the sum modulo 256 and reduces stores to the same byte.
    const dst = row.bytes;
    let line = 0;
    for (; line + 4 <= y; line += 4) {
      const a = line * stride + 1, b = a + stride, c = b + stride, d = c + stride;
      for (let i = from; i < to; i++)
        dst[i] += pixels[a+i] + pixels[b+i] + pixels[c+i] + pixels[d+i];
    }
    for (; line < y; line++) {
      const src = line * stride + 1;
      for (let i = from; i < to; i++) dst[i] += pixels[src+i];
    }'''),('packed','''    // Sum four independent bytes. The low seven bits cannot carry
    // into the next lane. XOR restores the missing high bits modulo 256.
    const dst = row.bytes;
    const input = new DataView(pixels.buffer, pixels.byteOffset, pixels.length);
    const output = new DataView(dst.buffer, dst.byteOffset, dst.length);
    for (let line = 0; line < y; line++) {
      const src = line * stride + 1;
      let i = from;
      for (; i + 4 <= to; i += 4) {
        const x = input.getUint32(src + i, true), z = output.getUint32(i, true);
        const sum = (x & 0x7f7f7f7f) + (z & 0x7f7f7f7f);
        output.setUint32(i, sum ^ ((x ^ z) & 0x80808080), true);
      }
      for (; i < to; i++) dst[i] += pixels[src+i];
    }''')]:
    (root/(name+'.mjs')).write_text(src[:a]+body+src[b:])

# Restrict reuse to spans entirely materialized on the same decoded base.
# The last row is enough to follow downwards AND upwards motion without
# growing the cache. Subtract Up deltas when moving towards the top.
near=src[:a]+'''    const dst = row.bytes;
    let first = 0, last = y, reverse = false;
    const prior = base.lastPrefix;
    if (prior && prior.y !== y && Math.abs(prior.y - y) < y &&
        prior.row.spans.some(span => span[0] <= from && span[1] >= to)) {
      prior.row.bytes.copy(dst, from, from, to);
      first = Math.min(prior.y, y);
      last = Math.max(prior.y, y);
      reverse = prior.y > y;
    }
    if (reverse) {
      for (let line = first; line < last; line++) {
        const src = line * stride + 1;
        for (let i = from; i < to; i++) dst[i] -= pixels[src + i];
      }
    } else {
      for (let line = first; line < last; line++) {
        const src = line * stride + 1;
        for (let i = from; i < to; i++) dst[i] += pixels[src + i];
      }
    }'''+src[b:]
near=near.replace('  return row.bytes;', '''  if (base.lastPrefix?.row !== row) base.lastPrefix = { y, row };
  return row.bytes;''')
(root/'near.mjs').write_text(near)
(root/'eight.mjs').write_text(src.replace('cache.size === maxPatches','cache.size === 8'))
# Keep the counters out of timed Workers. Count requested byte additions,
# including gaps that cannot be served by the previous materialized span.
counted=near.replace('let base;', '''const stats = {requests:0,gaps:0,hits:0,reverse:0,baseline:0,actual:0,copied:0};
process.on('exit', () => console.log(JSON.stringify(stats)));
let base;''').replace('  const cache = base.prefixes', '''  stats.requests++;
  const cache = base.prefixes''').replace('    if (reverse) {','''    stats.gaps++;
    stats.baseline += (to - from) * y;
    stats.actual += (to - from) * (last - first);
    if (first) {
      stats.hits++;
      stats.copied += to - from;
      if (reverse) stats.reverse++;
    }
    if (reverse) {''')
(root/'counted.mjs').write_text(counted)
# Combine the two changes without a direction branch inside the byte loop.
# A cached row must cover the whole gap. Copying only partial spans could
# silently carry uninitialized values into the reconstructed first row.
combo=near
for op in ('+=','-='):
    plain='''      for (let line = first; line < last; line++) {
        const src = line * stride + 1;
        for (let i = from; i < to; i++) dst[i] OP pixels[src + i];
      }'''.replace('OP',op)
    assert combo.count(plain)==1
    combo=combo.replace(plain,'''      let line = first;
      for (; line + 4 <= last; line += 4) {
        const a = line * stride + 1, b = a + stride, c = b + stride, d = c + stride;
        for (let i = from; i < to; i++)
          dst[i] OP pixels[a+i] + pixels[b+i] + pixels[c+i] + pixels[d+i];
      }
      for (; line < last; line++) {
        const src = line * stride + 1;
        for (let i = from; i < to; i++) dst[i] OP pixels[src + i];
      }'''.replace('OP',op))
(root/'combo.mjs').write_text(combo)

# Keep the candidate independent of unrelated changes on research branches.
from difflib import unified_diff
commented=combo.replace('    const prior = base.lastPrefix;', '''    // Up stores a difference from the row above. Start at the last
    // reconstructed row only when it covers the entire missing span.
    // A different base has its own cache, even at the same dimensions.
    const prior = base.lastPrefix;''').replace('    if (reverse) {','''    // Moving up subtracts deltas. Group four rows before the byte store:
    // truncation modulo 256 is equivalent after each add or after all four.
    // Keep the direction check outside the inner loop.
    if (reverse) {''')
(root/'candidate.patch').write_text(''.join(unified_diff(src.splitlines(True),commented.splitlines(True),
    fromfile='a/lib/png-patch.js',tofile='b/lib/png-patch.js',n=2)))

# On alternating columns the most recent row may cover the other side.
# Search only existing entries. Never use gaps from an incomplete span.
begin=combo.index('    const prior = base.lastPrefix;')
end=combo.index('      prior.row.bytes.copy',begin)
nearest=combo[:begin]+'''    let best = y, source, origin;
    for (const [height, candidate] of cache) {
      const distance = Math.abs(height - y);
      if (distance && distance < best &&
          candidate.spans.some(span => span[0] <= from && span[1] >= to)) {
        best = distance;
        source = candidate;
        origin = height;
      }
    }
    if (source) {
'''+combo[end:]
nearest=nearest.replace('prior.row.bytes.copy','source.bytes.copy').replace('prior.y','origin')
nearest=nearest.replace('  if (base.lastPrefix?.row !== row) base.lastPrefix = { y, row };\n','')
(root/'nearest.mjs').write_text(nearest)
