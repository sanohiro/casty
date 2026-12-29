// Replay Chrome PNGs through the real Worker and file writer without a renderer.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { decodePng } from '../e2e/harness.mjs';

const [root = '.', mode = 'miss', size = '1600', count = '40'] = process.argv.slice(2);
const width = Number(size), height = width * 9 / 16, n = Number(count);
assert.ok([640, 1600, 3200].includes(width) && Number.isSafeInteger(n) && n > 0);
assert.ok(['miss', 'patch'].includes(mode));
const load = name => import(resolve(root, 'lib/' + name + '.js'));
const home = mkdtempSync(join(tmpdir(), 'casty-local-png-'));
process.env.HOME = home;
for (const name of ['TMUX', 'SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY', 'ZELLIJ', 'HERDR_PANE_ID']) delete process.env[name];
Object.assign(process.env, { TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'file', CASTY_PARTIAL: '1', CASTY_TRACE_MOUSE: '0' });

// Each edit touches a single 10 × 20 cell. Misses change the entire background.
function paint(w, h, index) {
  document.body.style = 'margin:0;overflow:hidden';
  const canvas = document.createElement('canvas');
  document.body.replaceChildren(canvas);
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { alpha: false });
  const image = g.createImageData(w, h);
  let seed = 42 + (index < 5 ? 0 : index);
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    image.data[i] = seed & 255;
    image.data[i + 1] = seed >>> 8 & 255;
    image.data[i + 2] = seed >>> 16 & 255;
    image.data[i + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  g.fillStyle = 'rgb(' + index + ',160,60)';
  g.fillRect(12, 42, 4, 4);
}

async function capture() {
  const { launchChrome } = await load('chrome');
  const { setupPage } = await load('browser');
  const browser = await launchChrome({ userDataDir: join(home, 'chrome'), args: ['--force-device-scale-factor=1'],
    headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  let client;
  try {
    ({ client } = await setupPage(browser, { width, height, zoom: 1 }));
    const frames = [];
    for (let i = 0; i < 9; i++) {
      const expression = '(' + paint + ')(' + [width, height, i] + ')';
      assert.equal((await client.send('Runtime.evaluate', { expression })).exceptionDetails, undefined);
      const { data } = await client.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
      frames.push(data);
    }
    return frames;
  } finally {
    client?.close();
    const exited = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
    browser.proc.kill();
    await exited;
  }
}

async function replay(frames) {
  const kitty = await load('kitty');
  assert.equal(kitty.transport, 'file');
  kitty.setDisplaySize(width / 10, height / 20);
  kitty.finishTransportProbe();
  const write = process.stdout.write, clock = Date.now;
  let reply, timer, now = clock(), bytes = 0;
  Date.now = () => now;
  process.stdout.write = command => { if (command.includes('\x1b[c')) reply(command); return true; };
  const times = [], dispatch = [];
  const p95 = values => values.sort((a, b) => a - b)[Math.ceil(n * 0.95) - 1];
  async function send(i, verify = false) {
    now += 400; // Isolate each comparison from the previous miss.
    const index = i < 0 ? 0 : (mode === 'patch' ? 1 : 5) + i % 4;
    const done = new Promise((resolve, reject) => {
      reply = resolve;
      timer = setTimeout(() => reject(new Error('Missing frame output')), 5000);
    });
    const start = performance.now();
    kitty.sendFrame(frames[index]);
    const sent = performance.now();
    const command = await done;
    clearTimeout(timer);
    if (verify) {
      const path = Buffer.from(command.match(/t=f,[^;]*;([^\x1b]+)/)[1], 'base64').toString();
      const png = readFileSync(path);
      bytes += png.length;
      if (!index || mode === 'miss') assert.ok(png.toString('base64') === frames[index]);
      else {
        const crop = decodePng(png);
        assert.deepEqual([crop.width, crop.height, ...crop.px(2, 2)], [10, 20, index, 160, 60]);
      }
    } else {
      times.push(performance.now() - start);
      dispatch.push(sent - start);
    }
    now += 32;
    kitty.frameAcknowledged();
  }
  try {
    for (let i = -1; i < 8; i++) await send(i, true);
    const start = performance.now(), cpu = process.cpuUsage(), main = process.threadCpuUsage?.();
    for (let i = 0; i < n; i++) await send(i);
    const elapsed = performance.now() - start;
    const ms = usage => (usage.user + usage.system) / 1000 / n;
    return { node: process.version, root, mode, width, n, verifiedBytes: bytes,
      cpuMs: ms(process.cpuUsage(cpu)), mainMs: main && ms(process.threadCpuUsage(main)),
      wallMs: elapsed / n, updatesPerSecond: 1000 * n / elapsed, p95: p95(times), dispatchP95: p95(dispatch) };
  } finally {
    clearTimeout(timer);
    process.stdout.write = write;
    Date.now = clock;
    kitty.cleanup();
  }
}

try {
  console.log(JSON.stringify(await replay(await capture())));
} finally {
  rmSync(home, { recursive: true, force: true });
}
