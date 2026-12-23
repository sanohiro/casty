"""Build isolated Worker variants. No changes to the sender or installed package."""
from pathlib import Path

root = Path(__file__).resolve().parents[2]

four = """
function lookupCrop(slot, raw, width) {
  const state = cropSlots[slot] ??= { keys: [], entries: [], depth: 1, misses: 0 };
  // Estimate the cycle from cheap samples even while storage is paused.
  // A false period may evict a useful entry but cannot authorize reuse.
  const sample = raw.readUInt32LE(raw.length >>> 1);
  const period = state.keys.indexOf(sample) + 1;
  state.keys.unshift(sample);
  if (state.keys.length > 4) state.keys.pop();
  if (period) state.depth = period;
  for (const entry of state.entries) {
    if (entry.width === width && entry.raw.equals(raw)) {
      state.misses = 0;
      return entry.png;
    }
  }
  // A four-state loop needs a fifth observation to reveal its period.
  if (++state.misses > 4 && !period) {
    state.entries.length = 0;
    state.pause = true;
    return;
  }
  state.pause = false;
  // The caller prepends the newly compressed crop after this miss.
  state.entries.length = Math.min(state.entries.length, state.depth - 1);
}
"""

history = """
// Hold one common prefix and exact suffixes only for this seed and geometry.
let memo;
function rememberPNG(data, cols, rows, wireSize, slowFull) {
  // Identical pixels can yield different patch rectangles or area limits
  // after a grid or link change. The message handler clears memo on rebase.
  if (!memo || memo.cols !== cols || memo.rows !== rows || memo.slowFull !== slowFull) {
    memo = {cols, rows, slowFull, prefix: copyBytes(data.subarray(0, 256*1024)),
            entries: new Map(), bytes: 0};
  }
  const {prefix, entries} = memo;
  if (prefix.length !== 256*1024 || data.length < prefix.length ||
      data.compare(prefix, 0, prefix.length, 0, prefix.length)) return;
  const tail = data.subarray(prefix.length);
  // The key only selects a candidate. Comparing the prefix above and the
  // entire tail below proves the PNG is identical before we skip inflation.
  const entry = entries.get(wireSize);
  if (entry && entry.tail.equals(tail)) {
    return {patch: clonePatches(entry.patch)};
  }
  return {save(patch) {
    const size = tail.length + patch.reduce((n, p) => n + p.data.length, 0);
    if (size > 512*1024) return;
    if (entry) {
      entries.delete(wireSize);
      memo.bytes -= entry.size;
    }
    // Leave room for a 256 KiB shared prefix within a 4 MiB byte budget.
    // The count cap bounds metadata separately and spans the 12-frame fixture.
    while (entries.size >= 16 || memo.bytes + size > 3840*1024) {
      const key = entries.keys().next().value;
      memo.bytes -= entries.get(key).size;
      entries.delete(key);
    }
    entries.set(wireSize, {tail: copyBytes(tail), patch: clonePatches(patch), size});
    memo.bytes += size;
  }};
}
function clonePatches(patch) {
  // Both insertion and replay must survive transfer of the reply buffers.
  return patch.map(p => ({...p, data: copyBytes(p.data)}));
}
"""


def build(folder, mode):
    # Keep controls independent. See docs/v8/retention.md for the paired runs.
    source = (root/'lib/png-patch.js').read_text()
    if mode == 'view':
        # Test whether one ARM64 word load pays for constructing a DataView.
        source = source.replace('raw.readUInt32LE(raw.length >>> 1)',
            'new DataView(raw.buffer, raw.byteOffset, raw.length).getUint32(raw.length >>> 1, true)')
    elif mode in ('four', 'combined', 'gated', 'shape'):
        source = source[:source.index('function lookupCrop')] + four + source[source.index('function crop('):]
        source = source.replace('cropSlots[slot].last = { width, raw: copyBytes(raw), png: copyBytes(png) };',
            'cropSlots[slot].entries.unshift({ width, raw: copyBytes(raw), png: copyBytes(png) });')
    elif mode not in ('memo','short','keyed'):
        raise ValueError(mode)
    if mode == 'shape':
        # Isolate late property creation as a possible cause of the wrong-map exit.
        source = source.replace('depth: 1, misses: 0', 'depth: 1, misses: 0, pause: false')
    if mode in ('memo','short','keyed','combined','gated'):
        # The fixtures share 257,997 bytes, just short of 256 KiB. Keep
        # the original miss as a control. 224 KiB is a trial value only.
        cache = history if mode == 'memo' else history.replace('256*1024','224*1024')
        if mode in ('keyed','combined','gated'):
            cache = cache.replace('  const entry = entries.get(wireSize);', '''
  // Lengths often collide. Sample the last IDAT CRC just before IEND
  // in these Chrome PNGs to reduce overwrites, never to prove equality.
  const key = wireSize + ':' + data.readUInt32BE(data.length - 16);
  const entry = entries.get(key);''').replace('entries.delete(wireSize)', 'entries.delete(key)').replace('entries.set(wireSize,', 'entries.set(key,')
        if mode == 'gated':
            cache = cache.replace('let memo;', 'let memo; const recentKeys = [];')
            cache = cache.replace('  if (!memo', '''
  // Defer copying until a key returns within the history window. This
  // trades the first possible hit for fewer copies on one-off images.
  const signal = wireSize + ':' + data.readUInt32BE(data.length - 16);
  const repeated = recentKeys.includes(signal);
  recentKeys.push(signal);
  if (recentKeys.length > 16) recentKeys.shift();
  if (!repeated) return;
  if (!memo''')
        # Cached coordinates and pixels describe differences from one visible
        # base. Invalidate them on every seed, discard, full frame or error.
        source = source.replace('let base;',cache+'\nlet base;').replace('cropSlots.length = 0;', 'memo = null; cropSlots.length = 0;')
        source = source.replace('    frame = decode(data);', """    const hit = local && data.buffer && data.length >= 256*1024 && data.length <= 768*1024
      ? rememberPNG(Buffer.from(data.buffer, data.byteOffset, data.byteLength), cols, rows, wireSize, slowFull)
      : null;
    if (hit?.patch) {
      patch = hit.patch;
    } else {
    frame = decode(data);""").replace('    // Release the disposable', '''    if (patch && hit) hit.save(patch);
    }
    // Release the disposable''')
        if mode == 'gated':
            source = source.replace('memo = null;', 'recentKeys.length = 0; memo = null;')
    path = folder/'lib/png-patch.js'
    path.parent.mkdir(parents=True)
    path.write_text(source)
    (folder/'package.json').write_text('{"type":"module"}')
    return path
