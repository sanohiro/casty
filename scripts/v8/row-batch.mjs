// Batch the 8 positions x 8 bit offsets into one traversal. Chains retain
// every duplicate. The first two bytes select candidates, four verify them.
const heads=new Uint8Array(65536),links=new Uint8Array(65);
const remainder=new Uint32Array(65),prefix=new Uint16Array(65);
const area=Buffer.allocUnsafe(6144),source=Buffer.allocUnsafe(6144);
export function batchMask(area,source){
  for(let i=1;i<=64;i++){
    const j=(i-1)>>>3,shift=(i-1)&7,pos=384+j*768;
    const k=source.readUIntLE(pos,3)>>>shift & 65535;
    prefix[i]=k;
    links[i]=heads[k];
    heads[k]=i;
    remainder[i]=(source.readUInt32LE(pos+2)>>>shift)|(source[pos+6]<<(32-shift) & (shift? -1:0));
  }
  let mask=0;
  for(let pos=0;pos<=6138;pos++){
    let i=heads[area[pos]|area[pos+1]<<8];
    if(!i)continue;
    const tail=area.readUInt32LE(pos+2);
    do {
      if(remainder[i]===tail)mask|=1<<((i-1)>>>3);
      i=links[i];
    } while(i);
  }
  for(let i=1;i<=64;i++)heads[prefix[i]]=0;
  return mask;
}
export function batchWindow(a,b,slot){
  const mid=Math.min(a.length,b.length)*slot>>>6<<2;
  if(mid<4096 || mid+4096>Math.min(a.length,b.length))return 0;
  if(area.write(a.slice(mid-4096,mid+4096),0,'base64')!==6144 ||
     source.write(b.slice(mid-4096,mid+4096),0,'base64')!==6144)return 0;
  return batchMask(area,source);
}
export function batchSpread(a,b){
  if(a.length<b.length)[a,b]=[b,a];
  let count=0;
  for(let i=15;i>=1;i--){
    for(let bits=batchWindow(a,b,i);bits;bits&=bits-1)count++;
    if(count>=32)return true;
    if((i===12 && !count) || count+8*(i-1)<32)return false;
  }
  return false;
}

// A two-byte suffix absent from every key permits advancing five bytes.
// Use a generation stamp to avoid clearing the whole table per window.
const stamps=new Uint32Array(65536),next=new Uint8Array(65),words=new Uint32Array(65);
const last=new Uint8Array(65536),step=new Uint8Array(65536);
let epoch=0;
export function skipMask(area,source,scan=scanBytes){
  epoch=(epoch+1)>>>0;
  if(!epoch){stamps.fill(0);epoch=1;}
  for(let i=1;i<=64;i++){
    const pos=384+((i-1)>>>3)*768,shift=(i-1)&7;
    const x=source.readUInt32LE(pos),y=source.readUInt32LE(pos+3);
    const lo=(x>>>shift & 0xffffff),hi=(y>>>shift & 0xffffff);
    const word=lo|(hi<<24);
    words[i]=word;
    for(let k=0;k<4;k++){
      const pair=k===3 ? hi&65535 : (word>>>(8*k))&65535;
      if(stamps[pair]!==epoch){
        stamps[pair]=epoch;
        step[pair]=4-k;
        last[pair]=0;
      }else if(step[pair]>4-k)step[pair]=4-k;
    }
    const pair=hi>>>8;
    if(stamps[pair]!==epoch){
      stamps[pair]=epoch;
      step[pair]=5;
      last[pair]=0;
    }
    next[i]=last[pair];
    last[pair]=i;
  }
  return scan(area);
}

const view=new DataView(area.buffer,area.byteOffset,area.length);
export function scanBytes(area){
  let mask=0;
  for(let p=0;p<=6138;){
    const pair=area[p+4]|area[p+5]<<8;
    if(stamps[pair]!==epoch){p+=5;continue;}
    for(let i=last[pair];i;i=next[i]){
      if(words[i]===area.readUInt32LE(p))mask|=1<<((i-1)>>>3);
    }
    p+=step[pair];
  }
  return mask;
}
export function skipWindow(a,b,slot){
  const mid=Math.min(a.length,b.length)*slot>>>6<<2;
  if(mid<4096 || mid+4096>Math.min(a.length,b.length))return 0;
  if(area.write(a.slice(mid-4096,mid+4096),0,'base64')!==6144 ||
     source.write(b.slice(mid-4096,mid+4096),0,'base64')!==6144)return 0;
  return skipMask(area,source);
}
export function skipSpread(a,b){
  if(a.length<b.length)[a,b]=[b,a];
  let count=0;
  for(let i=15;i>=1;i--){
    for(let bits=skipWindow(a,b,i);bits;bits&=bits-1)count++;
    if(count>=32)return true;
    if((i===12 && !count) || count+8*(i-1)<32)return false;
  }
  return false;
}

export function scanView(){
  let mask=0;
  for(let p=0;p<=6138;){
    const pair=view.getUint16((p+4)|0,true);
    if(stamps[pair]!==epoch){p=(p+5)|0;continue;}
    for(let i=last[pair];i;i=next[i]){
      if(words[i]===view.getUint32(p,true))mask|=1<<((i-1)>>>3);
    }
    p=(p+step[pair])|0;
  }
  return mask;
}
export function viewWindow(a,b,slot){
  const mid=Math.min(a.length,b.length)*slot>>>6<<2;
  if(mid<4096 || mid+4096>Math.min(a.length,b.length))return 0;
  if(area.write(a.slice(mid-4096,mid+4096),0,'base64')!==6144 ||
     source.write(b.slice(mid-4096,mid+4096),0,'base64')!==6144)return 0;
  return skipMask(area,source,scanView);
}
export function viewSpread(a,b){
  if(a.length<b.length)[a,b]=[b,a];
  let count=0;
  for(let i=15;i>=1;i--){
    for(let bits=viewWindow(a,b,i);bits;bits&=bits-1)count++;
    if(count>=32)return true;
    if((i===12 && !count) || count+8*(i-1)<32)return false;
  }
  return false;
}
