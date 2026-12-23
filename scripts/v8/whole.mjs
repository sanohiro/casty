// Compare sending a full PNG to decoding it in a Node Worker for local RGB transfer.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadMacShm } from '../../lib/mac-shm.js';
import { once } from 'node:events';
import { mkdtempSync,readFileSync,writeFileSync,renameSync,rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { unpackIDAT } from './restart.mjs';
import { expand } from './expand.mjs';
import { startReceiver } from './receiver.mjs';

const scale = process.env.RETINA ? 2 : 1;
const w = 1280*scale, h = 720*scale, stride = w*3, size = (stride+1)*h;
export function decode(data, mode) {
  const png = Buffer.from(data,'base64');
  assert.equal(png.readUInt32BE(16),w);
  assert.equal(png.readUInt32BE(20),h);
  assert.equal(png.readUInt32BE(24),0x08020000);
  const rows = inflateSync(unpackIDAT(png),{chunkSize:size+1,maxOutputLength:size});
  assert.equal(rows.length,size);
  const rgb = expand(rows,w,h,mode);
  rows.buffer.transfer?.(0);
  return rgb;
}
if (!isMainThread) {
  parentPort.on('message', ({data,mode}) => {
    let rgb = decode(data,mode);
    if (mode.startsWith('zip')) {
      const strategy = mode==='zipRLE' ? constants.Z_RLE : constants.Z_DEFAULT_STRATEGY;
      const body = deflateSync(rgb,{level:1,strategy});
      rgb.buffer.transfer(0);
      rgb = body;
    }
    parentPort.postMessage(rgb,[rgb.buffer]);
  });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const shm = process.env.WHOLE_SHM ? loadMacShm() : null;
  const result = process.stdout.write.bind(process.stdout);
  const dir = mkdtempSync(resolve(tmpdir(),'casty-whole-'));
  const worker = new Worker(new URL(import.meta.url));
  process.env.KITTY_PARSER = '1';
  const receiver = await startReceiver(process.env.KITTY_BIN);
  let last = 0;
  const inline = !!process.env.WIRE_RGB;
  assert.ok(!inline || !shm);
  const choose = process.env.ZIP_PROBE ? (await import('./prefix-study.mjs')).choose : null;
  const modes = process.env.FEEDBACK ? ['png','gate160','conservative','feedback'] : choose ? ['png','gate160','smart','zip'] : inline ? ['png','zip'] : process.env.DENSITY ? ['png','zip','gate64','gate160'] : process.env.ZIP_RGB ? ['png','words','zip','zipRLE'] : ['png','bytes','words'];
  try {
    for (const scene of process.env.SCENES.split(',')) {
      const frames = Array.from({length:8}, (_,i) => readFileSync(resolve(process.argv[2],scene,i+'.png'),'base64'));
      const timings = {};
      for (let j=0; j<2+2*modes.length; j++) {
        for (let i=0; i<modes.length; i++) {
          const policy = modes[(j+i)%modes.length];
          const t = timings[policy] ??= {elapsed:[],cpu:[],receiver:[],bytes:0};
          let decodeMs = 0, bytes = 0;
          let skipped = 0, anchor = 0, attempts = 0, accepted = 0;
          const cpu = process.cpuUsage();
          const start = performance.now();
          for (const data of frames) {
            let mode = policy==='gate64' || policy==='gate160'
              ? (data.length*0.75 < (policy==='gate64' ? 64 : 160)*1024 ? 'zip' : 'png')
              : policy==='smart' ? choose(data) : policy;
            const learn = policy==='feedback' || policy==='conservative';
            if (learn) {
              if (Math.abs(data.length-anchor)>anchor/10) skipped=0;
              if (data.length*.75>=320*1024 || skipped) {
                if (skipped) skipped--;
                mode='png';
              } else mode='zip';
            }
            const id = last===1 ? 2 : 1;
            const path = shm ? '/casty-'+randomBytes(12).toString('hex') : resolve(dir,id+'.img');
            let body;
            if (mode==='png') body = inline ? data : Buffer.from(data,'base64');
            else {
              worker.postMessage({data,mode});
              [body] = await once(worker,'message');
              if (learn) {
                attempts++;
                if (body.length>data.length*.75) {
                  anchor=data.length;
                  skipped=policy==='feedback' ? 3 : 7;
                  mode='png';
                  body=Buffer.from(data,'base64');
                } else accepted++;
              }
            }
            const fmt = mode==='png' ? '100' : '24,s='+w+',v='+h+(mode.startsWith('zip')?',o=z':'');
            const erase = last ? '\x1b_Ga=d,d=i,i='+last+',q=2;\x1b\\' : '';
            if (inline) {
              const encoded = typeof body==='string' ? body : Buffer.from(body).toString('base64');
              let command = '\x1b[2;1H';
              for (let pos=0;pos<encoded.length;pos+=4096) {
                const more = pos+4096 < encoded.length ? 1 : 0;
                const head = pos ? '' : 'a=T,f='+fmt+',t=d,q=2,C=1,i='+id+',c=128,r=40,';
                command += '\x1b_G'+head+'m='+more+';'+encoded.slice(pos,pos+4096)+'\x1b\\';
              }
              bytes += command.length+erase.length;
              process.stdout.write(command+erase);
            } else {
              if (shm) shm.write(path,body);
              else {
                writeFileSync(path+'.tmp',body);
                renameSync(path+'.tmp',path);
              }
              bytes += body.length;
              process.stdout.write('\x1b[2;1H\x1b_Ga=T,f='+fmt+',t='+(shm ? 's' : 'f')+',q=2,C=1,i='+id+
                ',c=128,r=40;'+Buffer.from(path).toString('base64')+'\x1b\\'+erase);
            }
            try { decodeMs += await new Promise(done => receiver.send(1,done,data)); }
            finally { shm?.unlink(path); }
            last = id;
          }
          const ms = performance.now()-start, usage = process.cpuUsage(cpu);
          if (j>=2) {
            t.elapsed.push(+(ms/8).toFixed(3));
            t.cpu.push(+((usage.user+usage.system)/8000).toFixed(3));
            t.receiver.push(+(decodeMs/8).toFixed(3));
            t.bytes = bytes/8;
            if (process.env.FEEDBACK) Object.assign(t,{attempts,accepted});
          }
        }
        if (process.env.KITTY_PIXELS) break;
      }
      result(JSON.stringify({scene,timings,verified:process.env.KITTY_PIXELS ? modes.length*8 : 0})+'\n');
    }
  } finally {
    receiver.stop();
    await worker.terminate();
    rmSync(dir,{recursive:true,force:true});
  }
}
