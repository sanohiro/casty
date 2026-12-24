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
