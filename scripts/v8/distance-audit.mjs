// A short match can veto a speculative full transfer. It can never
// authorize a crop. Record every match to expose accidental vetoes.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';

const [lab,...files]=process.argv.slice(2);
const distances=[16,32,64,96,128,192];
function longest(a,b,k){
  const from=a.length-k*1024,center=b.length-k*1024;
  const region=b.subarray(center-8192,center+8192);
  const sample=Buffer.allocUnsafe(16);
  let best=0;
  for(let bits=0;bits<8;bits++){
    for(let i=0;i<16;i++) sample[i]=(a[from+i]>>>bits)|(a[from+i+1]<<(8-bits));
    for(const n of [16,12,8,6,4]){
      if(n<=best) break;
      if(region.includes(sample.subarray(0,n))) {best=n;break;}
    }
  }
  return best;
}
for(const file of files){
  for(const s of readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)){
    if(s.group==='test') continue;
    const read=i=>readFileSync(resolve(lab,s.group==='normal'?'corpus/normal':s.group,s.scene,i+'.png'));
    for(const p of s.pairs){
      if(!p.broad || p.delta<=8192) continue;
      const gap=p.gap??1,a=read(p.i-gap),b=read(p.i);
      assert.equal(Math.abs(a.length-b.length),p.delta);
      const lengths=distances.map(k=>longest(a,b,k));
      console.log(JSON.stringify({scene:s.scene,i:p.i,gap,delta:p.delta,saved:p.saved,lengths}));
    }
  }
}
