// Keep two independent zlib streams across the area test. A miss then
// consumes only the unread suffix, including the original zlib trailer.
import {createInflate} from 'node:zlib';
import {exceedsQuarter,reject} from './front.mjs';

const size=3841*720;
const signature=Buffer.from('89504e470d0a1a0a','hex');

function input(png) {
  // The synchronous path shares scratch. Two pending writes must own
  // distinct compressed data until both callbacks have run.
  if (png.length<262144 || !png.subarray(0,8).equals(signature) ||
      png.readUInt32BE(8)!==13 || png.readUInt32BE(12)!==0x49484452 ||
      png.readUInt32BE(16)!==1280 || png.readUInt32BE(20)!==720 ||
      png.readUInt32BE(24)!==0x08020000 || png[28]) return;
  const dest=Buffer.allocUnsafeSlow(png.length);
  let off=0;
  for (let at=33;at+12<=png.length;) {
    const length=png.readUInt32BE(at), tag=png.readUInt32BE(at+4);
    if (tag===0x49454e44) return off ? dest.subarray(0,off) : undefined;
    if (tag!==0x49444154 || at+12+length>png.length) return;
    png.copy(dest,off,at+8,at+8+length);
    off+=length;
    at+=length+12;
  }
}

function reader(data,split) {
  // Reserve one extra byte to avoid a second output allocation at the
  // exact image size. Never depend on chunks sharing their backing store.
  const stream=createInflate({chunkSize:size+1});
  const chunks=[];
  let length=0, pending;
  stream.on('data',chunk=>{
    length+=chunk.length;
    if (length>size) stream.destroy(new Error('Oversize PNG'));
    else chunks.push(chunk);
  });
  stream.on('error',error=>pending?.(error));
  function step(end) {
    return new Promise((resolve,reject)=>{
      pending=reject;
      if (end) {
        stream.once('end',resolve);
        stream.end(data.subarray(split));
      } else {
        stream.write(data.subarray(0,split),error=>error ? reject(error) : resolve());
      }
    });
  }
  function pixels() {
    const first=chunks[0];
    if (!first) return Buffer.alloc(0);
    if (chunks.length===1) return first;
    let pos=first.byteOffset;
    for (const chunk of chunks) {
      if (chunk.buffer!==first.buffer || chunk.byteOffset!==pos) return Buffer.concat(chunks,length);
      pos+=chunk.length;
    }
    return Buffer.from(first.buffer,first.byteOffset,length);
  }
  return {step,pixels,close:()=>stream.destroy()};
}

export async function pair(seed,data,mode,count) {
  if (!seed || typeof data==='string' || data.length<262144) return;
  // The cheap probe only decides whether to start streams. The area
  // proof remains mandatory before sending a full image early.
  if ((mode==='gated' || mode==='serial') && !reject(seed,data,'hint',count)) return;
  const a=input(typeof seed==='string' ? Buffer.from(seed,'base64') : seed);
  const b=input(Buffer.from(data.buffer,data.byteOffset,data.byteLength));
  if (!a || !b) return;
  const readers=[a,b].map(buf=>reader(buf,mode==='bulk' ? 0 : Math.floor(buf.length*0.30)));
  async function advance(end) {
    if (mode==='serial') {
      for (const r of readers) await r.step(end);
    } else await Promise.all(readers.map(r=>r.step(end)));
  }
  try {
    if (mode!=='bulk') {
      await advance(false);
      const left=readers[0].pixels(),right=readers[1].pixels();
      if (exceedsQuarter(left,right)) {
        // Resumed streams count as full inflations only. No prefix is
        // decoded twice except for the independent 4 KiB gate.
        count?.(left.length);
        count?.(right.length);
        return {skip:true};
      }
    }
    await advance(true);
    return {base:readers[0].pixels(),frame:readers[1].pixels()};
  } finally {
    for (const r of readers) r.close();
  }
}
