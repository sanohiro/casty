// Fast path for the 15 fixed probes. Only a complete comparison can produce a crop.
const area=Buffer.allocUnsafe(768),source=Buffer.allocUnsafe(12),needle=Buffer.allocUnsafe(3);
export function windowMatch(a,b,q){
  const mid=Math.min(a.length,b.length)*q>>>4<<2;
  if(mid<512 || mid+512>Math.min(a.length,b.length))return false;
  if(area.write(a.slice(mid-512,mid+512),0,'base64')!==768 ||
     source.write(b.slice(mid,mid+16),0,'base64')!==12)return false;
  const word=source.readUInt32LE(0);
  for(let i=0;i<8;i++){
    needle.writeUIntLE((word>>>i)&0xffffff,0,3);
    if(area.includes(needle))return true;
  }
  return false;
}
