// Isolate native work from sender scheduling. The two builds receive the
// same IDAT and filtered scanlines. Encode a fixed band as a second test.
import {inflateSync,deflateSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const [dir,mode,round]=process.argv.slice(2);
const inputs=Array.from({length:12},(_,i)=>{
  const png=readFileSync(resolve(dir,'topOnly',i+'.png'));
  const pieces=[];
  for(let pos=8;pos<png.length;){
    const n=png.readUInt32BE(pos);
    if(png.toString('ascii',pos+4,pos+8)==='IDAT') pieces.push(png.subarray(pos+8,pos+8+n));
    pos+=12+n;
  }
  const compressed=Buffer.concat(pieces);
  const raw=inflateSync(compressed);
  assert.equal(raw.length,3841*720);
  const band=raw.subarray(0,3841*90);
  assert.deepEqual(inflateSync(deflateSync(band,{level:1})),band);
  return {compressed,raw,band};
});
const out=Buffer.alloc(3841*720);
const op={
  decode:({compressed,raw})=>inflateSync(compressed,{chunkSize:raw.length+1}).length,
  encode:({band})=>deflateSync(band,{level:1}).length,
  copy:({raw})=>raw.copy(out)
}[mode];
let size=0;
for(const x of inputs) op(x);
const usage=process.cpuUsage(),start=performance.now();
for(let i=0;i<60;i++) size+=op(inputs[i%12]);
const elapsed=performance.now()-start;
const {user,system}=process.cpuUsage(usage);
console.log(JSON.stringify({round:Number(round),mode,size,elapsed,cpuMs:(user+system)/1000}));
