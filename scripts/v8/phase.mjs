// A DEFLATE block can move by a few bits when earlier pixels change.
// A match only selects an inflation strategy. It cannot prove equality,
// authorize a patch, suppress an update or change an output pixel.
const shifted=Buffer.alloc(16);
export function nearby(seed,png,offset,center=offset){
  const bytes=typeof seed==='string'
    ? Buffer.from(seed.slice(offset/3*4,offset/3*4+24),'base64')
    : seed.subarray(offset,offset+18);
  if(bytes.length<17) return false;
  const window=png.subarray(center-8192,center+8192);
  if(window.includes(bytes.subarray(0,16))) return true;
  for(let bits=1;bits<8;bits++){
    for(let i=0;i<16;i++) shifted[i]=(bytes[i]>>>bits)|(bytes[i+1]<<(8-bits));
    if(window.includes(shifted)) return true;
  }
  return false;
}

export function strategy(seed,data){
  const png=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  const length=typeof seed==='string' ? Buffer.byteLength(seed,'base64') : seed.length;
  // Large size changes are outside the search window. Keep density.
  if(length<262144 || Math.abs(length-png.length)>8192) return 0;
  const quarter=3*Math.floor(length/12);
  if(nearby(seed,png,3*quarter) && nearby(seed,png,2*quarter)) return 1;
  // When the first part looks unchanged but later samples diverge,
  // test the lower rows as well. The normal area proof still applies.
  const at=quarter/3*4;
  const sample=typeof seed==='string' ? Buffer.from(seed.slice(at,at+24),'base64') :
    seed.subarray(quarter,quarter+18);
  return png.compare(sample,0,18,quarter,quarter+18)===0 ? 2 : 0;
}
