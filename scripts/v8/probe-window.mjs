// A matching word is only a scheduling hint. Windows can cross PNG chunk headers.
const area=Buffer.allocUnsafe(4096);
const key=Buffer.allocUnsafe(12);
export function windowMatch(a,b,quarter,radius=512,shifts=8){
  const mid=Math.min(a.length,b.length)*quarter>>>4<<2;
  if(mid<radius || mid+radius>Math.min(a.length,b.length))return false;
  const size=area.write(a.slice(mid-radius,mid+radius),0,'base64');
  key.write(b.slice(mid,mid+16),0,'base64');
  const word=key.readUInt32LE(0);
  const haystack=area.subarray(0,size);
  for(let shift=0;shift<shifts;shift++){
    const offset=haystack.indexOf((word>>>shift)&255);
    if(offset<0)continue;
    const needle=word>>>shift & 0xffffff;
    for(let p=offset;p>=0 && p+3<=size;p=haystack.indexOf(needle&255,p+1)){
      if(haystack.readUIntLE(p,3)===needle)return true;
    }
  }
  return false;
}
