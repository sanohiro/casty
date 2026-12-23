// Adler-32 over an already verified filtered PNG. A 2048-byte batch
// keeps the worst-case running sum below the signed 32-bit limit.
export function grouped(bytes) {
  let a=1,b=0;
  for (let i=0;i<bytes.length;) {
    const end=Math.min(bytes.length,i+2048);
    for (;i+4<=end;i+=4) {
      const x=bytes[i],y=bytes[i+1],z=bytes[i+2],w=bytes[i+3];
      b+=4*a+4*x+3*y+2*z+w;
      a+=x+y+z+w;
    }
    while (i<end) {
      a+=bytes[i++];
      b+=a;
    }
    a%=65521;
    b%=65521;
  }
  return b*65536+a;
}

export function prefixSum(base,out) {
  const {pixels,compressed}=base;
  if (out<=pixels.length/2) return grouped(pixels.subarray(0,out));
  const total=compressed.readUInt32BE(compressed.length-4);
  const tail=grouped(pixels.subarray(out));
  const a=((total&65535)-(tail&65535)+65522)%65521;
  const b=((total>>>16)-(tail>>>16)-(pixels.length-out)*(a-1))%65521;
  return ((b+65521)%65521)*65536+a;
}
