// Measure admission on the same sequence with distinct keys. No zlib work
// belongs in this timer. The original data stay alive for each rotation.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {unpackIDAT} from './restart.mjs';

const [root,dir]=process.argv.slice(2);
const frames=Array.from({length:24},(_,i)=>
  unpackIDAT(readFileSync(resolve(dir,'badgeOnce',i+'.png'))));
const [compressed,...rest]=frames;
const pixels=inflateSync(compressed);
const names=['sparseSeven','hintSeven','fineSeven'];
const methods=await Promise.all(names.map(async name=>
  import(resolve(root,name,'lib/reference.mjs'))));
for(const shuffled of [false,true]) {
  const input=shuffled?rest.map((_,i)=>rest[11*i%rest.length]):rest;
  const samples=names.map(()=>[]);
  const bytes=[];
  for(let i=-6;i<24;i++){
    for(let j=0;j<methods.length;j++){
      const k=(i+6+j)%methods.length;
      const {chooseReference,learnReference}=methods[k];
      const base={compressed,pixels,known:0};
      const start=performance.now();
      for(const data of input){
        const reference=chooseReference(base,data,pixels.length);
        if(!reference?.first)throw Error('Unexpected duplicate key');
        learnReference(base,{reference});
      }
      const us=1000*(performance.now()-start)/input.length;
      assert.equal(base.family.items.length,7);
      if(i>=0)samples[k].push(+us.toFixed(3));
      bytes[k]=base.family.reserved;
    }
  }
  console.log(JSON.stringify({shuffled,names,bytes,us:samples}));
}
