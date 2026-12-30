// Replay a pixel drag through the terminal parser and a real Chrome page.
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const root = process.argv[2] || '.';
const batch = Number(process.argv[3] || 1);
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
  await send('Page.navigate', { url: 'data:text/html,<body style="margin:0"><canvas width="800" height="600"></canvas>' +
    '<svg style="position:absolute;inset:0;width:800px;height:600px"><circle r="4"/></svg>' });
  await loaded;
  await evaluate(`
    const points = [], events = [], dot = document.querySelector('circle');
    const c = document.querySelector('canvas').getContext('2d');
    c.lineWidth = 3;
    onpointerdown = e => { events.push('down'); points.push([e.clientX, e.clientY]); };
    onpointermove = e => {
      if (e.buttons !== 1 || !e.isTrusted) return;
      c.beginPath();
      c.moveTo(...points.at(-1));
      c.lineTo(e.clientX, e.clientY);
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
    if (params?.type === 'rawKeyDown') key = performance.now() - end;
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
  let squared = 0;
  for (let i = 1; i <= 120; i++) {
    const x = 80 + 5 * i;
    const j = points.findIndex(p => p[0] >= x);
    const [a, b] = points[j - 1], [u, v] = points[j];
    squared += (y(i) - b - (v - b) * (x - a) / (u - a)) ** 2;
  }
  print(JSON.stringify({ root, batch, frames, duration, moves, bytes, cpuMs: (user + system) / 1000,
    up, key, delivered: points.length - 1, rms: Math.sqrt(squared / 120) }) + '\n');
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
