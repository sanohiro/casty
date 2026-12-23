// Patch a private compressed buffer only during synchronous inflate.
// The caller retains the complete PNG for fallback and subsequent comparisons.
export function resumeInPlace(data, base, point, size) {
  const {bit,out} = point;
  const offset = bit & 7;
  const pad = pads[offset];
  const start = 6 + (offset ? pad.length-1 : 0);
  const pos = (bit >>> 3) - start;
  if (pos < 0 || pos+start >= data.length-4) return resume(data,base,point,size);
  const input = data.subarray(pos);
  const dictionary = base.subarray(Math.max(0,out-32768),out);
  point.dictSum ??= adler(dictionary);
  point.sum ??= adler(base.subarray(0,out));
  const sum = input.readUInt32BE(input.length-4);
  const delta = (point.sum & 65535)-1;
  const a = ((sum & 65535)-delta+65521) % 65521;
  const b = ((sum >>> 16)-(point.sum >>> 16)-(size-out)*delta) % 65521;
  const saved = Buffer.from(input.subarray(0,start+1));
  try {
    input.writeUInt16BE(0x7820);
    input.writeUInt32BE(point.dictSum,2);
    if (offset) {
      pad.copy(input,6);
      input[start] |= saved[start] & (255 << offset);
    }
    input.writeUInt32BE(((b+65521)%65521)*65536+a,input.length-4);
    return inflateSync(input, { dictionary, maxOutputLength:Math.max(1,size-out),
      chunkSize:Math.max(64,size-out+1) });
  } finally {
    saved.copy(input);
    input.writeUInt32BE(sum,input.length-4);
  }
}
