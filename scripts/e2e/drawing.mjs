// Replay a pixel drag through the terminal parser and a real Chrome page.
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const root = process.argv[2] || '.';
const batch = Number(process.argv[3] || 1);
const rawUpdates = process.argv.includes('--raw');
const samples = rawUpdates || process.argv.includes('--samples');
assert.ok([1, 4, 8].includes(batch));
assert.ok(process.env.CASTY_TEST_HEADLESS_SHELL, 'Set CASTY_TEST_HEADLESS_SHELL to an absolute path');
const home = await mkdtemp(join(tmpdir(), 'casty-draw-'));
process.env.HOME = home;
process.env.TERM_PROGRAM = 'ghostty';
delete process.env.TMUX;
const stdin = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, setEncoding() {} });
Object.defineProperty(process, 'stdin', { value: stdin });
const print = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
let browser, bar, client;
try {
  const { launchChrome } = await import(resolve(root, 'lib/chrome.js'));
  const { setupPage } = await import(resolve(root, 'lib/browser.js'));
  const { startInputHandling } = await import(resolve(root, 'lib/input.js'));
  browser = await launchChrome({ userDataDir: join(home, 'chrome'),
    headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL, args: ['--force-device-scale-factor=1'] });
  ({ client } = await setupPage(browser, { width: 800, height: 600, zoom: 1 }));
  const send = client.send.bind(client);
  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true });
    assert.equal(reply.exceptionDetails, undefined);
    return reply.result.value;
  }
  const noop = () => {};
  bar = startInputHandling(client, 10, 20, 1, {}, noop, noop, noop, {
    keyboardFlags: 31, streamingMotion: () => true, macOption: true,
    tabs: { row: () => 0, releaseOwners: new Map(), hasDialog: () => false },
  });
  const loaded = once(client, 'Page.loadEventFired');
  const page = '<body style="margin:0"><canvas width="800" height="600"></canvas>' +
    '<svg style="position:absolute;inset:0;width:800px;height:600px"><circle r="4"/></svg>';
  // Pointer history needs a secure context. Keep the original data URL
  // and listener set for the ordinary drawing benchmark.
  const file = join(home, 'drawing.html');
  if (samples) await writeFile(file, page);
  await send('Page.navigate', { url: samples ? pathToFileURL(file).href : 'data:text/html,' + page });
  await loaded;
  await evaluate(`
    const points = [], events = [], dot = document.querySelector('circle');
    const c = document.querySelector('canvas').getContext('2d');
    c.lineWidth = 3;
    onpointerdown = e => { events.push('down'); points.push([e.clientX, e.clientY]); };
    const historyPoints = [];
    let predicted = 0, rawCount = 0;
    ${rawUpdates ? "addEventListener('pointerrawupdate', e => { if (e.buttons === 1) rawCount++; });" : ''}
    onpointermove = e => {
      if (e.buttons !== 1 || !e.isTrusted) return;
      c.beginPath();
      c.moveTo(...points.at(-1));
      ${samples ? `for (const p of e.getCoalescedEvents()) {
        historyPoints.push([p.clientX, p.clientY]);
        c.lineTo(p.clientX, p.clientY);
      }
      predicted += e.getPredictedEvents().length;` : 'c.lineTo(e.clientX, e.clientY);'}
      c.stroke();
      dot.setAttribute('cx', e.clientX);
      dot.setAttribute('cy', e.clientY);
      points.push([e.clientX, e.clientY]);
    };
    onpointerup = e => events.push('up');
    onkeydown = e => events.push(e.key);
    true`);
  let frames = 0;
  client.on('Page.screencastFrame', ({ sessionId }) => {
    frames++;
    void send('Page.screencastFrameAck', { sessionId }).catch(noop);
  });
  await send('Page.startScreencast', { format: 'png', maxWidth: 4096, maxHeight: 4096 });
  await wait(100);
  let up, key, end, moves = 0, bytes = 0;
  const raw = client.sendRaw.bind(client);
  client.sendRaw = async (method, params, ...args) => {
    if (params?.type === 'mouseMoved') {
      moves++;
      bytes += JSON.stringify(params).length;
    }
    const result = await raw(method, params, ...args);
    if (params?.type === 'mouseReleased') up = performance.now() - end;
    if (params?.type === 'rawKeyDown' || params?.type === 'keyDown') key = performance.now() - end;
    return result;
  };
  const y = i => 300 + Math.round(116 * Math.sin(i * Math.PI / 15));
  const packet = (i, button = 32, phase = 'M') => '\x1b[<' + button + ';' + (80 + i * 5) + ';' + (20 + y(i)) + phase;
  const input = s => stdin.emit('data', s);
  frames = 0;
  const cpu = process.cpuUsage(), start = performance.now();
  input(packet(0, 0));
  await wait(45);
  for (let i = 1; i <= 120; i += batch) {
    let chunk = '';
    for (let j = 0; j < batch; j++) chunk += packet(i + j);
    input(chunk);
    await wait(4 * batch);
  }
  end = performance.now();
  input(packet(120, 0, 'm') + 'w');
  while (!key && performance.now() - end < 2000) await wait(5);
  const { user, system } = process.cpuUsage(cpu);
  const duration = performance.now() - start;
  await send('Page.stopScreencast');
  assert.ok(key >= up && up >= 0 && frames > 0);
  const { points, events, svg, painted } = await evaluate(`({ points, events,
    svg: [dot.cx.baseVal.value, dot.cy.baseVal.value],
    painted: c.getImageData(679, 298, 2, 4).data.some(v => v > 0) })`);
  assert.deepEqual(events, ['down', 'up', 'w']);
  assert.deepEqual(svg, [680, 300]);
  assert.ok(painted);
  assert.deepEqual(points[0], [80, 300]);
  assert.ok(points.every(([x], i) => !i || x > points[i - 1][0]));
  function rms(path) {
    let squared = 0;
    for (let i = 1; i <= 120; i++) {
      const x = 80 + 5 * i;
      const j = path.findIndex(p => p[0] >= x);
      const [a, b] = path[j - 1], [u, v] = path[j];
      squared += (y(i) - b - (v - b) * (x - a) / (u - a)) ** 2;
    }
    return Math.sqrt(squared / 120);
  }
  let details;
  if (samples) {
    const { historyPoints, predicted, rawCount } = await evaluate('({ historyPoints, predicted, rawCount })');
    assert.ok(historyPoints.length && historyPoints.length <= moves);
    for (const [i, [x, sampleY]] of historyPoints.entries()) {
      assert.ok(x > (historyPoints[i - 1]?.[0] ?? 80));
      assert.equal((x - 80) % 5, 0);
      assert.equal(sampleY, y((x - 80) / 5));
    }
    assert.equal(historyPoints.at(-1)[0], 680);
    details = { samples: historyPoints.length, sampleRms: rms([points[0], ...historyPoints]),
      predicted, raw: rawUpdates ? rawCount : undefined };
  }
  print(JSON.stringify({ root, batch, frames, duration, moves, bytes, cpuMs: (user + system) / 1000,
    up, key, delivered: points.length - 1, rms: rms(points), ...details }) + '\n');
} finally {
  bar?.setActive(false);
  client?.close();
  if (browser?.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(home, { recursive: true, force: true });
}
