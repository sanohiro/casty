// Four nearby offsets hint at a change localized in the compressed stream.
// Count exact matches separately so a static header cannot pad a small group.
const region=Buffer.allocUnsafe(768), source=Buffer.allocUnsafe(12), word=Buffer.allocUnsafe(3);
const offsets=new Int16Array(15);
export function nearest(a,b,j){
  const mid=Math.min(a.length,b.length)*j>>>6<<2;
  if(mid<512 || mid+512>a.length || mid+16>b.length)return;
  if(region.write(a.slice(mid-512,mid+512),0,'base64')!==768 ||
     source.write(b.slice(mid,mid+16),0,'base64')!==12)return;
  const value=source.readUInt32LE(0);
  if((value&0xffffff)===region.readUIntLE(384,3))return 0;
  let best;
  for(let shift=0;shift<8;shift++){
    word.writeUIntLE(value>>>shift&0xffffff,0,3);
    let pos=region.indexOf(word);
    while(pos>=0){
      const delta=8*(pos-384)-shift;
      if(best===undefined || Math.abs(delta)<Math.abs(best))best=delta;
      if(pos>384)break;
      pos=region.indexOf(word,pos+1);
    }
  }
  return best;
}
export function clustered(a,b,split=true){
  let n=0,same=0;
  for(let j=1;j<=15;j++){
    const delta=nearest(a,b,j);
    if(delta===undefined)continue;
    if(split && delta===0){
      if(++same===4)return true;
      continue;
    }
    let i=n++;
    while(i && delta<offsets[i-1]){
      offsets[i]=offsets[i-1];
      i--;
    }
    offsets[i]=delta;
    for(let k=Math.max(i-3,0);k<=i && k+3<n;k++)
      if(offsets[k+3]-offsets[k]<=512)return true;
  }
  return false;
}
export function edgeMatch(a,b,mode){
  return Math.abs(a.length-b.length)<=a.length*0.0006 && clustered(a,b,mode!=='pooled');
}
