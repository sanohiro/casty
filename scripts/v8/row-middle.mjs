// Search for a stationary island between two possible motion regions.
// Decode one window per frame. A hit is only a reason to compare exactly.
const area=Buffer.allocUnsafe(24576),source=Buffer.allocUnsafe(6144),key=Buffer.allocUnsafe(6);
export function middle(a,b,radius=4096,slot=8){
  const mid=Math.min(a.length,b.length)*slot>>>6<<2;
  if(mid<radius || radius>16384 || radius<4096)return 0;
  const n=area.write(a.slice(mid-radius,mid+radius),0,'base64');
  if(n!==radius*1.5 || source.write(b.slice(mid-4096,mid+4096),0,'base64')!==6144)return 0;
  const bytes=area.subarray(0,n);
  let mask=0;
  for(let j=0;j<8;j++){
    const pos=384+j*768,x=source.readUInt32LE(pos),y=source.readUInt32LE(pos+3);
    for(let shift=0;shift<8;shift++){
      key.writeUIntLE((x>>>shift)&0xffffff,0,3);
      key.writeUIntLE((y>>>shift)&0xffffff,3,3);
      if(bytes.includes(key)){mask|=1<<j;break;}
    }
  }
  return mask;
}

export function enoughMiddle(a,b){
  if(a.length<b.length)[a,b]=[b,a];
  let count=0;
  for(let i=6;i<=8;i++){
    for(let bits=middle(a,b,4096,i);bits;bits&=bits-1)count++;
    if(count>=8)return true;
  }
  return false;
}

export function refineMiddle(a,b){
  if(a.length<b.length)[a,b]=[b,a];
  let count=0;
  for(let i=6;i<=8;i++){
    for(let bits=middle(a,b,4096,i);bits;bits&=bits-1)count++;
    if(count>10)return true;
  }
  if(count<6)return false;
  count=0;
  for(let i=5.5;i<=8.5;i++){
    for(let bits=middle(a,b,4096,i);bits;bits&=bits-1)count++;
    if(count>=10)return true;
  }
  return false;
}

// Work backwards. The last four sites can veto without probing the rest.
export function spread(a,b){
  if(a.length<b.length)[a,b]=[b,a];
  let count=0;
  for(let i=15;i>=1;i--){
    for(let bits=middle(a,b,4096,i);bits;bits&=bits-1)count++;
    if(count>=32)return true;
    if((i===12 && !count) || count+8*(i-1)<32)return false;
  }
  return false;
}
