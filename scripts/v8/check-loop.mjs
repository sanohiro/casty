// Cross-check every DEFLATE coordinate before timing the same immutable stream.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {constants,deflateSync} from 'node:zlib';
import {indexBlocks,unpackIDAT} from './restart.mjs';

const [root,...dirs]=process.argv.slice(2);
const names=process.env.ARM_RETURN ? ['tableMask','slotReturn','arrayReturn','earlyReturn']
  : process.env.ARM_INDEX ? ['separateLoop','lowBits','matchMask','uintIndex','tableMask','tableOnly']
  : process.env.INLINE_MASK ? ['bothLoop','wordMask','inlineMask','lowBits']
  : process.env.FIELD_MASK ? ['separateLoop','signShift','lowBits','matchMask']
  : process.env.INDEX_NUMBER ? ['separateLoop','signedWord','signedBits','typedLength']
  : process.env.SEPARATE ? ['bothLoop','separateLoop','separateShape','separateState']
  : process.env.PAIR ? ['splitLoop','pairLoop','matchLoop','bothLoop'] : ['afterSum','localLoop','wideLoop','splitLoop','packedLoop'];
const methods=await Promise.all(names.map(async name=>
  (await import(resolve(root,name,'lib/fast-index.mjs'))).fastIndex));
let checks=0,points=0,offsets=0;
function check(data){
  const expected=indexBlocks(data).map(({bit,out})=>[bit,out]);
  for(const method of methods) {
    const blocks=method(data);
    assert.deepEqual(blocks.map(p=>[p.bit,p.out]),expected);
    if (blocks.length>1) {
      const i=(blocks.length-1)>>1;
      const p=blocks[i];
      assert.deepEqual(method(data,data.length,p.bit,p.out),blocks.slice(i+1));
      offsets++;
    }
  }
  checks++;
  points+=expected.length;
}
for (const n of [0,1,16385,524288]) {
  const data=Buffer.alloc(n);
  for(let i=0;i<n;i++) data[i]=(i*131+i*i+(i>>12))&255;
  for (const options of [{level:0},{strategy:constants.Z_FIXED},{level:1},{level:9}]) {
    const stream=deflateSync(data,options);
    check(Buffer.concat([Buffer.alloc(3),stream]).subarray(3));
  }
}
const cases=[];
for(const dir of dirs) {
  for (const scene of readdirSync(dir).filter(s=>s!=='profile').sort()) {
    for(let i=0;i<24;i++){
      const png=readFileSync(resolve(dir,scene,i+'.png'));
      const data=unpackIDAT(png);
      check(data);
      if(!i && ['ad','ads','film','tile580','bottomvideo','gallery','sweepDown'].includes(scene))
        cases.push({scene,width:png.readUInt32BE(16),data});
    }
  }
}
console.log(JSON.stringify({checks,points,offsets}));
for(const {scene,width,data} of cases) {
  const timings=Object.fromEntries(names.map(n=>[n,[]]));
  for(let i=-5;i<15;i++) for(let k=0;k<names.length;k++){
    const j=(k+i+5)%names.length;
    const start=performance.now();
    const blocks=methods[j](data);
    const elapsed=performance.now()-start;
    assert.ok(blocks.length);
    if(i>=0) timings[names[j]].push(+elapsed.toFixed(4));
  }
  console.log(JSON.stringify({scene,width,timings}));
}
