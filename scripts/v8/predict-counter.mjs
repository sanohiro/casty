// Change only the specified rectangles. Filter after composition so Up
// includes the real boundary with the stationary background.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {crc32,deflateSync} from 'node:zlib';
import {rgb} from './rgb.mjs';
import {isBroad} from './tail-probe.mjs';

const [lab,version,out]=process.argv.slice(2);
assert.equal(process.versions.node.split('.')[0],version);
writeFileSync(resolve(out,'env'+version+'.json'),JSON.stringify({versions:process.versions,arch:process.arch,
  os:os.platform(),release:os.release(),cpu:os.cpus()[0].model})+'\n');
const width=1280,height=720,stride=3*width;
const scenes={
  ad:[[0,0,320,90]],
  window:[[160,0,480,270]],
  quarter:[[0,0,640,360]],
  edges:[[0,0,1280,90],[0,630,1280,90]],
  footer:[[0,540,480,180]],
  wide:[[0,0,1280,360]],
  wideLight:[[0,0,1280,360]],
};
function noise(n,seed) {
  const bytes=Buffer.alloc(n);
  for (let i=0;i<n;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    bytes[i]=seed>>>24;
  }
  return bytes;
}
const background=Buffer.alloc(stride*height,226);
noise(stride*180,1731).copy(background,stride*360);
function paint(scene,i) {
  const pixels=Buffer.from(background);
  for (const [x,y,w,h] of scenes[scene]) {
    // The wide control doubles the footprint without doubling the noise.
    const details=scene==='ad' ? (i*37%101)/100 : i%2;
    const n=Math.floor((scene==='wide'?640:scene==='wideLight'?320:w)*details)*3;
    const image=noise(n*h,7777+i+101*y);
    for (let row=0;row<h;row++) {
      const at=(row+y)*stride+3*x;
      pixels.fill((17*i+29*Math.floor(row/18))%251,at,at+w*3);
      if (n) image.copy(pixels,at,row*n,(row+1)*n);
    }
  }
  return pixels;
}

function chunk(type,data) {
  const buf=Buffer.alloc(12+data.length);
  buf.writeUInt32BE(data.length);
  buf.write(type,4);
  data.copy(buf,8);
  buf.writeUInt32BE(crc32(buf.subarray(4,-4)),buf.length-4);
  return buf;
}
function encode(pixels,filter) {
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header.set([8,2],8);
  const raw=Buffer.alloc((stride+1)*height);
  for (let y=0;y<height;y++) {
    const start=y*stride,at=start+y;
    raw[at]=filter;
    pixels.copy(raw,at+1,start,start+stride);
    if (filter && y) {
      for (let x=0;x<stride;x++) raw[at+1+x]-=pixels[start-stride+x];
    }
  }
  const body=deflateSync(raw,{level:1});
  const parts=[Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header)];
  for (let j=0;j<body.length;j+=4096) parts.push(chunk('IDAT',body.subarray(j,j+4096)));
  return Buffer.concat([...parts,chunk('IEND',Buffer.alloc(0))]);
}

function start(dir) {
  const counters=new Int32Array(new SharedArrayBuffer(7*4));
  const worker=new Worker(resolve(dir,'lib/png-patch.js'),{workerData:counters});
  return {worker,counters};
}
async function send({worker,counters},seed,png) {
  const data=Buffer.allocUnsafeSlow(png.length);
  png.copy(data);
  counters[6]=0;
  const response=once(worker,'message');
  worker.postMessage({seed,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
  assert.equal(data.byteLength,0);
  const [reply]=await response;
  assert.equal(reply.length,png.length);
  const returned=Buffer.from(reply.buffer,0,reply.length);
  assert.ok(returned.equals(png));
  returned.fill(0);
  return {patch:reply.patch,reseed:reply.reseed,route:counters[6]};
}
function verify(patch,previous,pixels) {
  if (!patch) return [];
  const restored=Buffer.from(previous);
  const rects=[];
  for (const {col,row,cols,rows,data} of patch) {
    const crop=rgb(Buffer.from(data));
    assert.equal(crop.stride,cols*30);
    assert.equal(crop.height,rows*18);
    for (let j=0;j<crop.height;j++) {
      crop.bytes.copy(restored,(row*18+j)*stride+col*30,j*crop.stride,(j+1)*crop.stride);
    }
    rects.push({col,row,cols,rows,bytes:data.length});
  }
  assert.ok(restored.equals(pixels));
  return rects;
}
const hash=data=>createHash('sha256').update(data).digest('hex');
const workers=[start('kit/base'),start(resolve(lab,'reseed')),start(resolve(lab,'predict'))];
// Follow the displayed full base and the Worker's reseed flag separately
// for each method. Force every comparison, without transport backoff.
async function replay(worker,scene,filter) {
  const read=i=>readFileSync(resolve(lab,scene+'-'+filter+'-'+i+'.png'));
  let base=read(0),seed=base.toString('base64');
  const result={patches:0,requests:0,predictions:0,bytes:0};
  for (let i=1;i<24;i++) {
    const png=read(i);
    const {patch,reseed,route}=await send(worker,seed,png);
    const rects=verify(patch,rgb(base).bytes,rgb(png).bytes);
    if (patch) result.patches++;
    else base=png;
    if (reseed) result.requests++;
    if (route===7) result.predictions++;
    result.bytes+=patch?rects.reduce((s,r)=>s+r.bytes,0):png.length;
    seed=reseed?base.toString('base64'):undefined;
  }
  return result;
}
const sequences=[];
const hashes=[];
try {
  for (const scene of Object.keys(scenes)) {
    const unique=new Set();
    for (const filter of [0,2]) {
      let previous,prior;
      for (let i=0;i<24;i++) {
        const pixels=paint(scene,i);
        if (!filter) unique.add(hash(pixels));
        const file=resolve(lab,scene+'-'+filter+'-'+i+'.png');
        if (version==='24') writeFileSync(file,encode(pixels,filter));
        const png=readFileSync(file);
        assert.ok(png.length>=262144 && png.length<=2097152);
        assert.ok(rgb(png).bytes.equals(pixels));
        hashes.push(hash(png)+'  '+scene+'-'+filter+'-'+i+'.png');
        if (i) {
          const seed=prior.toString('base64');
          const delta=png.length-prior.length;
          const prefix=!png.subarray(0,4096).equals(prior.subarray(0,4096));
          const trigger=prefix && Math.abs(delta)>16384;
          const [base,control,trial]=await Promise.all(workers.map(w=>send(w,seed,png)));
          assert.deepEqual(control.patch??null,base.patch??null);
          assert.equal(trial.route===7,trigger);
          if (trigger) {
            assert.equal(trial.patch,null);
            assert.equal(trial.reseed,true);
          } else assert.deepEqual(trial,control);
          const rects=verify(base.patch,previous,pixels);
          const saved=rects.length ? png.length-rects.reduce((s,r)=>s+r.bytes,0) : 0;
          console.log(JSON.stringify({scene,filter,i,seedBytes:prior.length,bytes:png.length,delta,prefix,
            trial:Array.isArray(trial.patch)?'patch':String(trial.patch),
            base:Array.isArray(base.patch)?'patch':String(base.patch),rects,saved,control:control.route,
            route:trial.route,reseed:trial.reseed??false,tail:isBroad(seed,png),extra:trigger?saved:0}));
        }
        prior=png;
        previous=pixels;
      }
    }
    assert.equal(unique.size,24);
    for (const filter of [0,2]) {
      const [base,control,trial]=await Promise.all(workers.map(w=>replay(w,scene,filter)));
      assert.equal(control.bytes,base.bytes);
      assert.equal(control.patches,base.patches);
      sequences.push(JSON.stringify({scene,filter,base,control,trial,extra:trial.bytes-base.bytes}));
    }
  }
  writeFileSync(resolve(out,'sequences'+version+'.jsonl'),sequences.join('\n')+'\n');
  const manifest=resolve(out,'inputs.sha256');
  const text=hashes.join('\n')+'\n';
  if (version==='24') writeFileSync(manifest,text);
  else assert.equal(text,readFileSync(manifest,'utf8'));
} finally {
  await Promise.all(workers.map(async ({worker})=>{
    const done=once(worker,'exit');
    worker.postMessage({close:true});
    assert.deepEqual(await done,[0]);
  }));
}
