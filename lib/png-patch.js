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

// Chrome's fast PNG path emits opaque 8-bit RGB with the Up filter.
// Preserve other encodings and color profiles by forwarding them whole.
let scratch;
function decode(data) {
  const bytes = Math.ceil(data.length * 0.75);
  if (!scratch || scratch.length < bytes) scratch = Buffer.allocUnsafe(bytes);
  const png = scratch.subarray(0, scratch.write(data, 'base64'));
  if (!png.subarray(0, 8).equals(signature) || png.toString('ascii', 12, 16) !== 'IHDR' ||
      png.readUInt32BE(8) !== 13 || png.readUInt32BE(24) !== 0x08020000 || png[28]) return;
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const stride = 1 + width * 3, size = height * stride;
  if (!width || !height || width > 16384 || height > 16384 || size > 32 * 1024 * 1024) return;
  // Join IDAT payloads in place, behind the read cursor.
  let compressed = 0;
  for (let at = 33; at < png.length;) {
    const length = png.readUInt32BE(at);
    const tag = png.toString('ascii', at + 4, at + 8);
    if (tag === 'IEND') break;
    if (tag !== 'IDAT') return;
    if (at + 12 + length > png.length) return;
    compressed += png.copy(png, compressed, at + 8, at + 8 + length);
    at += length + 12;
  }
  // One extra byte lets zlib finish in one allocation even at exact size.
  const pixels = inflateSync(png.subarray(0, compressed), { maxOutputLength: size, chunkSize: Math.max(64, size + 1) });
  if (pixels.length !== size) return;
  const filter = pixels[0];
  if (filter !== 0 && filter !== 2) return;
  for (let row = stride; row < size; row += stride) {
    if (pixels[row] !== filter) return;
  }
  return { pixels, width, height, stride, filter };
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
    row = { bytes: Buffer.alloc(stride - 1), first: start, last: start };
    cache.set(y, row);
  }
  function expand(from, to) {
    for (let line = 0; line < y; line++) {
      const src = line * stride + 1;
      for (let i = from; i < to; i++) row.bytes[i] += pixels[src + i];
    }
  }
  if (start < row.first) {
    expand(start, row.first);
    row.first = start;
  }
  if (end > row.last) {
    expand(row.last, end);
    row.last = end;
  }
  return row.bytes;
}

function crop(base, { pixels, stride, filter }, x, y, width, height) {
  // The decoded scanlines own their storage. Reuse the base64 scratch
  // buffer for each crop, including successive patches of the same frame.
  const rowBytes = width * 3, size = (rowBytes + 1) * height;
  if (scratch.length < size) scratch = Buffer.allocUnsafe(size);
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
  // One unpooled allocation can be transferred directly to the file writer.
  const body = deflateSync(raw, { level: 1 });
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
  const { pixels, stride } = frame;
  const { x, y, w, h } = rect;
  if (w < cw * 8) return;
  const middle = x + Math.floor(w / cw / 2) * cw;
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
  const edge = Math.ceil((stride - 1) / 8);
  for (let i = 1; i < 8; i += 2) {
    const start = Math.floor(height * i / 8) * stride + 1, end = start + stride - 1;
    if (!old.compare(pixels, start, start + edge, start, start + edge) ||
        !old.compare(pixels, end - edge, end, end - edge, end)) return false;
  }
  return true;
}

function compare(base, frame, cols, rows, local, budget) {
  if (!base || !frame || base.filter !== frame.filter || base.width !== frame.width || base.height !== frame.height) return;
  const { pixels, width, height, stride } = frame;
  const old = base.pixels;
  if (broadChange(old, pixels, stride, height)) return;
  // Never rescale a fractional cell differently from the full image.
  const cw = width % cols ? width : width / cols;
  const ch = height % rows ? height : height / rows;
  // Up stores differences from the preceding row. A run of matching
  // filtered rows can only separate patches when all differences cancel.
  const delta = frame.filter === 2 && ch !== height ? Buffer.alloc(stride - 1) : null;
  const zero = delta && Buffer.alloc(delta.length);
  const rects = [];
  let top = -1, bottom = 0, left = stride - 1, right = 0;
  function finish() {
    // The last filtered row may just cancel a change above it. If it
    // doesn't, the change extends to the bottom of the image.
    if (delta) bottom = delta.equals(zero) ? bottom - 1 : height;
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
    if (top >= 0 && rects.length + 1 < maxPatches && y - bottom >= 2 * ch && (!delta || delta.equals(zero))) {
      finish();
    }
    if (top < 0) top = y;
    bottom = y + 1;
    if (left && old.compare(pixels, start, start + left, start, start + left)) {
      let a = start;
      while (old[a] === pixels[a]) a++;
      left = a - start;
    }
    if (start + right < end && old.compare(pixels, start + right, end, start + right, end)) {
      let b = end;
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

  // On a local link most of the time saved is decoding fewer pixels.
  // A quarter-screen crop already cost more than a full PNG in replay.
  let area = 0;
  for (const rect of rects) {
    while (rects.length < maxPatches) {
      const extra = splitColumns(rect, frame, old, cw);
      if (!extra) break;
      rects.push(extra);
    }
    area += rect.w * rect.h;
    if (area > width * height * (local ? 0.25 : 0.5)) return;
  }
  const patches = [];
  for (const { x, y, w, h } of rects) {
    const png = crop(base, frame, x, y, w, h);
    budget -= png.length + 96;
    if (budget <= 0) return;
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

parentPort.on('message', ({ seed, data, cols, rows, local, discard }) => {
  let patch;
  try {
    if (discard || seed) {
      release(base);
      base = seed ? decode(seed) : null;
      if (discard) scratch = null;
    }
    if (!data) return;
    const frame = decode(data);
    patch = compare(base, frame, cols, rows, local, data.length * 0.75 * 0.9);
    // Release the disposable inflate buffer promptly. Waiting for a JS
    // heap collection can retain many 24 MiB buffers during a 4K stream.
    release(patch ? frame : base);
    if (!patch) base = frame;
  } catch {
    base = null;
    // Seed-only messages never have a comparison waiting for a reply.
    if (!data) return;
    patch = null;
  }
  parentPort.postMessage(patch, local && patch ? patch.map(p => p.data.buffer) : []);
});
