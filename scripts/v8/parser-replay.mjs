// Replay identical shm writes without the PNG worker. One fresh parser per invocation.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { loadMacShm } from '../../lib/mac-shm.js';
import { startReceiver } from './receiver.mjs';

const [dir, mode, run] = process.argv.slice(2);
const scenes = ['cadenceFull','cadenceStill','cycleFour','cycleThree','cycleTwo','switch'];
const wire = readFileSync(dir+'/base');
// Capture normalized only the random shm names. If anything else differs,
// timing alone cannot explain a change in parser cost.
assert.ok(wire.equals(readFileSync(dir+'/adaptiveCrops')));
const packets = wire.toString().trim().split('\n').map(line => {
  const [command, data] = JSON.parse(line);
  return [command, data.map(s => Buffer.from(s,'base64'))];
});
assert.equal(packets.length, 144);
const fixed = mode.startsWith('fixed');
const late = mode.startsWith('fixedLate');
const work = Number(mode.match(/(3|5)$/)?.[1] ?? 0);
const trace = {};
if (!fixed) {
  const path = new URL('../../docs/v8/data/adaptive-trial/trial24/paced.jsonl',import.meta.url);
  const rows = readFileSync(path,'utf8').trim().split('\n').map(JSON.parse);
  Object.assign(trace, rows.find(r => r.variant === mode && r.run === 1));
}
process.env.KITTY_PARSER = process.env.PARSER_SPANS = '1';
const shm = loadMacShm();
const print = process.stdout.write.bind(process.stdout);
const receiver = await startReceiver(process.env.KITTY_BIN);
try {
  for (const scene of scenes) {
    const samples = [];
    const start = performance.now();
    for (let i=0; i<24; i++) {
      const due = fixed ? i*1000/30 : trace[scene].events[i].sent/1000;
      assert.ok(Number.isFinite(due));
      const [command, images] = packets.shift();
      const names = [];
      try {
        // Move the same shm writes to the end of the interval. Spend any
        // synthetic CPU time before the target so the cadence stays comparable.
        if (late) {
          const delay = start+due-performance.now()-work;
          if (delay > 0) await wait(delay);
          const end = performance.now()+work;
          while (performance.now() < end) { /* synthetic sender load */ }
        }
        const payload = command.replace(/@(\d+)@/g, (_, n) => {
          const name = '/casty-'+randomBytes(12).toString('hex');
          shm.write(name, images[n]);
          names.push(name);
          return Buffer.from(name).toString('base64');
        });
        const delay = start+due-performance.now();
        if (!late && delay > 0) await wait(delay);
        const sent = performance.now()-start;
        process.stdout.write(payload);
        await new Promise(done => receiver.send(images.length, (cpu,wall) => {
          samples.push([due,sent,cpu,wall].map(x => Math.round(x*1000)));
          done();
        }));
      } finally {
        for (const name of names) shm.unlink(name);
      }
    }
    print(JSON.stringify({mode,run:Number(run),scene,samples})+'\n');
  }
} finally {
  receiver.stop();
}
