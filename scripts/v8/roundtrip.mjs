// Measure complete worker calls with fixed inputs and forced comparisons.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { rgb } from './rgb.mjs';
import { Worker } from 'node:worker_threads';

const [dir, ...roots] = process.argv.slice(2);
const workers = roots.map(root => new Worker(resolve(root, 'lib/png-patch.js')));
try {
  const scenes = ['embedded','platform','animation','gallery','sprite','ad','hud','feed'];
  if (process.env.INFLATE_BOUND || process.env.BATCH_FRAMES) scenes.push('ads','article','film','scroll','pan','pause');
  const count = Number(process.env.BATCH_FRAMES || 8);
  for (const scene of process.env.SCENES?.split(',') || scenes) {
    const frames = Array.from({ length: count }, (_, i) => readFileSync(resolve(dir, scene, i+'.png')));
    if (process.env.INFLATE_BOUND) {
      for (const worker of [workers[1], workers[2], workers[4]]) {
        worker.postMessage({ preload: frames });
        const [size] = await once(worker, 'message');
        assert.equal(size, 8 * 720 * (1280 * 3 + 1));
      }
    }
    const samples = workers.map(() => []);
    for (let j = -2; j < 8; j++) {
      let expected;
      for (let k = 0; k < workers.length; k++) {
        const index = (j + 2 + k) % workers.length;
        const worker = workers[index];
        const patches = [];
        const start = performance.now();
        worker.postMessage({ seed: frames[0].toString('base64') });
        for (const frame of frames.slice(1)) {
          const data = Buffer.allocUnsafeSlow(frame.length);
          frame.copy(data);
          worker.postMessage({ data, wireSize: 4 * Math.ceil(data.length / 3), cols: 128,
            rows: 40, local: true }, [data.buffer]);
          const [reply] = await once(worker, 'message');
          assert.notEqual(reply.patch, null);
          patches.push(reply.patch);
        }
        const ms = (performance.now() - start) / (count - 1);
        if (j >= 0) samples[index].push(+ms.toFixed(4));
        if (process.env.INFLATE_BOUND && j === -2 && index === 0) {
          for (const other of workers.slice(3)) {
            other.postMessage({ rectangles: patches });
            const [size] = await once(other, 'message');
            assert.equal(size, 7);
          }
        }
        if (process.env.CHECK_RGB) {
          for (const group of patches) {
            for (const patch of group || []) patch.data = rgb(Buffer.from(patch.data)).bytes;
          }
        }
        if (expected) assert.ok(isDeepStrictEqual(expected, patches), scene);
        expected = patches;
      }
    }
    console.log(JSON.stringify({scene, samples}));
  }
} finally {
  await Promise.all(workers.map(worker => worker.terminate()));
}
