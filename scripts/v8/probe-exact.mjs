// CDP encodes complete triples as four canonical Base64 characters.
// Look for a stationary group before decoding 768-byte windows.
import {nearest} from './probe-shifts.mjs';

const offsets=new Int16Array(15);
export function exactFirst(a,b){
  const size=Math.min(a.length,b.length);
  let skip=0,same=0;
  for(let j=1;j<=15;j++){
    const mid=size*j>>>6<<2;
    if(mid<512 || mid+512>a.length || mid+16>b.length)continue;
    if(a.startsWith(b.slice(mid,mid+4),mid)){
      skip|=1<<j;
      if(++same===4)return true;
    }
  }
  let n=0,remaining=15-same;
  for(let j=1;j<=15;j++){
    if(skip & (1<<j))continue;
    if(n+remaining--<4)return false;
    const delta=nearest(a,b,j);
    if(delta===undefined)continue;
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
