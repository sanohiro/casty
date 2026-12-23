// Collisions can reduce the shift but never extend it. Verify all six bytes
// before returning a match. Use one fixed workspace per synchronous caller.
export function compactSearch(bits){
  const size=1<<bits,mask=size-1;
  const table=new Uint32Array(size),next=new Uint8Array(65);
  const words=new Uint32Array(65),suffixes=new Uint16Array(65);
  const area=Buffer.allocUnsafe(6144),source=Buffer.allocUnsafe(6144);
  const view=new DataView(area.buffer,area.byteOffset,area.length);
  let epoch=0;
  function prepare(){
    epoch=(epoch+1)&65535;
    if(!epoch){table.fill(0);epoch=1;}
    for(let i=1;i<=64;i++){
      const pos=384+((i-1)>>>3)*768,shift=(i-1)&7;
      const lo=(source.readUInt32LE(pos)>>>shift)&0xffffff;
      const hi=(source.readUInt32LE(pos+3)>>>shift)&0xffffff;
      const word=lo|(hi<<24);
      words[i]=word;
      for(let k=0;k<4;k++){
        const key=(k===3?hi:word>>>(8*k))&mask;
        const old=table[key];
        if((old>>>16)!==epoch)table[key]=(epoch<<16)|((4-k)<<8);
        else if(((old>>>8)&255)>4-k)table[key]=(old&~65280)|((4-k)<<8);
      }
      const suffix=hi>>>8;
      suffixes[i]=suffix;
      const key=suffix&mask;
      let entry=table[key];
      if((entry>>>16)!==epoch)entry=(epoch<<16)|(5<<8);
      next[i]=entry&255;
      table[key]=(entry&~255)|i;
    }
  }
  function window(a,b,j){
    const mid=b.length*j>>>6<<2;
    if(mid<4096 || mid+4096>b.length || a.length<b.length)return 0;
    if(area.write(a.slice(mid-4096,mid+4096),0,'base64')!==6144 ||
       source.write(b.slice(mid-4096,mid+4096),0,'base64')!==6144)return 0;
    prepare();
    let result=0;
    for(let p=0;p<=6138;){
      const suffix=view.getUint16((p+4)|0,true);
      const entry=table[suffix&mask];
      if((entry>>>16)!==epoch){p=(p+5)|0;continue;}
      for(let i=entry&255;i;i=next[i]){
        if(suffixes[i]===suffix && words[i]===view.getUint32(p,true)){
          result|=1<<((i-1)>>>3);
          if(result===255)return result;
        }
      }
      p=(p+((entry>>>8)&255))|0;
    }
    return result;
  }
  function probe(a,b){
    if(a.length<b.length)[a,b]=[b,a];
    let count=0;
    for(let i=15;i>=1;i--){
      for(let bits=window(a,b,i);bits;bits&=bits-1)count++;
      if(count>=32)return true;
      if((i===12 && !count) || count+8*(i-1)<32)return false;
    }
    return false;
  }
  return {probe,window};
}
