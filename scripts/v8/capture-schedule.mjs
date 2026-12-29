// Replay a forced refresh or a pause that overtakes a pending preview.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [root = '.', mode = 'refresh', format = 'png', count = '7'] = process.argv.slice(2);
assert(['refresh', 'pause', 'late', 'normal'].includes(mode));
assert(['png', 'jpeg'].includes(format) && Number.isInteger(+count) && +count > 0);
const home = await mkdtemp(join(tmpdir(), 'casty-schedule-'));
process.env.HOME = home;
const load = name => import(resolve(root, 'lib/' + name + '.js'));
const view = { width: 1280, height: 720, zoom: 1 };

// Keep encoding and serializing the unchanged top band expensive.
function initPage() {
  document.body.style = 'margin:0;overflow:hidden';
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d', { alpha: false });
  const band = ctx.createImageData(1280, 240);
  let seed = 17;
  for (let i = 0; i < band.data.length; i += 4) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    band.data[i] = (seed >>> 16) & 255;
    band.data[i + 1] = (seed >>> 8) & 255;
    band.data[i + 2] = seed & 255;
    band.data[i + 3] = 255;
  }
  ctx.putImageData(band, 0, 0);
  window.paint = n => {
    ctx.fillStyle = 'rgb(' + (n * 71 % 256) + ',45,128)';
    ctx.fillRect(0, 240, 1280, 480);
  };
  window.paint(0);
}

let browser, client, control;
try {
  const { launchChrome } = await load('chrome');
  const { CDPClient } = await load('cdp');
  const { setupPage, startScreencast, stopScreencast } = await load('browser');
  browser = await launchChrome({ userDataDir: join(home, 'chrome'), headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  control = new CDPClient();
  await control.connect(browser.wsUrl);
  ({ client } = await setupPage(browser, view));
  const chromeCPU = async () => {
    const { processInfo } = await control.send('SystemInfo.getProcessInfo');
    return processInfo.reduce((ms, p) => ms + p.cpuTime * 1000, 0);
  };
  async function evaluate(expression) {
    const reply = await client.send('Runtime.evaluate', { expression });
    assert.equal(reply.exceptionDetails, undefined);
  }
  await evaluate('(' + initPage + ')()');
  const send = client.send.bind(client);
  let hidden = false, last, frames = 0, changes = 0, captures = 0, unseen = 0, bytes = 0;
  client.send = async (method, ...args) => {
    if (method !== 'Page.captureScreenshot') return send(method, ...args);
    captures++;
    if (hidden) unseen++;
    const result = await send(method, ...args);
    bytes += result.data.length;
    return result;
  };
  const chrome = await chromeCPU(), cpu = process.cpuUsage(), start = performance.now();
  const stream = await startScreencast(client, {
    ...view, format, paused: () => hidden,
    onFrame(data) {
      if (hidden) return;
      if (last !== data) changes++;
      last = data;
      frames++;
    },
  });
  await delay(300);
  for (let i = 1; i <= +count; i++) {
    await stream.forceCapture();
    await evaluate('paint(' + i + ')');
    await delay(mode === 'late' ? 65 : 24);
    if (mode === 'pause' || mode === 'late') {
      hidden = true;
      await delay(format === 'jpeg' ? 660 : 220);
      hidden = false;
      await stream.redraw();
      await delay(150);
    } else {
      if (mode === 'refresh') await stream.forceCapture();
      await delay(190);
    }
  }
  if (format === 'jpeg') await delay(800);
  const elapsed = performance.now() - start, usage = process.cpuUsage(cpu);
  const result = { root, mode, format, count: +count, node: process.version, captures, unseen,
    frames, changes, bytes, elapsed, cpu: (usage.user + usage.system) / 1000, chrome: await chromeCPU() - chrome };
  await stopScreencast(client, stream.cleanup);
  const { data } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false });
  assert.ok(last === data, 'final PNG differs from the displayed frame');
  console.log(JSON.stringify(result));
} finally {
  if (browser) {
    const exited = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
    client?.close();
    control?.close();
    browser.proc.kill();
    await exited;
  }
  await rm(home, { recursive: true, force: true });
}
