// Use identical widths and change the number of distinct starting
// rows. Five rows overflow the three-entry prefix cache, one stays hot.
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {deflateSync,crc32} from 'node:zlib';
const lab=process.argv[2];
const width=1280, height=720, stride=width*3+1;
const raw=Buffer.alloc(height*stride);
let state=123;
for(let r=0;r<height;r++) {
  raw[r*stride]=2;
  if(r%32===0) for(let k=1;k<stride;k++) {
    state = (Math.imul(state,1664525)+1013904223)>>>0;
    raw[r*stride+k]=state>>>30;
  }
}
function png(i,period){
  const f=Buffer.from(raw);
  if(i>=0){
    // Alternating horizontal halves force misses even on adjacent rows.
    const miss=period===11;
    const pos=(miss?288+18*(i%11):period===23?216+18*(i%period):504+36*(i%period))*stride+1+3*(miss?(i%2?672:32):120);
    for(let k=0;k<(miss?1536:3072);k++) { f[pos+k]+=101+i; f[pos+24*stride+k]-=101+i; }
  }
  const bytes=deflateSync(f,{level:1});
  const h=Buffer.alloc(41);
  Buffer.from('89504e470d0a1a0a','hex').copy(h);
  h.writeUInt32BE(13,8);h.write('IHDR',12);
  h.writeUInt32BE(width,16);h.writeUInt32BE(height,20);h.writeUInt32BE(0x08020000,24);
  h.writeUInt32BE(crc32(h.subarray(12,29)),29);
  h.writeUInt32BE(bytes.length,33);h.write('IDAT',37);
  const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(bytes,crc32(Buffer.from('IDAT'))));
  return Buffer.concat([h,bytes,crc,Buffer.from('0000000049454e44ae426082','hex')]);
}

for(const period of [1,5,23,11]){
  const folder=resolve(lab,'bands'+period);
  mkdirSync(folder,{recursive:true});
  const frames=Array.from({length:81},(_,i)=>({
    phase:'band',pos:'fixed',data:png(i-1,period).toString('base64')
  }));
  if(frames.some(f=>f.data.length<32768))throw Error('Below eligibility threshold');
  writeFileSync(resolve(folder,'band.json'),JSON.stringify(frames));
}
