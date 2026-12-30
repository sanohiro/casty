// Replay an animation across address editing and resumption. No terminal output.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const [root = '.', mode = 'motion', duration = '3100', count = '2'] = process.argv.slice(2);
assert(['motion', 'detect', 'input', 'visible'].includes(mode));
assert(Number.isInteger(+count) && +count > 0 && Number.isFinite(+duration) && +duration > 0);
const home = await mkdtemp(join(tmpdir(), 'casty-pause-'));
process.env.HOME = home;
const load = name => import(resolve(root, 'lib/' + name + '.js'));
const view = { width: 1280, height: 720, zoom: 1 };

// Runs in Chrome. Keep a textured band above a region that changes every repaint.
function animate() {
  document.body.style = 'margin:0;overflow:hidden';
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  document.body.append(canvas);
  const ctx = canvas.getContext('2d', { alpha: false });
  const pixels = ctx.createImageData(1280, 240);
  let seed = 17, tick = 0, running = false;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    pixels.data[i] = (seed >>> 16) & 255;
    pixels.data[i + 1] = (seed >>> 8) & 255;
    pixels.data[i + 2] = seed & 255;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  function paint(color) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 240, 1280, 480);
  }
  function draw() {
    paint('rgb(' + (++tick * 71 % 256) + ',45,128)');
    if (running) requestAnimationFrame(draw);
  }
  window.startPlaying = () => { running = true; draw(); };
  window.stopPlaying = () => new Promise(resolve => {
    running = false;
    requestAnimationFrame(() => {
      paint('orange');
      requestAnimationFrame(() => resolve(tick));
    });
  });
  window.changeOnce = draw;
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
  async function chromeCPU() {
    const { processInfo } = await control.send('SystemInfo.getProcessInfo');
    return processInfo.reduce((total, p) => total + p.cpuTime * 1000, 0);
  }
  async function evaluate(expression) {
    const reply = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(reply.exceptionDetails, undefined);
  }
  await evaluate('(' + animate + ')()');
  let frames, bytes;
  client.on('Page.screencastFrame', ({ data }) => { frames++; bytes += data.length; });
  for (let round = 0; round < +count; round++) {
    let hidden = false, first, last;
    await evaluate('startPlaying()');
    const stream = await startScreencast(client, {
      ...view, motion: mode !== 'detect', playback: mode !== 'detect',
      paused: () => hidden,
      onFrame(data) {
        if (hidden) return;
        first ??= performance.now();
        last = data;
      },
    });
    await pause(325);
    const chrome = await chromeCPU(), cpu = process.cpuUsage(), start = performance.now();
    frames = bytes = 0;
    hidden = mode !== 'visible';
    await pause(+duration);
    const elapsed = performance.now() - start, usage = process.cpuUsage(cpu);
    const result = { root, mode, round, node: process.version, elapsed, frames, bytes,
      nodeCPU: (usage.user + usage.system) / 1000, chromeCPU: await chromeCPU() - chrome };

    await evaluate('stopPlaying()');
    await pause(40);
    hidden = false;
    first = last = undefined;
    const resume = performance.now();
    if (mode === 'input') {
      await stream.noteMotion();
      await evaluate('changeOnce()');
    } else stream.redraw();
    for (let i = 0; i < 1000 && !last; i++) await pause(2);
    assert.ok(last, 'no frame after resuming');
    result.resume = first - resume;
    await pause(120);
    const resumed = last;
    const { data } = await client.send('Page.captureScreenshot', {
      format: 'png', optimizeForSpeed: true, captureBeyondViewport: false,
    });
    assert.ok(resumed === data, 'resumed PNG differs from the final screenshot');
    console.log(JSON.stringify(result));
    await stopScreencast(client, stream.cleanup);
  }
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
