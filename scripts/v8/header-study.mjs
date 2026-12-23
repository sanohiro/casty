// Measure only the admission check after the PNG signature has matched.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const scratch=Buffer.allocUnsafe(24);
function copied(data) {
  const header=Buffer.from(data.slice(0,32),'base64');
  return header.length===24 && header.readUInt32BE(16)*header.readUInt32BE(20)>=1600000;
}
function reused(data) {
  return scratch.write(data.slice(0,32),'base64')===24 &&
    scratch.readUInt32BE(16)*scratch.readUInt32BE(20)>=1600000;
}
function bounded(data) {
  return scratch.write(data,0,24,'base64')===24 &&
    scratch.readUInt32BE(16)*scratch.readUInt32BE(20)>=1600000;
}
const map=new Uint8Array(256).fill(255);
Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/').forEach((s,i)=>map[s.charCodeAt(0)]=i);
function direct(data) {
  if (data.length<32) return false;
  let acc=0,w=0;
  for(let i=21;i<32;i++) {
    const code=data.charCodeAt(i);
    if (code>127 || map[code]===255) return false;
    acc=(acc<<6)|map[code];
    if(i===26) w=(map[data.charCodeAt(21)]&12)*2**28+(acc>>>2);
  }
  return w*(acc>>>0)>=1600000;
}
const methods=[copied,reused,bounded,direct];
const inputs=[];
for (const dir of ['frames','fhd','retina']) {
  for (const scene of ['ad','film','animation']) {
    for(let i=0;i<3;i++) {
      const text=readFileSync(resolve(process.argv[2],dir,scene,i+'.png'),'base64');
      inputs.push(text);
      for(const method of methods) assert.equal(method(text),dir!=='frames');
    }
  }
}
for (const w of [0,1,1280,16384,64000,2**32-1]) for(const h of [0,1,83,1250,2048,2**32-1]) {
  const b=Buffer.alloc(24,255);
  b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);
  for (const method of methods) assert.equal(method(b.toString('base64')),w*h>=1600000);
}
const samples=methods.map(()=>[]);
const n=1000;
for(let j=-4;j<12;j++) {
  for(let k=0;k<methods.length;k++) {
    const index=(j+4+k)%methods.length,method=methods[index];
    let count=0;
    const start=performance.now();
    for(let repeat=0;repeat<n;repeat++) for(const input of inputs) count+=method(input);
    const ns=(performance.now()-start)*1e6/(inputs.length*n);
    assert.equal(count,18*n);
    if(j>=0) samples[index].push(+ns.toFixed(2));
  }
}
console.log(JSON.stringify({scene:'header',node:process.version,unit:'ns',modes:methods.map(f=>f.name),samples}));
