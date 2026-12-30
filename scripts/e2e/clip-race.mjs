// A known crop races a full stream. Only the full image can verify both marks.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { CDPClient } from '../../lib/cdp.js';
import { decodePng } from './harness.mjs';
import { stats } from './metrics.mjs';

const [, , mode = 'stream', scale = '1', count = '20'] = process.argv;
assert.ok(['stream', 'race', 'verify', 'full', 'begin', 'manual'].includes(mode));
const zoom = Number(scale), n = Number(count);
assert.ok([1, 1.25].includes(zoom) && Number.isInteger(n) && n > 0 && n <= 100);
const profile = await mkdtemp(join(tmpdir(), 'casty-race-'));
const control = new CDPClient();
const now = () => performance.now();
const clip = { x: 128, y: 128, width: 160, height: 80, scale: 1 };
const events = [], starts = [];
const manual = mode === 'begin' || mode === 'manual';
const stream = mode === 'stream' || mode === 'race' || mode === 'manual';
let browser, client;
try {
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL,
    args: ['--force-device-scale-factor=' + zoom, ...(manual ? ['--run-all-compositor-stages-before-draw'] : [])] });
  await control.connect(browser.wsUrl);
  const targetId = manual ? (await control.send('Target.createTarget', {
    url: 'about:blank', enableBeginFrameControl: true,
  })).targetId : undefined;
  ({ client } = await setupPage(browser, { targetId, width: 960 * zoom, height: 640 * zoom, zoom }));
  const send = client.send.bind(client);
  const html = `<!doctype html><body style="margin:0"><canvas style="display:block" id="c" width="960" height="640"></canvas>
    <script>
      window.points = [];
      c.style.width = "960px"; c.style.height = "640px";
      c.width *= devicePixelRatio; c.height *= devicePixelRatio;
      const g = c.getContext('2d');
      g.scale(devicePixelRatio, devicePixelRatio);
      onpointermove = e => {
        points.push([e.clientX, e.clientY]);
        g.fillStyle = 'rgb(' + (Math.round(e.clientX) - 160) + ',0,0)';
        g.fillRect(160,160,48,24);
        g.fillRect(800,480,48,24);
      };
    </script>`;
  const loaded = once(client, 'Page.loadEventFired');
  await send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(html) });
  await loaded;
  const shot = async region => {
    const { data } = await send('Page.captureScreenshot', {
      format: 'png', optimizeForSpeed: true, captureBeyondViewport: false, clip: region,
    });
    events.push({ at: now(), data, type: region ? 'clip' : 'full' });
  };
  if (stream) {
    client.on('Page.screencastFrame', ({ data, sessionId }) => {
      events.push({ at: now(), data, type: 'stream' });
      void send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await send('Page.startScreencast', { format: 'png', maxWidth: 4096, maxHeight: 4096 });
  }
  const begin = async capture => {
    const { screenshotData, hasDamage } = await send('HeadlessExperimental.beginFrame', {
      screenshot: capture ? { format: 'png', optimizeForSpeed: true } : undefined,
    }, 1500);
    if (screenshotData) events.push({ at: now(), data: screenshotData, type: 'full', hasDamage });
  };
  if (manual) for (let i = 0; i < 5; i++) {
    await begin(false);
    await wait(25);
  }
  await wait(300);
  const cpu = async () => (await control.send('SystemInfo.getProcessInfo')).processInfo
    .reduce((total, proc) => total + proc.cpuTime * 1000, 0);
  const socket = client._ws._socket;
  const bytes = () => socket.bytesRead + socket.bytesWritten;
  await send('Runtime.evaluate', { expression: 'points.length = 0' });
  const before = await cpu(), usage = process.cpuUsage(), initial = bytes();
  events.length = 0;
  for (let i = 1; i <= n; i++) {
    starts.push(now());
    const move = client.sendRaw('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 160 + i, y: 168 }, 1500);
    await Promise.all([move, manual && begin(!stream)]);
    if (mode === 'race' || mode === 'verify') await shot(clip);
    if (!stream && !manual) await shot();
    await wait(Math.max(0, 150 - (now() - starts.at(-1))));
  }
  const elapsed = now() - starts[0], traffic = bytes() - initial, node = process.cpuUsage(usage);
  console.log({ mode, zoom, elapsed, traffic, nodeMs: (node.user + node.system) / 1000,
    chromeMs: (await cpu()) - before });
  if (stream) await send('Page.stopScreencast');
  const { result } = await send('Runtime.evaluate', { expression: 'points', returnByValue: true });
  const correct = result.value.length === n && result.value.every(([x, y], i) => x === 161 + i && y === 168);
  if (!correct) console.log({ unexpectedPoints: result.value });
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

const full = [], clips = [];
let wrongSize = 0, invalid = 0, stale = 0, last = 0;
for (const { at, data, type } of events) {
  const image = decodePng(Buffer.from(data, 'base64'));
  const part = type === 'clip', expected = part ? clip : { x: 0, y: 0, width: 960, height: 640 };
  if (image.width !== expected.width * zoom || image.height !== expected.height * zoom) {
    wrongSize++;
    continue;
  }
  const id = image.px((160 - expected.x) * zoom, (160 - expected.y) * zoom)[0];
  if (!starts[id - 1] || at < starts[id - 1]) { invalid++; continue; }
  let valid = true;
  for (let y = 0; y < image.height && valid; y++) {
    for (let x = 0; x < image.width; x++) {
      const u = x / zoom + expected.x, v = y / zoom + expected.y;
      const ink = (u >= 160 && u < 208 && v >= 160 && v < 184) || (u >= 800 && u < 848 && v >= 480 && v < 504);
      const [r, g, b] = image.px(x, y);
      if (ink ? r !== id || g || b : r !== 255 || g !== 255 || b !== 255) {
        valid = false;
        break;
      }
    }
  }
  if (!valid) { invalid++; continue; }
  if (!part && id < last) stale++;
  if (!part) last = Math.max(last, id);
  (part ? clips : full)[id - 1] ??= at - starts[id - 1];
}
const summarize = times => stats(starts.map((_, i) => times[i]));
console.log({ events: events.length, wrongSize, invalid, stale, full: summarize(full), clips: summarize(clips),
  reportedDamage: events.filter(e => e.hasDamage).length, early: clips.filter((ms, i) => ms < full[i]).length });
