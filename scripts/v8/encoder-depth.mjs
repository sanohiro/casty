// Isolate Chrome's PNG pipeline from terminal pacing. No terminal writes.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { constants, inflateSync } from 'node:zlib';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage, startScreencast, stopScreencast } from '../../lib/browser.js';
import { CDPClient } from '../../lib/cdp.js';
import { dispatchKey } from '../../lib/input.js';
import { stats } from '../e2e/metrics.mjs';

const [, , scene = 'pen', depth = '3', path = 'shared', mode] = process.argv;
assert.ok(mode === undefined || mode === 'settle');
assert.ok(['pen', 'thin', 'video', 'busy', 'static'].includes(scene));
assert.ok(['1', '2', '3'].includes(depth));
assert.ok(['shared', 'split', 'tap', 'hold', 'debt'].includes(path));
if (path === 'hold' || path === 'debt') assert.equal(depth, '3');
const home = await mkdtemp(join(tmpdir(), 'casty-depth-'));
const control = new CDPClient();
const view = { width: 1280, height: 720, zoom: 1 };
let browser, client, stream, keys;

function init(scene) {
  document.body.style = 'margin:0;overflow:hidden';
  const c = document.createElement('canvas');
  c.width = 1500;
  c.height = 720;
  const m = document.createElement('div');
  m.style = 'position:fixed;top:0;left:0;width:80px;height:80px;background:rgb(0,215,89)';
  document.body.replaceChildren(c, m);
  const g = c.getContext('2d');
  if (scene !== 'pen') {
    const p = g.createImageData(1500, scene === 'busy' ? 720 : scene === 'thin' ? 60 : 310);
    let seed = 1;
    for (let a = 0; a < p.data.length; a++)
      p.data[a] = a % 4 === 3 ? 255 : (seed = Math.imul(seed, 16807)) >>> 24;
    g.putImageData(p, 0, 0);
  }
  let frame = 0, count = 0;
  window.onkeydown = e => {
    if (e.key === 'x') m.style.background = 'rgb(' + 4 * ++count + ',215,89)';
  };
  function tick() {
    if (scene === 'pen') {
      g.clearRect(0, 0, 1500, 720);
      g.fillRect(80 + frame++ * 8 % 940, 330, 40, 40);
    } else c.style.transform = 'translateX(-' + frame++ % 140 + 'px)';
    if (count < 40) requestAnimationFrame(tick);
  }
  if (scene !== 'static') tick();
}

function marker(prefix) {
  const b = Buffer.from(prefix, 'base64');
  assert.equal(b.toString('ascii', 37, 41), 'IDAT');
  const row = inflateSync(b.subarray(41, 41 + b.readUInt32BE(33)), { finishFlush: constants.Z_SYNC_FLUSH });
  assert.ok((row[0] === 0 || row[0] === 2) && row[2] === 215 && row[3] === 89);
  return row[1] / 4;
}

try {
  browser = await launchChrome({ userDataDir: home, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  await control.connect(browser.wsUrl);
  ({ client } = await setupPage(browser, view));
  if (path === 'split') {
    keys = new CDPClient();
    await keys.connect(client._ws.url);
  }
  const send = client.send.bind(client);
  const cpu = async () => (await control.send('SystemInfo.getProcessInfo')).processInfo
    .reduce((total, p) => total + p.cpuTime * 1000, 0);
  const initReply = await send('Runtime.evaluate', { expression: '(' + init + ')(' + JSON.stringify(scene) + ')' });
  assert.equal(initReply.exceptionDetails, undefined);
  let captures = 0, last, active = false;
  const frames = [], sent = [], ack = [];
  // Keep one slot available even if both replies wait for a delayed key.
  const held = [];
  let pressing = false, behind = false;
  function release() {
    for (const params of held.splice(0)) void send('Page.screencastFrameAck', params).catch(() => {});
  }
  client.send = (method, params, timeout) => {
    if (method === 'Page.screencastFrameAck' && held.length < 2 &&
        ((path === 'hold' && pressing) || (path === 'debt' && behind))) {
      held.push(params);
      return Promise.resolve({});
    }
    if (method === 'Page.startScreencast' && params.format === 'png')
      params = { ...params, maxFramesInFlight: Number(depth) };
    if (method === 'Page.captureScreenshot') captures++;
    return send(method, params, timeout);
  };
  const now = () => performance.now();
  stream = await startScreencast(client, { ...view, motion: true, onFrame(data) {
    last = data;
    // Copy the prefix so V8 does not retain a full PNG per sample.
    if (active) frames.push([now(), Buffer.from(data.slice(0, 1024), 'latin1')]);
  } });
  await wait(500);
  assert.ok(last);
  const socket = client._ws._socket;
  const read = () => socket.bytesRead + (keys?._ws._socket.bytesRead ?? 0);
  const bytes = read(), chrome = await cpu(), node = process.cpuUsage();
  const key = { key: 'x', text: 'x', code: 'KeyX', keyCode: 88 };
  const start = now();
  active = true;
  for (let i = 0; i < 40; i++) {
    const due = start + i * 40;
    if (now() < due) await wait(due - now());
    pressing = true;
    stream.noteMotion();
    sent.push(now());
    if (path === 'tap') await dispatchKey(client, key);
    else {
      await dispatchKey(keys ?? client, key, 1);
      await dispatchKey(keys ?? client, key, 3);
    }
    ack.push(now() - sent.at(-1));
    pressing = false;
    behind = now() >= due + 40;
    if (!behind) release();
  }
  behind = false;
  release();
  const end = now();
  const marks = [];
  for (const interval of mode === 'settle' ? [200, 500, 850, 1400, 2500] : [200]) {
    await wait(Math.max(0, end + interval - now()));
    if (mode === 'settle') {
      const count = marker(last.slice(0, 1024));
      marks.push({ elapsed: now() - end, count, captures, motion: stream.motion });
      if (count === 40 && interval >= 500) break;
    }
  }
  active = false;
  const rx = read() - bytes, usage = process.cpuUsage(node), chromeMs = await cpu() - chrome;
  await stopScreencast(client, stream.cleanup);
  stream = null;
  const { data } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false });
  const observed = frames.map(([at, prefix]) => [at, marker(prefix.toString('latin1'))]);
  const first = i => observed.find(([, value]) => value > i)?.[0];
  const progress = sent.map((at, i) => first(i) - at);
  const scheduled = stats(sent.map((_, i) => first(i) - (start + i * 40)));
  const ms = stats(progress);
  console.log(JSON.stringify({ scene, depth, path, marks, chromeMs, nodeMs: (usage.user + usage.system) / 1000,
    rx, captures, frames: observed.length, distinct: new Set(observed.map(f => f[1])).size,
    fps: frames.filter(([at]) => at <= end).length * 1000 / (end - start),
    ackMs: stats(ack), ms, scheduled, scheduleSlip: sent.at(-1) - start - 1560, exact: last === data }));
  if (mode !== 'settle') assert.equal(captures, 0);
  assert.equal(ms.missed, 0);
  assert.equal(marker(data.slice(0, 1024)), 40);
  assert.ok(last === data, 'last stream image differs from settled PNG');
} finally {
  if (stream) await stopScreencast(client, stream.cleanup).catch(() => {});
  keys?.close();
  client?.close();
  control.close();
  if (browser && browser.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(home, { recursive: true, force: true });
}
