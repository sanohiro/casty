// Measure actual key markers in Chrome's PNG stream, before terminal output.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { inflateSync } from 'node:zlib';
import { setupPage, startScreencast, stopScreencast } from '../../lib/browser.js';
import { launchChrome } from '../../lib/chrome.js';
import { dispatchKey } from '../../lib/input.js';
import { stats } from './metrics.mjs';

const args = process.argv.slice(2);
const profile = await mkdtemp(join(tmpdir(), 'casty-marker-'));
let browser, client, capture;
try {
  browser = await launchChrome({ args, userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  const viewport = { width: 1440, height: 864, zoom: 1 };
  ({ client } = await setupPage(browser, viewport));
  const loaded = once(client, 'Page.loadEventFired');
  const html = `<!doctype html><style>body{margin:0}div{height:120px}</style>
    <div></div><canvas width="2000" height="740"></canvas><script>
    let n=0, seed=123, x=0;
    const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d');
    for(let i=0;i<2000;i+=8) for(let j=0;j<740;j+=8){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      ctx.fillStyle='#'+(seed>>>8).toString(16).padStart(6,'0');
      ctx.fillRect(i,j,8,8);
    }
    onkeydown=()=>document.querySelector('div').style.background='rgb('+(++n)+',0,0)';
    function pan(){canvas.style.transform='translateX(-'+(++x%100)*5+'px)'; requestAnimationFrame(pan)}
    </script>`;
  await client.send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(html) });
  await loaded;
  const frames = [];
  capture = await startScreencast(client, { ...viewport, motion: true, onFrame(data) {
    frames.push([performance.now(), data]);
  } });
  let marker = 0;
  for (const pan of [false, true]) {
    if (pan) await client.send('Runtime.evaluate', { expression: 'pan()' });
    await wait(350);
    frames.length = 0;
    const sent = [], replies = [], cpu = process.cpuUsage();
    for (let i = 0; i < 26; i++) {
      capture.noteMotion();
      const start = performance.now();
      sent.push([++marker, start]);
      await dispatchKey(client, { key: 'm', code: 'KeyM', keyCode: 77, text: 'm' });
      replies.push(performance.now() - start);
      await wait(Math.max(0, 99 + i * 13 % 17 - replies.at(-1)));
    }
    await wait(150);
    const elapsed = performance.now() - sent[0][1];
    const usage = process.cpuUsage(cpu);
    const batch = frames.splice(0);
    const first = new Map();
    let bytes = 0;
    for (const [time, data] of batch) {
      const png = Buffer.from(data, 'base64');
      bytes += png.length;
      assert.equal(png[24], 8);
      assert.equal(png[25], 2);
      const parts = [];
      for (let p = 8; p < png.length; p += png.readUInt32BE(p) + 12) {
        if (png.toString('ascii', p + 4, p + 8) === 'IDAT') parts.push(png.subarray(p + 8, p + 8 + png.readUInt32BE(p)));
      }
      // The first pixel has no left or upper neighbour under any PNG filter.
      const pixels = inflateSync(Buffer.concat(parts));
      assert.equal(pixels.length, viewport.height * (1 + viewport.width * 3));
      const id = pixels[1];
      if (!first.has(id)) first.set(id, time);
    }
    const latency = stats(sent.slice(2).map(([id, start]) => first.get(id) - start));
    console.log(JSON.stringify({ args, pan, latency, reply: stats(replies.slice(2)), bytes,
      fps: batch.length * 1000 / elapsed, nodeCpuMs: (usage.system + usage.user) / 1000 }));
    assert.ok(first.has(marker));
  }
} finally {
  if (capture) await stopScreencast(client, capture.cleanup).catch(() => {});
  client?.close();
  if (browser && browser.proc.exitCode === null) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}
