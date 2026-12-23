// Align a search window using the total encoded length change. No frame is
// declared equal here. Only the exact Worker can produce an update.
const area=Buffer.allocUnsafe(768), source=Buffer.allocUnsafe(12), short=Buffer.allocUnsafe(3), long=Buffer.allocUnsafe(6);
export function fromEnd(a,b,j,scale=1,wide=false){
  const key=wide ? long : short;
  const mid=Math.min(a.length,b.length)*j>>>6<<2;
  const at=mid+4*Math.round((a.length-b.length)*scale/4);
  if(at<512 || at+512>a.length || mid+16>b.length)return;
  if(area.write(a.slice(at-512,at+512),0,'base64')!==768 ||
     source.write(b.slice(mid,mid+16),0,'base64')!==12)return;
  const value=source.readUInt32LE(0);
  let best;
  for(let shift=0;shift<8;shift++){
    key.writeUIntLE(value>>>shift&0xffffff,0,3);
    if(wide)key.writeUIntLE(source.readUInt32LE(3)>>>shift&0xffffff,3,3);
    const left=area.lastIndexOf(key,384),right=area.indexOf(key,385);
    if(left>=0){
      const d=8*(left-384)-shift;
      if(best===undefined || Math.abs(d)<Math.abs(best))best=d;
    }
    if(right>=0){
      const d=8*(right-384)-shift;
      if(best===undefined || Math.abs(d)<Math.abs(best))best=d;
    }
  }
  return best;
}

const offsets=new Int16Array(15);
export function shiftedGroup(a,b,target,wide=false){
  let n=0;
  for(let j=1;j<=15 && n+16-j>=target;j++){
    const d=fromEnd(a,b,j,1,wide);
    if(d===undefined)continue;
    let i=n++;
    while(i && d<offsets[i-1]){
      offsets[i]=offsets[i-1];
      i--;
    }
    offsets[i]=d;
    for(let k=Math.max(0,i-target+1);k<=i && k+target<=n;k++)
      if(offsets[k+target-1]-offsets[k]<=512)return true;
  }
  return false;
}
