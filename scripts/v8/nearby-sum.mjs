// Appended to prefix-sum.mjs in the temporary Worker. Only use sums
// derived from the same fully inflated base. Choose the shortest span.
export function nearby(base,out) {
  const {pixels,compressed,blocks}=base;
  let at=0, sum=1;
  if (pixels.length-out<out) {
    at=pixels.length;
    sum=compressed.readUInt32BE(compressed.length-4);
  }
  for (const p of blocks) {
    if (p.sum!=null && Math.abs(out-p.out)<Math.abs(out-at)) {
      at=p.out;
      sum=p.sum;
    }
  }
  if (at===out) return sum;
  const second=grouped(pixels.subarray(Math.min(at,out),Math.max(at,out)));
  if (at<out) {
    const a=((sum&65535)+(second&65535)-1+65521)%65521;
    const b=((sum>>>16)+(second>>>16)+(out-at)*((sum&65535)-1))%65521;
    return ((b+65521)%65521)*65536+a;
  }
  const a=((sum&65535)-(second&65535)+65522)%65521;
  const b=((sum>>>16)-(second>>>16)-(at-out)*(a-1))%65521;
  return ((b+65521)%65521)*65536+a;
}
