// Isolate the equal-word branch with identical 512-byte blocks per candidate.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const functions = await Promise.all(process.argv.slice(2).map(async path => {
  const text = readFileSync(resolve(path, 'lib/png-patch.js'), 'utf8');
  const source = text.slice(text.indexOf('function addBlock('), text.indexOf('function compare(base'));
  const { addBlock } = await import('data:text/javascript;base64,' + Buffer.from('export ' + source).toString('base64'));
  return addBlock;
}));
let state = 13;
function random() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state >>> 24;
}
const length = Number(process.env.BLOCK_LENGTH || 512);
assert.ok(Number.isInteger(length) && length>0 && length<=512);
const size = 512 * 1024;
const base = Buffer.alloc(size);
for (let i = 0; i < size; i++) base[i] = random();
const old = new DataView(base.buffer);
for (const threshold of [0, 16, 64, 128, 192, 240, 256]) {
  const data = Buffer.from(base);
  const expected = Buffer.alloc(512);
  for (let i = 0; i < size; i += 4) {
    if (random() >= threshold) continue;
    for (let j = i; j < i + 4; j++) {
      data[j] ^= 255;
      if (j % 512 < length) expected[j % 512] += data[j] - base[j];
    }
  }
  const next = new DataView(data.buffer);
  const samples = functions.map(() => []);
  for (let r = 0; r < 20; r++) {
    for (let k = 0; k < functions.length; k++) {
      const i = (k + r) % functions.length, fn = functions[i];
      const bytes = Buffer.alloc(512);
      const sum = new DataView(bytes.buffer);
      const start = performance.now();
      for (let at = 0; at < size; at += 512) fn(old, next, sum, at, 0, length);
      const elapsed = performance.now() - start;
      assert.ok(bytes.equals(expected));
      if (r >= 8) samples[i].push(+elapsed.toFixed(5));
    }
  }
  console.log(JSON.stringify({ scene: String(threshold / 256), samples }));
}
