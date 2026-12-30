// Compare capture costs with a fixed Canvas stroke. No terminal or page hooks.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { CDPClient } from '../../lib/cdp.js';
import { stats } from '../e2e/metrics.mjs';

const [, , format = 'png', option] = process.argv;
assert.ok(['png', 'jpeg', 'off'].includes(format));
assert.ok(!option || option === 'trace' || option === 'pair');
const trace = option === 'trace';
const profile = await mkdtemp(join(tmpdir(), 'casty-draw-'));
const control = new CDPClient();
let browser, client;

function page() {
  const canvas = document.createElement('canvas');
  document.body.style.margin = '0';
  document.body.append(canvas);
  canvas.width = 1260;
  canvas.height = 828;
  canvas.style.cssText = 'display:block;width:1120px';
  const g = canvas.getContext('2d');
  g.scale(1.125, 1.125);
  g.lineWidth = 4;
  g.lineCap = 'round';
  let last;
  onpointerdown = e => { last = e; };
  onpointermove = e => {
    if (!last || !e.buttons) return;
    g.beginPath();
    g.moveTo(last.clientX, last.clientY);
    g.lineTo(e.clientX, e.clientY);
    g.stroke();
    last = e;
  };
  onpointerup = () => { window.endX = last.clientX; };
}

try {
  browser = await launchChrome({ userDataDir: profile, args: ['--force-device-scale-factor=1.125'],
    headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  await control.connect(browser.wsUrl);
  ({ client } = await setupPage(browser, { width: 1120, height: 736, zoom: 1.125 }));
  const send = client.send.bind(client);
  const cpu = async () => (await control.send('SystemInfo.getProcessInfo')).processInfo
    .reduce((sum, p) => sum + p.cpuTime * 1000, 0);
  const init = await send('Runtime.evaluate', { expression: '(' + page + ')()' });
  assert.equal(init.exceptionDetails, undefined);
  const durations = [];
  if (trace) {
    control.on('Tracing.dataCollected', ({ value }) => {
      for (const event of value) {
        if (event.dur && /^EncodeBitmapAs(PngFast|Jpeg)$/.test(event.name)) durations.push(event.dur / 1000);
      }
    });
    await control.send('Tracing.start', { categories: 'devtools', transferMode: 'ReportEvents' });
  }
  let frames = 0, last;
  client.on('Page.screencastFrame', ({ sessionId, data }) => {
    last = data;
    frames++;
    void send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  if (format !== 'off') await send('Page.startScreencast', {
    format, quality: 85, maxWidth: 4096, maxHeight: 4096, sendLastFrame: true,
  });
  await wait(350);
  const position = (type, i) => ({
    type, x: 180 + i * 6, y: 420 + Math.round(60 * Math.sin(i * Math.PI / 15)),
    button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const pointer = (type, i) => send('Input.dispatchMouseEvent', position(type, i));
  const socket = client._ws._socket;
  const chrome = await cpu(), bytes = socket.bytesRead, usage = process.cpuUsage();
  frames = 0;
  const start = performance.now();
  const replies = [pointer('mousePressed', 0)];
  for (let i = 1; i <= 120; i++) {
    await wait(Math.max(0, start + i * 8 - performance.now()));
    // Compare serial viewport commands with the drag path's two-point batch.
    if (option !== 'pair') replies.push(pointer('mouseMoved', i));
    else if (i % 2 === 0) replies.push(client.sendMousePair(position('mouseMoved', i - 1), position('mouseMoved', i)));
  }
  await Promise.all([...replies, pointer('mouseReleased', 120)]);
  const inputMs = performance.now() - start;
  await wait(250);
  const node = process.cpuUsage(usage), received = socket.bytesRead - bytes;
  const chromeMs = await cpu() - chrome;
  if (trace) {
    const done = once(control, 'Tracing.tracingComplete', { signal: AbortSignal.timeout(10000) });
    await control.send('Tracing.end');
    await done;
    if (format !== 'off') assert.ok(durations.length);
  }
  if (format !== 'off') {
    await send('Page.stopScreencast');
    assert.ok(frames > 0);
  }
  assert.equal((await send('Runtime.evaluate', { expression: 'window.endX' })).result.value, 900);
  const { data } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
  console.log(JSON.stringify({ format, option, frames, received, chromeMs, nodeMs: (node.user + node.system) / 1000,
    inputMs, encodeMs: trace ? stats(durations) : undefined, exact: format === 'png' ? last === data : undefined }));
  if (format === 'png') assert.equal(last === data, true);
} finally {
  client?.close();
  control.close();
  if (browser && browser.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}
