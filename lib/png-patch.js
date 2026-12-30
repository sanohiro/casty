// Compare Chrome's PNGs off the input thread. Every update is relative to one
// full base, independent of skipped or retired overlays.
import { parentPort } from 'node:worker_threads';
import zlib, { inflateSync, deflateSync } from 'node:zlib';

// Node 22.0 and 22.1 lack zlib.crc32. Build the PNG table only there.
function pngChecksum() {
  const table = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n;
  });
  return bytes => {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
    return (~crc) >>> 0;
  };
}
const crc32 = zlib.crc32 ?? pngChecksum();

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const iend = Buffer.from('0000000049454e44ae426082', 'hex');
const maxPatches = 3;
const maxBands = 16; // At most 105 ways to cut the bands into three groups.

// Chrome's fast PNG path emits opaque 8-bit RGB with the Up filter.
// Preserve other encodings and color profiles by forwarding them whole.
let scratch, deltas, zeros;
function unpack(data) {
  if (typeof data !== 'string') return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const bytes = Math.ceil(data.length * 0.75);
  if (!scratch || scratch.length < bytes) scratch = Buffer.allocUnsafe(bytes);
  return scratch.subarray(0, scratch.write(data, 'base64'));
}

function decode(data) {
  const png = unpack(data);
  if (png.length < 33 || !png.subarray(0, 8).equals(signature) || png.toString('ascii', 12, 16) !== 'IHDR' ||
      png.readUInt32BE(8) !== 13 || png.readUInt32BE(24) !== 0x08020000 || png[28]) return;
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const stride = 1 + width * 3, size = height * stride;
  if (!width || !height || width > 16384 || height > 16384 || size > 32 * 1024 * 1024) return;
  // Preserve transferred PNGs for local full-frame output. A single IDAT
  // can be inflated directly, multiple chunks share the worker scratch space.
  let compressed = 0, payload;
  for (let at = 33; ; ) {
    if (at + 12 > png.length) return;
    const length = png.readUInt32BE(at);
    const tag = png.readUInt32BE(at + 4);
    if (tag === 0x49454e44) break; // IEND
    if (tag !== 0x49444154 || at + 12 + length > png.length) return; // IDAT
    if (!payload) payload = png.subarray(at + 8, at + 8 + length);
    else {
      if (payload !== scratch) {
        if (!scratch || scratch.length < png.length) scratch = Buffer.allocUnsafe(png.length);
        payload.copy(scratch);
        payload = scratch;
      }
      png.copy(payload, compressed, at + 8, at + 8 + length);
    }
    compressed += length;
    at += length + 12;
  }
  if (!compressed) return;
  // One extra byte lets zlib finish in one allocation even at exact size.
  const pixels = inflateSync(payload.subarray(0, compressed), { maxOutputLength: size, chunkSize: Math.max(64, size + 1) });
  if (pixels.length !== size) return release({ pixels });
  const filter = pixels[0];
  if (filter !== 0 && filter !== 2) return release({ pixels });
  for (let row = stride; row < size; row += stride) {
    if (pixels[row] !== filter) return release({ pixels });
  }
  return { pixels, width, height, stride, filter, pngBytes: png.length };
}

// The row above each crop still matches the base. Cache only the spans
// we need, so a growing line of text near the bottom need not sum the
// entire column history again on every keystroke.
function prefix(base, y, start, end) {
  const cache = base.prefixes ??= new Map();
  const { pixels, stride } = base;
  let row = cache.get(y);
  if (!row) {
    if (cache.size === maxPatches) cache.delete(cache.keys().next().value);
    row = { bytes: Buffer.alloc(stride - 1), spans: [] };
    cache.set(y, row);
  }
  function expand(from, to) {
    const dst = row.bytes;
    let first = 0, last = y, reverse = false;
    // Up stores a difference from the row above. Start at the last
    // reconstructed row only when it covers the entire missing span.
    // A different base has its own cache, even at the same dimensions.
    const prior = base.lastPrefix;
    if (prior && prior.y !== y && Math.abs(prior.y - y) < y &&
        prior.row.spans.some(span => span[0] <= from && span[1] >= to)) {
      prior.row.bytes.copy(dst, from, from, to);
      first = Math.min(prior.y, y);
      last = Math.max(prior.y, y);
      reverse = prior.y > y;
    }
    // Moving up subtracts deltas. Group four rows before the byte store:
    // truncation modulo 256 is equivalent after each add or after all four.
    // Keep the direction check outside the inner loop.
    if (reverse) {
      let line = first;
      for (; line + 4 <= last; line += 4) {
        const a = line * stride + 1, b = a + stride, c = b + stride, d = c + stride;
        for (let i = from; i < to; i++)
          dst[i] -= pixels[a+i] + pixels[b+i] + pixels[c+i] + pixels[d+i];
      }
      for (; line < last; line++) {
        const src = line * stride + 1;
        for (let i = from; i < to; i++) dst[i] -= pixels[src + i];
      }
    } else {
      let line = first;
      for (; line + 4 <= last; line += 4) {
        const a = line * stride + 1, b = a + stride, c = b + stride, d = c + stride;
        for (let i = from; i < to; i++)
          dst[i] += pixels[a+i] + pixels[b+i] + pixels[c+i] + pixels[d+i];
      }
      for (; line < last; line++) {
        const src = line * stride + 1;
        for (let i = from; i < to; i++) dst[i] += pixels[src + i];
      }
    }
  }
  // Sum only gaps in the requested span. Distant crops often share a row.
  const spans = row.spans;
  let i = 0;
  while (i < spans.length && spans[i][1] < start) i++;
  const first = i;
  let left = start;
  while (i < spans.length && spans[i][0] <= end) {
    const [from, to] = spans[i++];
    if (start < from) expand(start, from);
    left = Math.min(left, from);
    start = to;
  }
  if (start < end) expand(start, end);
  if (first === i || left !== spans[first][0] || end > start || i > first + 1)
    spans.splice(first, i - first, [left, Math.max(start, end)]);
  if (base.lastPrefix?.row !== row) base.lastPrefix = { y, row };
  return row.bytes;
}

function crop(base, { pixels, stride, filter }, x, y, width, height, cache) {
  // The decoded scanlines own their storage. Reuse the base64 scratch
  // buffer for each crop, including successive patches of the same frame.
  const rowBytes = width * 3, size = (rowBytes + 1) * height;
  if (!scratch || scratch.length < size) scratch = Buffer.allocUnsafe(size);
  const raw = scratch.subarray(0, size);
  for (let row = 0; row < height; row++) {
    const src = (y + row) * stride + 1 + x * 3, dst = row * (rowBytes + 1);
    raw[dst] = row ? filter : 0;
    pixels.copy(raw, dst + 1, src, src + rowBytes);
  }
  // Up stores each byte minus the one above it. Only the first row of
  // the crop needs reconstruction. All subsequent deltas remain valid.
  if (filter === 2 && y) {
    const above = prefix(base, y, x * 3, x * 3 + rowBytes);
    for (let i = 0; i < rowBytes; i++) raw[i + 1] += above[x * 3 + i];
  }
  // A popup can stay still while another band changes. Compare the exact
  // filtered rows after reconstructing the top edge. Cache once per base
  // so two moving bands never copy a new candidate on every miss.
  let body = base.compressed?.raw.equals(raw) ? base.compressed.body : null;
  if (!body) {
    body = deflateSync(raw, { level: 1 });
    if (cache && size + body.length <= 65536) {
      const saved = Buffer.allocUnsafeSlow(size + body.length);
      raw.copy(saved);
      body.copy(saved, size);
      base.compressed = { raw: saved.subarray(0, size), body: saved.subarray(size) };
    }
  }
  // One unpooled allocation can be transferred directly to the file writer.
  const png = Buffer.allocUnsafeSlow(57 + body.length);
  signature.copy(png);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12);
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.writeUInt32BE(0x08020000, 24);
  png[28] = 0;
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  png.writeUInt32BE(body.length, 33);
  png.write('IDAT', 37);
  body.copy(png, 41);
  png.writeUInt32BE(crc32(png.subarray(37, 41 + body.length)), 41 + body.length);
  iend.copy(png, 45 + body.length);
  return png;
}

// Check for a clean vertical strip between distant changes on the same
// rows. A dense image normally fails the first middle-span comparison.
function splitColumns(rect, frame, old, cw) {
  if (rect.w < cw * 8) return;
  const middle = splitAt(rect, frame, old, cw, 0.5);
  if (middle || rect.w < cw * 12) return middle;
  // A third sprite can cover the midpoint between two clean gaps.
  return splitAt(rect, frame, old, cw, 1 / 3) || splitAt(rect, frame, old, cw, 2 / 3);
}

function splitAt(rect, frame, old, cw, fraction) {
  const { pixels, stride } = frame;
  const { x, y, w, h } = rect;
  const middle = x + Math.floor(w / cw * fraction) * cw;
  let leftEnd = x, rightStart = x + w;
  for (let row = y; row < y + h; row++) {
    const start = row * stride + 1;
    const a = start + leftEnd * 3, b = start + rightStart * 3;
    if (!old.compare(pixels, a, b, a, b)) continue;
    const mid = start + middle * 3;
    if (old.compare(pixels, mid - cw * 3, mid + cw * 3, mid - cw * 3, mid + cw * 3)) return;
    if (old.compare(pixels, a, mid, a, mid)) {
      let end = mid;
      while (old[end - 1] === pixels[end - 1]) end--;
      leftEnd = Math.ceil((end - start) / (3 * cw)) * cw;
    }
    if (old.compare(pixels, mid, b, mid, b)) {
      let begin = mid;
      while (old[begin] === pixels[begin]) begin++;
      rightStart = Math.floor((begin - start) / (3 * cw)) * cw;
    }
  }
  if (leftEnd === x || rightStart === x + w || rightStart - leftEnd < w / 4) return;
  rect.w = leftEnd - x;
  return { x: rightStart, y, w: x + w - rightStart, h };
}

// Test a few rows before doing any byte arithmetic. Sampling can only
// select a full repaint. Every accepted patch has been checked exactly.
function broadChange(old, pixels, stride, height) {
  const edge = Math.ceil((stride - 1) / 8), center = Math.floor((stride - 1 - edge) / 2);
  for (let i = 1; i < 8; i += 2) {
    // Up often repeats the same filtered row across a flat block.
    // Look for one row with changes across the width of each sample.
    let changed = false;
    const y = Math.floor(height * i / 8);
    for (let row = y; row < Math.min(y + 8, height); row++) {
      const start = row * stride + 1, end = start + stride - 1;
      const mid = start + center;
      if (old.compare(pixels, start, start + edge, start, start + edge) &&
          old.compare(pixels, end - edge, end, end - edge, end) &&
          old.compare(pixels, mid, mid + edge, mid, mid + edge)) {
        changed = true;
        break;
      }
    }
    if (!changed) return false;
  }
  return true;
}

// Only merge consecutive bands. This keeps the row above each crop equal
// to the base even for Up-filtered PNGs. Try the previous first-two split
// first, so ties keep its layout and the combined area can never increase.
function mergeBands(bands) {
  function span(start, end, materialize = false) {
    let x = bands[start].x, right = x + bands[start].w;
    for (let i = start + 1; i < end; i++) {
      x = Math.min(x, bands[i].x);
      right = Math.max(right, bands[i].x + bands[i].w);
    }
    const y = bands[start].y, last = bands[end - 1];
    const w = right - x, h = last.y + last.h - y;
    return materialize ? { x, y, w, h } : w * h;
  }
  let best = Infinity, first, second;
  for (let i = 1; i < bands.length - 1; i++) {
    const left = span(0, i);
    for (let j = i + 1; j < bands.length; j++) {
      const area = left + span(i, j) + span(j, bands.length);
      if (area < best) {
        best = area;
        first = i;
        second = j;
      }
    }
  }
  return [span(0, first, true), span(first, second, true), span(second, bands.length, true)];
}

// Compare the first scanline with itself shifted by one RGB pixel.
// None repeats that row. Up repeats a row of zero deltas after it.
function solidColor({ pixels, stride, filter, height }) {
  if (pixels.compare(pixels, 1, stride - 3, 4, stride)) return false;
  if (height === 1) return true;
  if (filter === 2 && (pixels[stride + 1] ||
      pixels.compare(pixels, stride + 1, 2 * stride - 1, stride + 2, 2 * stride))) return false;
  const start = filter === 2 ? stride : 0;
  return pixels.compare(pixels, start, pixels.length - stride, start + stride) === 0;
}

function compare(base, frame, cols, rows, local, budget, slowFull) {
  if (!base || !frame || base.filter !== frame.filter || base.width !== frame.width || base.height !== frame.height) return;
  const { pixels, width, height, stride } = frame;
  const old = base.pixels;
  if (broadChange(old, pixels, stride, height)) return;
  // Never rescale a fractional cell differently from the full image.
  const cw = width % cols ? width : width / cols;
  const ch = height % rows ? height : height / rows;
  // If neither axis can be split, any visible change requires a full frame.
  if (cw === width && ch === height) return old.equals(pixels) ? [] : undefined;
  // A fractional cell forces a strip across an entire axis. Allow a
  // wider strip only if a full reply already costs a frame at 60 Hz.
  const strip = slowFull && (width % cols || height % rows);
  const limit = !local ? 0.5 : strip ? 0.375 : 0.25;
  // Up stores differences from the preceding row. A run of matching
  // filtered rows can only separate patches when all differences cancel.
  let delta;
  if (frame.filter === 2 && ch !== height) {
    if (deltas?.length !== stride - 1) {
      deltas = Buffer.allocUnsafe(stride - 1);
      zeros = Buffer.alloc(stride - 1);
    }
    delta = deltas.fill(0);
  }
  let rects = [];
  let top = -1, bottom = 0, left = stride - 1, right = 0;
  function finish() {
    // The last filtered row may just cancel a change above it. If it
    // doesn't, the change extends to the bottom of the image.
    if (delta) bottom = delta.equals(zeros) ? bottom - 1 : height;
    const x = Math.floor(left / (3 * cw)) * cw, y = Math.floor(top / ch) * ch;
    rects.push({ x, y, w: Math.ceil(right / (3 * cw)) * cw - x, h: Math.ceil(bottom / ch) * ch - y });
    top = -1;
    left = stride - 1;
    right = 0;
  }

  for (let y = 0; y < height; y++) {
    const start = y * stride + 1, end = start + stride - 1;
    // Compare unchanged strips in native code before inspecting their rows.
    if (!(y & 15) && y + 16 <= height) {
      const stop = end + 15 * stride;
      if (!old.compare(pixels, start, stop, start, stop)) {
        y += 15;
        continue;
      }
    }
    if (!old.compare(pixels, start, end, start, end)) continue;
    if (top >= 0 && rects.length + 1 < maxBands && y - bottom >= 2 * ch && (!delta || delta.equals(zeros))) {
      finish();
    }
    if (top < 0) {
      top = y;
      // Consecutive changed cell rows leave no two-cell gap for a split.
      // Exclude the last one, which might only cancel an Up difference.
      if (cw === width) {
        const step = ch * stride;
        const first = Math.floor(y / ch) * step;
        for (let pos = first + step; pos < pixels.length; pos += step) {
          if (!old.compare(pixels, pos, pos + step, pos, pos + step)) break;
          if (pos - first > pixels.length * limit) return;
        }
      }
    }
    bottom = y + 1;
    // A sloping edge often widens the band by just a few bytes. Skip the
    // long prefix or suffix only after checking every byte in native code.
    if (left && old.compare(pixels, start, start + left, start, start + left)) {
      let a = start;
      const from = start + left - 64;
      if (from > start && !old.compare(pixels, start, from, start, from)) a = from;
      while (old[a] === pixels[a]) a++;
      left = a - start;
    }
    if (start + right < end && old.compare(pixels, start + right, end, start + right, end)) {
      let b = end;
      const to = start + right + 64;
      if (to < end && !old.compare(pixels, to, end, to, end)) b = to;
      while (old[b - 1] === pixels[b - 1]) b--;
      right = b - start;
    }
    if (delta) {
      // Distant sprites can span a whole row with very few changed bytes.
      // Skip identical blocks in native code, keeping narrow runs cheap.
      for (let a = left; a < right; a += 512) {
        const b = Math.min(a + 512, right);
        if (right - left > 1024 && !old.compare(pixels, start + a, start + b, start + a, start + b)) continue;
        for (let i = a; i < b; i++) delta[i] += pixels[start + i] - old[start + i];
      }
    }
  }
  if (top < 0) return [];
  finish();
  if (rects.length > maxPatches) rects = mergeBands(rects);

  if (rects.length === 1) {
    const extra = splitColumns(rects[0], frame, old, cw);
    if (extra) rects.push(extra);
  }
  if (rects.length === 2) {
    // Spend the last placement on the larger region first.
    const [a, b] = rects;
    const first = a.w * a.h >= b.w * b.h ? a : b;
    const extra = splitColumns(first, frame, old, cw) || splitColumns(first === a ? b : a, frame, old, cw);
    if (extra) rects.push(extra);
  }
  // In local replay a quarter-screen crop already cost more than a full PNG.
  let area = 0;
  let largest;
  for (const rect of rects) {
    area += rect.w * rect.h;
    if (!base.compressed && rects.length > 1 && (!largest || rect.w * rect.h > largest.w * largest.h)) largest = rect;
  }
  if (area > width * height * limit) return;
  const patches = [];
  for (const rect of rects) {
    const { x, y, w, h } = rect;
    const png = crop(base, frame, x, y, w, h, rect === largest);
    budget -= png.length + 96;
    if (budget <= 0) return;
    // A blank startup frame can make every keystroke resend the whole
    // editor. Promote the first single crop larger than that solid base
    // to a full frame so subsequent edits compare against the content.
    if (rects.length === 1 && png.length > base.pngBytes && (base.solid ??= solidColor(base))) return;
    patches.push({ col: x / cw, row: y / ch, cols: w === width ? cols : w / cw,
      rows: h === height ? rows : h / ch, data: local ? png : png.toString('base64') });
  }
  return patches;
}

let base;
function release(frame) {
  const pixels = frame?.pixels;
  if (pixels && pixels.buffer.byteLength === pixels.length + 1) pixels.buffer.transfer?.(0);
}

parentPort.on('message', ({ seed, data, wireSize = data?.length, cols, rows, local, slowFull, discard, close }) => {
  if (close) return parentPort.close();
  let patch, frame;
  try {
    if (discard || seed) {
      release(base);
      base = seed ? decode(seed) : null;
      if (discard) scratch = deltas = zeros = null;
    }
    if (!data) return;
    frame = decode(data);
    patch = frame ? compare(base, frame, cols, rows, local, wireSize * 0.75 * 0.9, slowFull) : null;
    // Release the disposable inflate buffer promptly. Waiting for a JS
    // heap collection can retain many 24 MiB buffers during a 4K stream.
    release(patch ? frame : base);
    if (!patch) base = frame;
  } catch {
    release(frame);
    release(base);
    base = null;
    // Seed-only messages never have a comparison waiting for a reply.
    if (!data) return;
    patch = null;
  }
  const transfer = local && patch ? patch.map(p => p.data.buffer) : [];
  if (data.buffer) transfer.push(data.buffer);
  parentPort.postMessage(data.buffer ? { patch, buffer: data.buffer, length: data.byteLength } : patch, transfer);
});
