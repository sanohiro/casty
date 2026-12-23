// Only the Python PTY harness should run this file. No terminal emulator or browser.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { PerformanceObserver, constants } from 'node:perf_hooks';

assert.ok(process.env.CASTY_LAB_PTY === '1' && process.stdout.isTTY, 'Use tty-test.py');
const kitty = await import(pathToFileURL(resolve(process.argv[2], 'lib/kitty.js')));
kitty.finishTransportProbe();
assert.equal(kitty.transport, 'inline');
kitty.setDisplaySize(160, 45);
const bytes = Number(process.argv[3]), count = Number(process.argv[4]);
const frames = Array.from({length:8}, (_,i) =>
  Buffer.alloc(Math.floor(bytes*3/4)+798*i, 65+i).toString('base64'));
let yielded=0;
async function send(i) {
  kitty.sendFrame(frames[i % frames.length]);
  if (process.stdout.writableCorked) yielded++;
  while (process.stdout.writableCorked || process.stdout.writableLength) await turn();
  kitty.frameAcknowledged(); // Local synthetic acknowledgement after finishing the write.
}
const major = [], minor = [];
function record(entries) {
  for (const e of entries) {
    if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) major.push(e.duration);
    if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MINOR) minor.push(e.duration);
  }
}
for (let i=0;i<16;i++) await send(i);
await turn();
const obs = new PerformanceObserver(list=>record(list.getEntries()));
obs.observe({entryTypes:['gc']});
yielded=0;
const samples = [];
const startCpu=process.cpuUsage(), start=performance.now();
for(let i=0;i<count;i++) {
  const t=performance.now();
  await send(i);
  samples.push(performance.now()-t);
}
const wall=(performance.now()-start)/count;
const cpu=process.cpuUsage(startCpu);
await turn(); await turn();
record(obs.takeRecords());
obs.disconnect();
kitty.cleanup();
samples.sort((a,b)=>a-b);
const quantile=p=>samples[Math.ceil(p*count)-1];
const out={wall,p50:quantile(.5),p95:quantile(.95),cpu:(cpu.user+cpu.system)/(1000*count),
  major:major.length,minor:minor.length,yielded};
console.error(JSON.stringify(out));
