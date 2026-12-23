// Profile forced comparisons separately from the paced sender replay.
import { Session } from 'node:inspector/promises';
import { Worker, isMainThread, parentPort, MessageChannel, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

if (!isMainThread) {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 250 });
  await import(process.env.PROFILE_WORKER || '../../lib/png-patch.js');
  workerData.on('message', async msg => {
    if (msg.start) {
      await session.post('Profiler.start');
      parentPort.postMessage('started');
    } else if (msg.stop) {
      const { profile } = await session.post('Profiler.stop');
      parentPort.postMessage(profile);
    }
  });
  parentPort.postMessage('ready');
} else {
  const [dir, out] = process.argv.slice(2);
  const batch=Number(process.env.PROFILE_BATCH || 24);
  assert.ok(Number.isInteger(batch) && batch>=2 && batch<=24);
  const rounds=Math.ceil(69/(batch-1));
  mkdirSync(out, { recursive: true });
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL(import.meta.url), { execArgv: [], workerData:port2, transferList:[port2] });
  async function send(msg) {
    (msg.start || msg.stop ? port1 : worker).postMessage(msg);
    return (await once(worker, 'message'))[0];
  }
  try {
    assert.equal((await once(worker, 'message'))[0], 'ready');
    for (const scene of readdirSync(dir).filter(n => n !== 'profile').sort()) {
      if (process.env.SCENES && !process.env.SCENES.split(',').includes(scene)) continue;
      const frames = Array.from({length: batch}, (_, i) => readFileSync(resolve(dir, scene, i+'.png')));
      const seed = frames[0].toString('base64');
      let count = 0;
      for (let run = -1; run < rounds; run++) {
        if (!run) await send({ start: true });
        worker.postMessage({seed});
        for (const data of frames.slice(1)) {
          const reply = await send({ data, wireSize: Math.ceil(data.length/3)*4, local:true, cols:128, rows:40 });
          // The prefix experiment deliberately returns null for a proven
          // full update. Check those decisions against the original Worker.
          if (!process.env.PROFILE_FRONT) assert.notEqual(reply.patch, null);
          if (run >= 0 && reply.patch) count++;
        }
      }
      const profile = await send({ stop: true });
      if (process.env.PROFILE_WORKER) {
        for (const {callFrame} of profile.nodes) {
          if (callFrame.url.startsWith('file:')) callFrame.url = 'file:///lab/' + callFrame.url.split('/').at(-1);
        }
      }
      writeFileSync(resolve(out, scene+'.cpuprofile'), JSON.stringify(profile));
      const parent = new Map(), names = new Map();
      for (const node of profile.nodes) {
        names.set(node.id, node.callFrame.functionName);
        for (const child of node.children || []) parent.set(child, node.id);
      }
      const groups = {};
      let checksumSelf = 0;
      for (let id of profile.samples) {
        const stack = [];
        while (id) { stack.push(names.get(id)); id = parent.get(id); }
        if (['adler','grouped','prefixSum','nearby'].includes(stack[0])) checksumSelf++;
        // The prefix probe also calls zlib outside decode. Charging that
        // work to deflate would make rejected frames look like new crops.
        const type = stack.includes('processChunkSync') && (stack.includes('front') || stack.includes('section')) ? 'prefixInflate'
          : stack.includes('processChunkSync') ? (stack.includes('decode') ? 'inflate' : 'deflate')
          : stack.includes('indexBlocks') || stack.includes('fastIndex') ? 'index' : stack.includes('partial') ? 'restart'
          : stack.includes('compare') ? 'compare' : stack[0] === '(idle)' ? 'idle' : 'other';
        groups[type] = (groups[type] || 0) + 1;
      }
      console.log(JSON.stringify({scene, count, samples:profile.samples.length, ...groups,
        ...(process.env.SUM_SAMPLES && {checksumSelf}), ...(process.env.PROFILE_BATCH && {batch,rounds})}));
    }
  } finally { port1.close(); await worker.terminate(); }
}
