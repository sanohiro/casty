// Compare Chrome's PNGs off the input thread. Keep one full base and at most
// one overlay: every patch is independent of any skipped or retired patches.
import { parentPort } from 'node:worker_threads';
import { crc32, inflateSync, deflateSync } from 'node:zlib';

const signature = Buffer.from('89504e470d0a1a0a', 'hex');

function chunk(tag, data) {
  const result = Buffer.allocUnsafe(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(tag, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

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

function crop({ pixels, stride, filter }, x, y, width, height) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const rowBytes = width * 3;
  const raw = Buffer.allocUnsafe((rowBytes + 1) * height);
  for (let row = 0; row < height; row++) {
    const src = (y + row) * stride + 1 + x * 3, dst = row * (rowBytes + 1);
    raw[dst] = row ? filter : 0;
    pixels.copy(raw, dst + 1, src, src + rowBytes);
  }
  // Up stores each byte minus the one above it. Only the first row of
  // the crop needs reconstruction. All subsequent deltas remain valid.
  if (filter === 2) {
    for (let row = 0; row < y; row++) {
      const src = row * stride + 1 + x * 3;
      for (let i = 0; i < rowBytes; i++) raw[i + 1] += pixels[src + i];
    }
  }
  return Buffer.concat([signature, chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

function compare(base, frame, cols, rows) {
  if (!base || !frame || base.filter !== frame.filter || base.width !== frame.width || base.height !== frame.height) return;
  const { pixels, width, height, stride } = frame;
  const old = base.pixels;
  // A fractional cell boundary would resample the patch differently from
  // the full image. Keep that entire axis, including Chrome's extra row.
  const cw = width % cols ? width : width / cols;
  const ch = height % rows ? height : height / rows;
  // Equal Up rows may still have different colors. Accumulate the byte
  // differences modulo 256 to check where the unchanged suffix begins.
  const delta = ch !== height && frame.filter === 2 ? Buffer.alloc(stride - 1) : null;
  let top = height, bottom = 0, left = width * 3, right = 0;
  // Scan inwards from both edges. A broad change can rule out a patch
  // after two changed rows. The Up sums are independent of row order.
  for (let i = 0; i < height; i++) {
    const y = i & 1 ? height - 1 - (i >> 1) : i >> 1;
    const start = y * stride + 1, end = start + stride - 1;
    if (old.compare(pixels, start, end, start, end) === 0) continue;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
    // Video usually leaves the side margins intact. Check those spans
    // natively and only walk bytes when the rectangle has to grow.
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
    // With Up the last differing row may only undo the previous delta.
    const minBottom = Math.max(top + 1, bottom - (delta ? 1 : 0));
    const cellsWide = Math.ceil(right / (3 * cw)) - Math.floor(left / (3 * cw));
    const cellsHigh = Math.ceil(minBottom / ch) - Math.floor(top / ch);
    if (cellsWide * cw * cellsHigh * ch > width * height / 2) return;
    if (delta) {
      for (let i = left; i < right; i++) delta[i] += pixels[start + i] - old[start + i];
    }
  }
  if (!bottom) return { restore: true };
  if (delta) bottom = delta.some(byte => byte !== 0) ? height : bottom - 1;
  const x = Math.floor(left / (3 * cw)) * cw, y = Math.floor(top / ch) * ch;
  const w = Math.ceil(right / (3 * cw)) * cw - x, h = Math.ceil(bottom / ch) * ch - y;
  if (w * h > width * height / 2) return;
  return { col: x / cw, row: y / ch, cols: w === width ? cols : w / cw,
    rows: h === height ? rows : h / ch, data: crop(frame, x, y, w, h) };
}

let base;
function release(frame) {
  const pixels = frame?.pixels;
  if (pixels && pixels.buffer.byteLength === pixels.length + 1) pixels.buffer.transfer?.(0);
}

parentPort.on('message', ({ seed, data, cols, rows, discard }) => {
  let patch;
  try {
    if (discard || seed) {
      release(base);
      base = seed ? decode(seed) : null;
      if (discard) scratch = null;
    }
    if (!data) return;
    const frame = decode(data);
    patch = compare(base, frame, cols, rows);
    if (patch?.data && patch.data.length + 128 >= data.length * 0.9) patch = null;
    // Release the disposable inflate buffer promptly. Waiting for a JS
    // heap collection can retain many 24 MiB buffers during a 4K stream.
    release(patch ? frame : base);
    if (!patch) base = frame;
  } catch {
    base = null;
    patch = null;
  }
  if (data) parentPort.postMessage(patch);
});
