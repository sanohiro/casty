// Reconstruct terminal output from file transfers, including reused placements.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rgb } from './rgb.mjs';

const dir = process.argv[2];
const kitty = await import(resolve('lib/kitty.js'));
const write = process.stdout.write.bind(process.stdout);
const visible = new Map();
let expected, done, verified = 0, removed = 0;
globalThis.counts = new Int32Array(new SharedArrayBuffer(24));
globalThis.reused = globalThis.peak = 0;
process.stdout.write = chunk => {
  const pattern = /(?:\x1b\[(\d+);(\d+)H)?\x1b_G([^;]+);([^\x1b]*)\x1b\\/g;
  for (const [,row,col,header,payload] of String(chunk).matchAll(pattern)) {
    const args = Object.fromEntries(header.split(',').map(pair => pair.split('=')));
    if (args.a === 'd') {
      visible.delete(args.i);
      removed++;
    } else {
      assert.equal(args.a, 'T');
      assert.equal(args.t, 'f');
      const file = Buffer.from(payload, 'base64').toString();
      const image = rgb(readFileSync(file));
      assert.equal(image.stride, Number(args.c)*30);
      assert.equal(image.height, Number(args.r)*18);
      visible.set(args.i, { ...image, x:(Number(col)-1)*30, y:(Number(row)-2)*18, overlay:!!args.z });
    }
  }
  return true;
};
globalThis.sent = (details, data) => {
  assert.equal(data === expected, true);
  const images = [...visible.values()];
  const full = images.filter(image => !image.overlay);
  assert.equal(full.length, 1);
  const pixels = Buffer.from(full[0].bytes);
  for (const image of images.filter(image => image.overlay)) {
    for (let i=0; i<image.height; i++) {
      image.bytes.copy(pixels, (image.y+i)*full[0].stride+image.x, i*image.stride, (i+1)*image.stride);
    }
  }
  assert.ok(pixels.equals(rgb(Buffer.from(data,'base64')).bytes), 'output ' + verified);
  verified++;
  setTimeout(() => { kitty.frameAcknowledged(); done(); }, 5);
};
async function send(name, index, moved = false) {
  expected = readFileSync(resolve(dir, name, index+'.png'), 'base64');
  await new Promise(resolve => {
    done = resolve;
    kitty.sendFrame(expected, moved);
  });
}
try {
  kitty.finishTransportProbe();
  assert.equal(kitty.transport, 'file');
  kitty.setDisplaySize(128,40);
  const timeout = setTimeout(() => { throw Error('No output after ' + verified); }, 45000);
  for (const [scene, period] of [['ad',4],['ads',3],['hud',3],['ad',12],['ad',24]]) {
    kitty.resetFrameCache();
    for (let i=0; i<25; i++) await send(scene, i%period);
    const before = globalThis.reused;
    await send(scene, 1, true);
    await send(scene, 0);
    assert.equal(globalThis.reused, before);
    kitty.clearForResize();
    await send(scene, 1);
    assert.equal(globalThis.reused, before);
  }
  assert.ok(globalThis.reused > 0);
  assert.ok(globalThis.peak <= 4*1024*1024);
  clearTimeout(timeout);
  write(JSON.stringify({verified, removed, reused:globalThis.reused, peak:globalThis.peak}));
} finally {
  kitty.cleanup();
}
