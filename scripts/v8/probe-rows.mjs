// Trusted Chrome RGB8 fixtures only. This hint can only schedule more work.
import {constants,inflateSync} from 'node:zlib';

export function leading(data,chunks=1){
  const n=33+chunks*(4096+12);
  const buf=Buffer.from(data.slice(0,4*Math.ceil(n/3)),'base64');
  if(buf.length<n || buf.readUInt32BE(24)!==0x08020000 || buf[28])return;
  const width=buf.readUInt32BE(16), stride=width*3+1;
  if(!width || width>4096)return;
  for(let i=0;i<chunks;i++){
    const at=33+i*4108;
    if(buf.readUInt32BE(at)!==4096 || buf.readUInt32BE(at+4)!==0x49444154)return;
    buf.copy(buf,i*4096,at+8,at+4104);
  }
  try{
    const pixels=inflateSync(buf.subarray(0,chunks*4096),{finishFlush:constants.Z_SYNC_FLUSH,
      maxOutputLength:65536,chunkSize:16384});
    const rows=Math.floor(pixels.length/stride);
    if(!rows || (pixels[0]!==0 && pixels[0]!==2))return;
    for(let r=1;r<rows;r++)if(pixels[r*stride]!==pixels[0])return;
    return {stride,pixels,rows};
  }catch{return}
}
export function topSpan(before,after){
  if(!before || !after || before.stride!==after.stride || before.pixels[0]!==after.pixels[0])return;
  const a=before.pixels,b=after.pixels,s=before.stride;
  const rows=Math.min(before.rows,after.rows);
  let left=s-1,right=0,changed=0,first=-1;
  for(let j=0;j<rows;j++){
    const start=j*s+1,end=start+s-1;
    if(!a.compare(b,start,end,start,end))continue;
    if(!changed)first=j;
    changed++;
    let l=start,r=end;
    if(left && a.compare(b,start,start+left,start,start+left)){
      while(a[l]===b[l])l++;
      left=l-start;
    }
    if(right<s-1 && a.compare(b,start+right,end,start+right,end)){
      while(a[r-1]===b[r-1])r--;
      right=r-start;
    }
  }
  return {rows,changed,first,left:Math.floor(left/3),right:Math.ceil(right/3),width:(s-1)/3};
}
export function lane(span){
  if(!span || span.changed<1)return false;
  const w=span.right-span.left;
  return w>0 && w<=span.width/4;
}

// A broad change that starts below the first two rows may be an inset.
// A broad change already present at the top can cover the entire height.
export function late(span){
  return lane(span) || !!span && span.first>=2 && span.changed>=2 &&
    span.right-span.left<=span.width/2;
}
