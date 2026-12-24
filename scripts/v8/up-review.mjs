// Independent RGB oracle and Worker checks. Run outside timed processes.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {crc32,deflateSync,inflateSync,constants} from 'node:zlib';
import {upBound} from './up-rows.mjs';
import {upBound as columns} from './up-columns.mjs';
import {rgb} from './rgb.mjs';

const lab=resolve(process.argv[2]);
const methods=['evalDensity','columns','rows','upHint'];
const modules=await Promise.all(methods.map(m=>import(resolve(lab,m,'lib/continue.mjs'))));
const {lowerBound}=await import(resolve(lab,'upHint/lib/continue-step.mjs'));
const log=r=>console.log(JSON.stringify(r));
function filtered(pixels,w,filter) {
  const row=w*3,raw=Buffer.alloc(pixels.length+pixels.length/row);
  for (let p=0,y=0;p<pixels.length;p+=row,y++) {
    raw[p+y]=filter(y);
    pixels.copy(raw,p+y+1,p,p+row);
    if (y && raw[p+y]===2)
      for (let i=0;i<row;i++) raw[p+y+1+i]-=pixels[p-row+i];
  }
  return raw;
}
const up=()=>2,none=()=>0,mixed=y=>y%3?2:0;

// Compare against original pixels on complete cell-start rows, including
// the row that resets the running Up differences to a None scanline.
for (const [w,h] of [[256,80],[384,120],[1280,720],[16384,80],[256,16360]]) {
  const stride=w*3+1,step=h/40;
  const a=Buffer.alloc(3*w*h,255),b=Buffer.from(a);
  for (let y=0;y<h;y++) {
    for (let x=0;x<128;x++) {
      if ((y*31+x*23)%11<5) b[y*3*w+3*x*w/128]=(x+y)%255;
    }
  }
  let cases=0;
  for (const [fa,fb] of [[up,up],[none,none],[mixed,mixed],[up,y=>y===step*4?0:2]]) {
    const left=filtered(a,w,fa),right=filtered(b,w,fb);
    const cuts=[0,1,stride-1,stride,(h/4+1)*stride-1,(h/4+1)*stride,h*stride-1,h*stride];
    for (const cut of cuts) {
      let expected=0;
      for (let y=0;y<Math.floor(cut/stride);y++) {
        if (fa(y)!==fb(y)) break;
        if (y%step===0) {
          for (let i=0;i<128;i++) {
            const at=3*(y*w+i*w/128);
            if (a[at]!==b[at]) expected++;
          }
          if (expected>1280) break;
        }
      }
      for (const [l,r] of [[left.subarray(0,cut),right],[left,right.subarray(0,cut)]]) {
        assert.equal(upBound(l,r,w,h),expected);
        assert.equal(columns(l,r,w,h)>1280,expected>1280);
        cases++;
      }
    }
  }
  log({w,h,cases});
}

// Stored blocks align the checkpoint positions with the raw scanlines.
function chunk(tag,data) {
  const b=Buffer.alloc(data.length+12);
  b.writeUInt32BE(data.length);
  b.write(tag,4);
  data.copy(b,8);
  b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);
  return b;
}
function encode(pixels,filter,w,h) {
  const header=Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h,4);
  header.set([8,2],8);
  const z=deflateSync(filtered(pixels,w,filter),{level:0});
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',z),chunk('IEND',Buffer.alloc(0))]);
  assert.ok(png.length>=262144 && png.length<=2097152);
  assert.ok(rgb(png).bytes.equals(pixels));
  return {png,z};
}
const workers=['kit/base',...methods.map(m=>resolve(lab,m))].map(dir=>
  new Worker(resolve(dir,'lib/png-patch.js')));
async function compare(seed,image) {
  const [ref,...others]=await Promise.all(workers.map(async worker=>{
    const data=Buffer.allocUnsafeSlow(image.length);
    image.copy(data);
    const message=once(worker,'message');
    worker.postMessage({seed:seed.toString('base64'),data,cols:128,rows:40,local:true,
      wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
    const [{patch,buffer,length}]=await message;
    assert.ok(Buffer.from(buffer,0,length).equals(image));
    return patch??null;
  }));
  for (const patch of others) assert.deepEqual(patch,ref);
  return !!ref;
}
try {
  const w=512,h=800,stride=3*w+1;
  const a=Buffer.alloc(w*h*3,255);
  for (const name of ['limit','plusOne','green','mixed','different','schedule']) {
    const b=Buffer.from(a);
    const bands=name==='schedule'?8:name==='limit'||name==='plusOne'?10:12;
    for (let i=name==='green'?1:0;i<bands*20*3*w;i+=3) b[i]=0;
    if (name==='plusOne') b[200*3*w]=0;
    if (name==='schedule') {
      // 384 residual cells by 30%, then another 1024 after 50%.
      for (const band of [0,1,2,20,21,22,23,24,25,26,27])
        for (let x=0;x<w;x++) b[3*((band*20+1)*w+x)+1]=0;
    }
    const left=encode(a,name==='mixed'?mixed:up,w,h);
    const right=encode(b,name==='mixed'?mixed:name==='different'?none:up,w,h);
    const checkpoints=[.3,.45,.75].map(cut=>{
      const [l,r]=[left,right].map(({z})=>inflateSync(z.subarray(0,Math.floor(z.length*cut)),
        {finishFlush:constants.Z_SYNC_FLUSH}));
      return [Math.floor(Math.min(l.length,r.length)/stride),lowerBound(l,r,w,h),upBound(l,r,w,h)];
    });
    const stops=[];
    for (const m of modules) {
      const result=await m.pair(left.png.toString('base64'),right.png,'density');
      assert.ok(result);
      stops.push(!!result.skip);
    }
    const patch=await compare(left.png,right.png);
    if (patch) assert.ok(!stops.some(Boolean));
    log({name,checkpoints,stops,patch});
  }
  const rejected=[[511,800],[512,799],[128,800],[512,40],[16512,80],[256,16400],[4096,2800]];
  const header=encode(a,up,w,h).png;
  for (const [width,height] of rejected) {
    // Probe only the geometry gate, not PNG validity or CRC handling.
    header.writeUInt32BE(width,16);
    header.writeUInt32BE(height,20);
    for (const m of modules) assert.equal(await m.pair(header,header,'density'),undefined);
  }
  log({rejected});
  for (const name of ['ad','window','quarter','edges','footer','wide','wideLight']) {
    for (const filter of [0,2]) {
      const scene=name+filter;
      const read=i=>readFileSync(resolve(lab,'test',scene,i+'.png'));
      let patches=0;
      for (let i=1;i<24;i++) if (await compare(read(i-1),read(i))) patches++;
      log({scene,pairs:23,patches});
    }
  }
} finally {
  await Promise.all(workers.map(async worker=>{
    const done=once(worker,'exit');
    worker.postMessage({close:true});
    assert.deepEqual(await done,[0]);
  }));
}
