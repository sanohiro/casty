// Measure extra reachable memory from keys alone. No worker or crop payloads.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import assert from 'node:assert/strict';

const kitty = await import(resolve('lib/kitty.js'));
kitty.finishTransportProbe();
kitty.setDisplaySize(128, 40);
function populate(scene, period) {
  for (let i = 0; i < 24; i++) {
    const data = readFileSync(resolve(process.argv[2], scene, i % period + '.png'), 'base64');
    kitty.rememberRecent(data, i ? [] : null);
  }
}
async function measure() {
  for (let i = 0; i < 3; i++) {
    await setImmediate();
    global.gc();
  }
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}
const result = {};
for (const [scene, period] of [['ad', 4], ['ad', 12], ['ad', 24], ['hud', 4]]) {
  globalThis.peak = 0;
  populate(scene, period);
  assert.ok(kitty.retained > 0);
  const logical = kitty.retained;
  const before = await measure();
  kitty.clearRecent();
  result[scene + period] = { logical, released: before - await measure() };
}
console.log(JSON.stringify(result));
kitty.cleanup();
