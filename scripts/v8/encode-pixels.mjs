// Cross-check the emitted zlib stream, then repaint the original RGB frame.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {deflateSync,inflateSync} from 'node:zlib';
import {choose} from './local-encode.mjs';
import {rgb} from './rgb.mjs';

const lab=resolve(process.argv[2]);
const {paint,encode}=await import(resolve(lab,'encode-fixture.mjs'));
const methods=['base','hist','match'];
const workers=methods.map(m=>new Worker(resolve(m==='base'?'kit/base':resolve(lab,m),'lib/png-patch.js')));
async function check(scene,index,prior,image) {
  const seed=prior.toString('base64'),wireSize=4*Math.ceil(image.length/3);
  const before=rgb(prior),after=rgb(image);
  const levels=[],sizes=[];
  let hits;
  for (const [k,worker] of workers.entries()) {
    const data=Buffer.allocUnsafeSlow(image.length);
    image.copy(data);
    const done=once(worker,'message');
    worker.postMessage({seed,data,wireSize,cols:128,rows:40,local:true},[data.buffer]);
    const [{patch,buffer}]=await done;
    assert.ok(Buffer.from(buffer).equals(image));
    assert.equal(patch.length,1);
    const [{col,row,cols,rows,data:bytes}]=patch;
    const png=Buffer.from(bytes),tile=rgb(png);
    const stream=png.subarray(41,41+png.readUInt32BE(33));
    const raw=inflateSync(stream);
    if (!k) {
      // Compare the original grid with an additional quarter-step earlier.
      hits=[0,-0.25].map(shift=>{
        let count=0;
        for (let j=1;j<=16;j++) {
          const i=Math.floor((j+shift)*raw.length/17);
          if (raw.subarray(Math.max(0,i-32768),i).includes(raw.subarray(i,i+8))) count++;
        }
        return count;
      });
    }
    const opts=k?choose(raw,wireSize*0.75*0.9,k===2):{level:1};
    assert.ok(deflateSync(raw,opts).equals(stream));
    levels.push(opts.level);
    sizes.push(png.length);
    assert.equal(tile.stride,cols*30);
    assert.equal(tile.height,rows*18);
    const canvas=Buffer.from(before.bytes);
    for (let y=0;y<tile.height;y++)
      tile.bytes.copy(canvas,(row*18+y)*before.stride+col*30,y*tile.stride,(y+1)*tile.stride);
    assert.ok(canvas.equals(after.bytes));
  }
  console.log(JSON.stringify({scene,index,full:image.length,levels,sizes,hits}));
  return levels;
}
try {
  for (const scene of ['window2','quarter2']) {
    const read=i=>readFileSync(resolve(lab,'test',scene,i+'.png'));
    for (let i=1;i<24;i++) await check(scene,i,read(i-1),read(i));
  }
  // Duplicate seven noisy rows within each strip, leaving the probe rows unique.
  const before=encode(paint('window',0),2),pixels=paint('window',1);
  for (let j=0;j<17;j++) {
    const y=Math.floor(270*j/17)+1;
    for (let r=y;r<y+7;r++) {
      const at=3*(1280*r+160);
      pixels.copy(pixels,at+7*3840,at,at+480*3);
    }
  }
  const levels=await check('strips',1,before,encode(pixels,2));
  assert.deepEqual(levels,[1,0,0]);
} finally {
  for (const worker of workers) {
    const done=once(worker,'exit');
    worker.postMessage({close:true});
    assert.deepEqual(await done,[0]);
  }
}
