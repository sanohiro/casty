// casty v2.0.1 | Node 22.2+ | node compare-center.mjs [baseline checkout] [trial checkout]
// This script only reads a trusted casty checkout. Test pattern frames cycle through seven states.
// Local PNG worker round trips, excluding browser capture, Base64, terminal and SSH.
// Each reported time is the median of 11 batches of 3 calls after 4 warm-up batches.
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import assert from 'node:assert/strict';

const file = resolve(process.argv[2] || '.', 'lib/png-patch.js');
const original = readFileSync(file, 'utf8');
const trial = readFileSync(resolve(process.argv[3] || './proposed', 'lib/png-patch.js'), 'utf8');
const reverse = process.argv.includes("--reverse");
const width = 1920, height = 1080, stride = 3*width+1, cols = 160, rows = 45;
function chunk(tag, bytes) {
  const b = Buffer.alloc(bytes.length + 12);
  b.writeUInt32BE(bytes.length);
  b.write(tag, 4);
  bytes.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length-4);
  return b;
}
function png(raw) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const up = Buffer.from(raw);
  for (let y = height-1; y >= 0; y--) {
    const a = stride*y;
    up[a] = 2;
    if (y) for (let i = a+1; i < a+stride; i++) up[i] -= raw[i-stride];
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(up, {level: 1})), chunk('IEND', Buffer.alloc(0))]);
}
let state = 23;
function box(buf, x, y, w, h, mask = 255) {
  for (let j = y; j < y+h; j++) for (let k = 0; k < w*3; k++) {
    state = (Math.imul(1664525, state) + 1013904223) | 0;
    buf[j*stride+1+3*x+k] = (state >>> 24) & mask;
  }
}
const base = Buffer.alloc(stride*height, 246);
for (let y = 32; y < 1060; y += 34)
  for (let x = 80; x < 1500; x += 90) box(base, x, y, 64, 15, 128);

const seed = png(base).toString('base64');
// Pass a third checkout to alternate bursts of large and small changes.
if (process.argv[4] && !reverse) {
  await mixed();
} else {
  await fixed();
}

async function fixed() {
  const median = a => [...a].sort((a,b) => a-b)[a.length >> 1];
  async function measure(workers, name, w, h) {
    const x = (width-w)/2, y = (height-h)/2;
    const frames = [];
    for (let i = 0; i < 7; i++) {
      const buf = Buffer.from(base);
      box(buf, x, y, w, h, 7);
      frames.push(png(buf));
    }
    assert.ok(frames.every(f => f.length < 2*1024*1024));
    for (const m of workers) m.postMessage({seed});
    const samples = [[], []];
    const expected = new Map();
    for (let j = -4; j < 11; j++) for (let k = 0; k < 2; k++) {
      const idx = (j+4+k+Number(reverse))%2, m = workers[idx];
      let total = 0;
      for (let n = 0; n < 3; n++) {
        const i = ((j+4)*3+n) % frames.length;
        const data = frames[i];
        const b = Buffer.allocUnsafeSlow(data.length);
        data.copy(b);
        const start = performance.now();
        m.postMessage({data:b, wireSize:4*Math.ceil(data.length/3), cols, rows, local:true}, [b.buffer]);
        const [{patch,buffer}] = await once(m, 'message', {signal: AbortSignal.timeout(15000)});
        total += performance.now() - start;
        if (name === 'center') {
          assert.equal(patch, undefined);
          assert.ok(Buffer.from(buffer).equals(data));
        } else {
          assert.ok(patch?.length);
          if (!expected.has(i)) expected.set(i,patch);
          assert.deepEqual(patch,expected.get(i));
        }
      }
      if (j >= 0) samples[idx].push(total/3);
    }
    const [a,b] = samples.map(median);
    return {name, original_ms:+a.toFixed(3), trial_ms:+b.toFixed(3), speedup:+(a/b).toFixed(2),samples_ms:samples};
  }

  const workers = (reverse ? [trial, original] : [original, trial]).map(src =>
    new Worker(new URL('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))));
  if (reverse) workers.reverse();
  try {
    const results = [];
    const scenes = [['center',1280,720], ['medium', 300,180], ['small',4,24]];
    for (const scene of (reverse ? scenes.reverse() : scenes)) {
      results.push(await measure(workers,...scene));
    }
    if (reverse) results.reverse();
    console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,v8:process.versions.v8,results}));
  } finally {
    await Promise.all(workers.map(m => m.terminate()));
  }
}

async function mixed() {
  const images = [];
  for (const [w,h] of [[1280,720],[4,24]]) {
    const set=[];
    for (let i=0;i<7;i++) {
      const b=Buffer.from(base);
      box(b,(width-w)/2,(height-h)/2,w,h,7);
      set.push(png(b));
    }
    images.push(set);
  }
  const paths=process.argv.slice(2);
  const workers=paths.map(path => new Worker(resolve(path,'lib/png-patch.js')));
  async function replay(worker, span) {
    let sum=0;
    const outputs=[];
    for (let i=0;i<24;i++) {
      if(i===0) worker.postMessage({seed});
      const data=images[Math.floor(i/span)%2][i%7];
      const b=Buffer.allocUnsafeSlow(data.length);
      data.copy(b);
      const start=performance.now();
      worker.postMessage({data:b,wireSize:4*Math.ceil(data.length/3),cols,rows,local:true},[b.buffer]);
      const [{patch}] = await once(worker,'message');
      sum+=performance.now()-start;
      assert.notEqual(patch,null);
      outputs.push(patch);
    }
    return [sum/24, outputs];
  }
  try {
   for(const span of [12,1]) {
    for(let i=-1;i<6;i++) {
     let expected;
     const times={};
     for(let k=0;k<3;k++) {
      const j=(i+1+(i%2?2:1)*k)%3;
      const [ms,output]=await replay(workers[j],span);
      if(expected) assert.deepEqual(output,expected);
      expected=output;
      times[paths[j]]=ms;
     }
     if(i>=0) console.log(JSON.stringify({span,i,...times}));
    }
   }
  } finally {await Promise.all(workers.map(w=>w.terminate()));}
}
