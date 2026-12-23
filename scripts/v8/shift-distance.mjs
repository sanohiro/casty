// Probe positions in the PNG container. Offsets are hints, not DEFLATE coordinates.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {windowMatch} from './window-native.mjs';

const before=Buffer.allocUnsafe(18),after=Buffer.allocUnsafe(768);
const keys=[3,6,12].map(n=>Buffer.allocUnsafe(n));
export function shifts(current,previous,j,key=keys[1]){
  const mid=Math.min(current.length,previous.length)*j>>>6<<2;
  if(mid<512 || mid+512>current.length || mid+24>previous.length)return;
  if(before.write(previous.slice(mid,mid+24),0,'base64')!==18 ||
    after.write(current.slice(mid-512,mid+512),0,'base64')!==768)return;
  let best;
  for(let shift=0;shift<8;shift++){
    for(let k=0;k<key.length;k++)key[k]=before[k]>>>shift | before[k+1]<<(8-shift);
    const p=after.lastIndexOf(key,384);
    if(p>=0){
      const delta=8*(p-384)-shift;
      if(best===undefined || Math.abs(delta)<Math.abs(best))best=delta;
    }
    const q=after.indexOf(key,385);
    if(q>=0){
      const delta=8*(q-384)-shift;
      if(best===undefined || Math.abs(delta)<Math.abs(best))best=delta;
    }
    if(best===0)break;
  }
  return best;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const root=process.argv[2];
  const rows=readFileSync(process.argv[3],'utf8').trim().split('\n').map(JSON.parse);
  for(const {scene,group,pairs} of rows){
    const load=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
    for(const p of pairs){
      const a=load(p.i),b=load(p.i-1);
      assert.equal(a.length,p.length);
      const offsets=keys.map(key=>Array.from({length:15},(_,k)=>shifts(a,b,k+1,key)));
      offsets[0].forEach((d,k)=>{
        assert.equal(d!==undefined,windowMatch(a,b,(k+1)/4));
        if(offsets[2][k]!==undefined)assert.notEqual(offsets[1][k],undefined);
      });
      console.log(JSON.stringify({scene,i:p.i,offsets}));
    }
  }
}
