// Lab only. Index a trusted, already inflated zlib stream by DEFLATE block.
import { inflateSync } from 'node:zlib';

const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
const lengths = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];

function table(bits) {
  const width = Math.max(...bits);
  const codes = new Uint16Array(1 << width);
  let code = 0;
  for (let n = 1; n <= width; n++, code <<= 1) {
    for (let i = 0; i < bits.length; i++) {
      if (bits[i] !== n) continue;
      let reversed = 0;
      for (let j = 0; j < n; j++) reversed = reversed * 2 + ((code >> j) & 1);
      for (let k = reversed; k < codes.length; k += 1 << n) codes[k] = i * 16 + n;
      code++;
    }
  }
  return codes;
}
const fixed = table(Array.from({length:288}, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
const distances = table(Array(32).fill(5));

export function indexBlocks(data, limit = data.length) {
  let bit = 16, out = 0;
  const blocks = [];
  function peek() {
    const i = bit >>> 3;
    return (data[i] | data[i+1] << 8 | data[i+2] << 16) >>> (bit & 7);
  }
  function read(n) {
    const v = peek() & ((1 << n) - 1);
    bit += n;
    return v;
  }
  function symbol(t) {
    const v = t[peek() & (t.length - 1)];
    if (!v || bit >= data.length * 8) throw Error('Invalid symbol');
    bit += v & 15;
    return v >> 4;
  }
  while (bit < limit * 8 && !read(1)) {
    const type = read(2);
    if (!type) {
      bit = (bit + 7) & ~7;
      const size = read(16);
      bit += 16 + size * 8;
      out += size;
    } else {
      let lit = fixed, dist = distances;
      if (type === 2) {
        const l = read(5)+257, d = read(5)+1, n = read(4)+4;
        const sizes = new Uint8Array(19);
        for (let i = 0; i < n; i++) sizes[order[i]] = read(3);
        const tree = table(sizes);
        const values = [];
        while (values.length < l+d) {
          const s = symbol(tree);
          if (s < 16) values.push(s);
          else {
            const count = s === 16 ? read(2)+3 : s === 17 ? read(3)+3 : read(7)+11;
            const val = s === 16 ? values.at(-1) : 0;
            for (let j = 0; j < count; j++) values.push(val);
          }
        }
        lit = table(values.slice(0,l));
        dist = table(values.slice(l));
      } else if (type !== 1) throw Error('Invalid block');
      for (;;) {
        const s = symbol(lit);
        if (s === 256) break;
        if (s < 256) out++;
        else {
          const i = s-257;
          out += lengths[i] + read(i < 8 || i === 28 ? 0 : (i >> 2)-1);
          const distance = symbol(dist); bit += Math.max(0, (distance >> 1)-1);
        }
      }
    }
    if (bit <= limit * 8) blocks.push({bit, out});
  }
  return blocks;
}

// An empty dynamic block with 1..8 distance codes can end at any bit
// offset. Preserve alignment even if a later block stores literal bytes.
function padding(offset) {
  const bits = [];
  function put(value, n) {
    for (let i=0; i<n; i++) bits.push((value >> i) & 1);
  }
  const count = ((offset - 330) & 7) + 1;
  put(4,3); put(0,5); put(count-1,5); put(14,4);
  for (const n of order.slice(0,18)) put(Number(n < 2),3);
  put(0,256); put(1,1); put(1,1); put(0,count-1); put(0,1);
  const bytes = Buffer.alloc(Math.ceil(bits.length/8));
  bits.forEach((b,i) => bytes[i >> 3] |= b << (i & 7));
  return bytes;
}
const pads = Array.from({length:8}, (_,i) => padding(i));

function adler(bytes) {
  let a = 1, b = 0;
  for (let i=0; i<bytes.length; ) {
    const end = Math.min(bytes.length, i+5552);
    while (i < end) {
      a += bytes[i++];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return b * 65536 + a;
}

export function resume(data, base, point, size) {
  const {bit,out} = point;
  const offset = bit & 7;
  const tail = data.subarray(bit >>> 3);
  const pad = pads[offset];
  const start = 6 + (offset ? pad.length-1 : 0);
  const input = Buffer.allocUnsafe(start + tail.length);
  const dictionary = base.subarray(Math.max(0,out-32768),out);
  point.dictSum ??= adler(dictionary);
  point.sum ??= adler(base.subarray(0,out));
  input.writeUInt16BE(0x7820);
  input.writeUInt32BE(point.dictSum,2);
  tail.copy(input,start);
  if (offset) {
    pad.copy(input,6);
    input[start] |= tail[0] & (255 << offset);
  }
  // Subtract the known prefix from the original Adler-32 trailer.
  const sum = data.readUInt32BE(data.length-4);
  const delta = (point.sum & 65535)-1;
  const a = ((sum & 65535)-delta+65521) % 65521;
  const b = ((sum >>> 16)-(point.sum >>> 16)-(size-out)*delta) % 65521;
  input.writeUInt32BE(((b+65521)%65521)*65536+a,input.length-4);
  return inflateSync(input, { dictionary, maxOutputLength:Math.max(1,size-out),
    chunkSize:Math.max(64,size-out+1) });
}

// Only index a base after a substantial matching prefix. Keep the index
// with that base, and validate the compressed prefix again on each hit.
export function partial(data, base, size) {
  const previous = base?.compressed;
  const step = 65536;
  if (!previous || size !== base.pixels.length || Math.min(previous.length,data.length) < step ||
      data.compare(previous,0,step,0,step)) return;
  if (!base.blocks) {
    let limit = step;
    while (limit+step <= Math.min(previous.length,data.length) &&
      !data.compare(previous,limit,limit+step,limit,limit+step)) limit += step;
    base.blocks = indexBlocks(previous,Math.min(limit+step,previous.length));
  }
  const point = base.blocks.findLast(p => p.out < size && p.bit <= data.length*8 &&
    !data.compare(previous,0,Math.ceil(p.bit/8),0,Math.ceil(p.bit/8)));
  if (!point) return;
  const tail = resume(data,base.pixels,point,size);
  if (tail.length !== size-point.out) throw Error('Unexpected suffix length');
  const pixels = Buffer.allocUnsafeSlow(size+1).subarray(0,size);
  base.pixels.copy(pixels,0,0,point.out);
  tail.copy(pixels,point.out);
  return pixels;
}

export function unpackIDAT(png) {
  const parts = [];
  for (let i=8; i<png.length;) {
    const n = png.readUInt32BE(i);
    if (png.toString('ascii',i+4,i+8) === 'IDAT') parts.push(png.subarray(i+8,i+8+n));
    i += n+12;
  }
  return Buffer.concat(parts);
}

// Collect a prefix length while the transferred candidate is still ours.
// Delay the more expensive index until the Worker has returned a real crop.
export function deferred(data, base, size) {
  if (!base?.compressed || base.pixels.length !== size) return;
  if (base.blocks) return base.blocks.length ? partial(data,base,size) : undefined;
  const previous = base.compressed;
  const step = 32768;
  let n = Math.max(4*step, Math.min(data.length,previous.length) >>> 2);
  base.limit = 0;
  if (n > Math.min(data.length,previous.length) ||
      data.readUInt32LE(n-4) !== previous.readUInt32LE(n-4) ||
      data.compare(previous,0,n,0,n)) return;
  while (n+step <= Math.min(data.length,previous.length) &&
    !data.compare(previous,n,n+step,n,n+step)) n += step;
  base.limit = n;
}

export function prepare(base, patches, rows) {
  if (!base?.limit || base.blocks || !patches?.length || patches.some(p => p.row*4 < rows)) return;
  const blocks = indexBlocks(base.compressed, base.limit);
  base.blocks = blocks.filter(p => p.out < base.pixels.length && p.out >= base.pixels.length/5);
  const last = base.blocks.at(-1);
  if (last) last.sum = adler(base.pixels.subarray(0,last.out));
}
