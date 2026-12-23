// Lab RGB8 None/Up path, little-endian hosts with word-aligned output rows.
export function expand(rows, w, h, mode) {
  const stride = w*3;
  const rgb = Buffer.allocUnsafeSlow(h*stride);
  const input = new DataView(rows.buffer,rows.byteOffset,rows.length);
  const output = new Uint32Array(rgb.buffer);
  for (let y=0; y<h; y++) {
    const src = y*(stride+1)+1, dst = y*stride;
    const filter = rows[src-1];
    if (filter !== 0 && filter !== 2) throw Error('Unexpected filter');
    if (!y || !filter) rows.copy(rgb,dst,src,src+stride);
    else if (mode === 'bytes') {
      for (let j=0; j<stride; j++) rgb[dst+j] = rows[src+j]+rgb[dst-stride+j];
    } else {
      for (let i=0; i<stride; i+=4) {
        const index = (dst+i)>>>2;
        const a = input.getUint32(src+i,true), b = output[index-stride/4];
        const low = ((a & 0xff00ff)+(b & 0xff00ff)) & 0xff00ff;
        const high = ((a & 0xff00ff00)+(b & 0xff00ff00)) & 0xff00ff00;
        output[index] = low | high;
      }
    }
  }
  return rgb;
}
