// Compare interchangeable window searches against the original, including
// overlapping words and a final candidate at the end of the search area.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {windowMatch} from './probe-window.mjs';

const key=Buffer.allocUnsafe(12),area=Buffer.allocUnsafe(768),needle=Buffer.allocUnsafe(3);
const first=new Uint8Array(256);
function nativeWord(word,n){
  const bytes=area.subarray(0,n);
  for(let i=0;i<8;i++){
    needle.writeUIntLE((word>>>i)&0xffffff,0,3);
    if(bytes.includes(needle))return true;
  }
  return false;
}
function tagged(word,n){
  first.fill(0);
  for(let i=0;i<8;i++)first[word>>>i&255]|=1<<i;
  for(let i=0;i+2<n;i++){
    let mask=first[area[i]];
    if(!mask)continue;
    const value=area[i]|area[i+1]<<8|area[i+2]<<16;
    while(mask){
      const shift=31-Math.clz32(mask);
      if((word>>>shift&0xffffff)===value)return true;
      mask^=1<<shift;
    }
  }
  return false;
}
function direct(word,n){
  for(let i=0;i<8;i++){
    const candidate=word>>>i&0xffffff;
    let offset=-1;
    while((offset=area.indexOf(candidate&255,offset+1))>=0 && offset+2<n){
      if((area[offset+1]|area[offset+2]<<8)===(candidate>>>8))return true;
    }
  }
  return false;
}
function search(a,b,q,which){
  const mid=Math.min(a.length,b.length)*q>>>4<<2;
  if(!which)return windowMatch(a,b,q);
  const n=area.write(a.slice(mid-512,mid+512),0,'base64');
  key.write(b.slice(mid,mid+16),0,'base64');
  const word=key.readUInt32LE(0);
  if(which===1)return nativeWord(word,n);
  if(which===2)return tagged(word,n);
  return direct(word,n);
}
for(let i=0;i<8;i++){
  for(const word of [0,0xffffffff,0x13375429,0x80808080]){
    area.fill(86);
    area.writeUIntLE(word>>>i&0xffffff,765,3);
    for(const check of [nativeWord,tagged,direct])assert.equal(check(word,768),true);
  }
}
const root=process.argv[2];
for(const [group,scene] of [['frames','film'],['frames','feed'],['frames','hud'],['frames','gallery'],['holdout','ticker'],['phases','phaseResume']]){
  const frames=Array.from({length:24},(_,i)=>readFileSync(resolve(root,group,scene,i+'.png'),'base64'));
  function batch(which){
    let total=0;
    for(let i=1;i<frames.length;i++){
      let mask=0;
      for(let q=1;q<=15;q++)mask=mask*2+Number(search(frames[i],frames[i-1],q/4,which));
      total=total*65537+mask|0;
    }
    return total;
  }
  for(let i=1;i<frames.length;i++)for(let q=1;q<=15;q++){
    const args=[frames[i],frames[i-1],q/4];
    const expected=search(...args,0);
    for(let k=1;k<4;k++)assert.equal(search(...args,k),expected);
  }
  const expected=batch(0);
  const us={original:[],native:[],tagged:[],direct:[]};
  const samples=Object.values(us);
  for(let round=-6;round<24;round++)for(let j=0;j<4;j++){
    const which=(round+6+j)%4;
    const start=performance.now();
    const value=batch(which);
    const elapsed=(performance.now()-start)*1000/23;
    assert.equal(value,expected);
    if(round>=0)samples[which].push(+elapsed.toFixed(3));
  }
  console.log(JSON.stringify({scene,us}));
}
