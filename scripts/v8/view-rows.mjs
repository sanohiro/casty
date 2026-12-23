// Reuse the outgoing base if available. DataView supports odd pixel widths.
export function expand(rows,w,h,mode,spare) {
  const stride=w*3;
  const rgb=spare ? spare.subarray(0,h*stride) : Buffer.allocUnsafeSlow(h*stride);
  const input=new DataView(rows.buffer,rows.byteOffset,rows.length);
  const output=new DataView(rgb.buffer,rgb.byteOffset,rgb.length);
  for (let y=0;y<h;y++) {
    const src=y*(stride+1)+1,dst=y*stride;
    const filter=rows[src-1];
    if (filter!==0 && filter!==2) throw Error('Unexpected filter');
    if (!y || !filter) {
      rows.copy(rgb,dst,src,src+stride);
      continue;
    }
    let i=0;
    for (;i+4<=stride;i+=4) {
      const a=input.getUint32(src+i,true),b=output.getUint32(dst-stride+i,true);
      output.setUint32(dst+i,((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080),true);
    }
    for (;i<stride;i++) rgb[dst+i]=rows[src+i]+rgb[dst-stride+i];
  }
  return rgb;
}
