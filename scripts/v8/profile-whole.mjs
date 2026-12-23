// CPU samples and transfer-free timing are deliberately separate passes.
import { Session } from 'node:inspector/promises';
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { decode } from './whole.mjs';
import { rgb } from './rgb.mjs';

const out = process.argv[3];
if (out) mkdirSync(out,{recursive:true});
for (const scene of ['film','ad','animation']) {
  const frames = Array.from({length:8},(_,i)=>readFileSync(resolve(process.argv[2],scene,i+'.png'),'base64'));
  for (const frame of frames) {
    const expected = rgb(Buffer.from(frame,'base64')).bytes;
    for (const mode of ['bytes','words']) assert.ok(decode(frame,mode).equals(expected));
  }
  const samples = [[],[]];
  const modes = ['bytes','words'];
  for (let j=-2; j<8; j++) {
    for (let k=0; k<2; k++) {
      const idx = (j+k)&1;
      const start = performance.now();
      for (const data of frames) decode(data,modes[idx]).buffer.transfer(0);
      if (j>=0) samples[idx].push(+((performance.now()-start)/frames.length).toFixed(4));
    }
  }
  console.log(JSON.stringify({scene,samples}));
  if (!out) continue;
  for (const mode of modes) {
    const session = new Session();
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval',{interval:200});
    await session.post('Profiler.start');
    for (let j=0;j<8;j++) for (const data of frames) decode(data,mode).buffer.transfer(0);
    const {profile} = await session.post('Profiler.stop');
    session.disconnect();
    for (const {callFrame} of profile.nodes) {
      if (callFrame.url.startsWith('file:')) callFrame.url = 'file:///lab/'+callFrame.url.split('/').at(-1);
    }
    writeFileSync(resolve(out,scene+'-'+mode+'.cpuprofile'),JSON.stringify(profile));
  }
}
