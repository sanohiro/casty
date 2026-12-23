// Force a one-pixel change away from the probe, then clear and replace the base.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {crc32, deflateSync} from 'node:zlib';
import {rgb} from '../../kit/rgb.mjs';

const read = i => readFileSync(new URL('../../kit/cadence/cadenceStill/'+i+'.png', import.meta.url));
const seed = read(0), frame = read(1);
const {bytes, stride, height} = rgb(frame);

function encode() {
  const raw = Buffer.alloc((stride+1)*height, 2);
  for (let y=0; y<height; y++) {
    for (let i=y*stride; i<(y+1)*stride; i++)
      raw[i+y+1] = bytes[i] - (y ? bytes[i-stride] : 0);
  }
  const body = deflateSync(raw, {level:1});
  const tag = Buffer.concat([Buffer.from('IDAT'), body]);
  const size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  crc.writeUInt32BE(crc32(tag));
  return Buffer.concat([frame.subarray(0,33), size, tag, crc, frame.subarray(-12)]);
}

const inputs = [frame,frame];
for (const [x,y] of [[630,540],[730,570],[850,700],[20,400]]) {
  const i = y*stride+3*x;
  bytes[i] ^= 255;
  inputs.push(encode(),frame);
  bytes[i] ^= 255;
}
inputs.push(seed,frame);
const workers = process.argv.slice(2).map(root => new Worker(resolve(root,'lib/png-patch.js')));
try {
  for (const local of [true,false,true]) {
    for (const worker of workers) worker.postMessage({seed:seed.toString('base64')});
    let previous;
    for (const [index,data] of inputs.entries()) {
      const patches = await Promise.all(workers.map(async worker => {
        worker.postMessage({data,local,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)});
        return (await once(worker,'message'))[0].patch;
      }));
      const [base,...others] = patches;
      assert.ok(Array.isArray(base));
      if (data===seed) assert.deepEqual(base,[]);
      if (index>=2 && index<=9) assert.notDeepEqual(base,previous);
      for (const trial of others) assert.deepEqual(trial,base);
      previous = base;
    }
    for (const worker of workers) worker.postMessage({discard:true});
  }
} finally {
  await Promise.all(workers.map(worker => worker.terminate()));
}
console.log(JSON.stringify({workers:workers.length, frames:inputs.length*3}));
