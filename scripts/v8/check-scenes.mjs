// Verify every reconstructed RGB frame independently of timing and backoff.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { rgb } from './rgb.mjs';

const dir = process.argv[2];
const worker = new Worker(resolve(process.argv[3] || '.', 'lib/png-patch.js'));
let checked = 0, patched = 0;
try {
  for (const scene of readdirSync(dir).sort()) {
    if (scene === 'profile') continue;
    const load = i => readFileSync(resolve(dir, scene, i + '.png'));
    let base = rgb(load(0));
    worker.postMessage({ seed: load(0).toString('base64') });
    for (let i = 1; i < 24; i++) {
      const png = load(i);
      const expected = rgb(png);
      worker.postMessage({ data: png, wireSize: 4 * Math.ceil(png.length/3), cols: 128, rows: 40, local: true });
      const [reply] = await once(worker, 'message');
      assert.notEqual(reply.patch, null);
      if (reply.patch) {
        const frame = Buffer.from(base.bytes);
        for (const patch of reply.patch) {
          const crop = rgb(Buffer.from(patch.data));
          assert.equal(crop.stride, patch.cols * 30);
          assert.equal(crop.height, patch.rows * 18);
          for (let y = 0; y < crop.height; y++) {
            const dest = (patch.row * 18 + y) * base.stride + patch.col * 30;
            crop.bytes.copy(frame, dest, y * crop.stride, (y + 1) * crop.stride);
          }
        }
        assert.ok(frame.equals(expected.bytes), scene + ' frame ' + i);
        patched++;
      } else {
        assert.ok(Buffer.from(reply.buffer, 0, reply.length).equals(png));
        base = expected;
      }
      checked++;
    }
  }
  console.log({ checked, patched });
} finally {
  await worker.terminate();
}
