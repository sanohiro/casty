// Decode the RGB8 None and Up scanlines used in the replay fixtures.
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';

export function rgb(png) {
  assert.equal(png.readUInt32BE(24), 0x08020000);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const parts = [];
  for (let pos = 33; pos < png.length;) {
    const size = png.readUInt32BE(pos);
    if (png.toString('ascii', pos + 4, pos + 8) === 'IDAT')
      parts.push(png.subarray(pos + 8, pos + 8 + size));
    pos += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * 3;
  const bytes = Buffer.alloc(stride * height);
  assert.equal(raw.length, (stride + 1) * height);
  for (let row = 0; row < height; row++) {
    const start = row * stride, offset = start + row;
    const filter = raw[offset];
    assert.ok(filter === 0 || filter === 2);
    raw.copy(bytes, start, offset + 1, offset + stride + 1);
    if (filter && row) {
      for (let i = start; i < start + stride; i++) bytes[i] += bytes[i - stride];
    }
  }
  return { bytes, stride, height };
}
