// Measure hints at the first changed PNG. Decode only after capture stops.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { CDPClient } from '../../lib/cdp.js';
import { decodePng } from './harness.mjs';
import { observe } from './observe.mjs';
import { monacoServer, openEditor } from './monaco.mjs';
import { stats } from './metrics.mjs';

const [, , vs, mode = 'observer', count = '20', save] = process.argv;
assert.ok(['off', 'observer', 'layers'].includes(mode));
const server = await monacoServer(vs);
const profile = await mkdtemp(join(tmpdir(), 'casty-timing-'));
const control = new CDPClient();
let browser, client, listener, failure, active = true;
const now = () => performance.now();
const trials = [], hints = [], frames = [];
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  await control.connect(browser.wsUrl);
  ({ client } = await setupPage(browser, { width: 800, height: 600, zoom: 1 }));
  const send = client.send.bind(client);
  const evaluate = async (expression, contextId) => {
    const reply = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true }, 0);
    assert.equal(reply.exceptionDetails, undefined);
    return reply.result.value;
  };
  const loaded = once(client, 'Page.loadEventFired');
  await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
  await loaded;
  await openEditor(evaluate);
  await evaluate("ed.updateOptions({cursorBlinking:'solid', quickSuggestions:false}); true");
  let context;
  if (mode === 'observer') {
    const { frameTree } = await send('Page.getFrameTree');
    context = (await send('Page.createIsolatedWorld', { frameId: frameTree.frame.id })).executionContextId;
    await evaluate('(' + observe + ')()', context);
    listener = (async () => {
      while (active) {
        const hint = await evaluate('nextHint()', context);
        if (hint.kind === 'rect') hints.push({ at: now(), boxes: hint.boxes.concat(hint.old) });
      }
    })().catch(error => { failure = error; });
  } else if (mode === 'layers') {
    // Layer-local coordinates are deliberately tested as a naive viewport estimate.
    client.on('LayerTree.layerPainted', ({ clip: { x, y, width, height } }) => {
      hints.push({ at: now(), boxes: [[x, y, x + width, y + height]] });
    });
    await send('LayerTree.enable');
  }
  client.on('Page.screencastFrame', ({ sessionId, data }) => {
    frames.push({ at: now(), data });
    void send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await send('Page.startScreencast', { format: 'png', maxWidth: 4096, maxHeight: 4096 });
  await wait(700);
  assert.ok(frames.length);
  const cpu = async () => (await control.send('SystemInfo.getProcessInfo')).processInfo
    .reduce((total, proc) => total + proc.cpuTime * 1000, 0);
  const socket = client._ws._socket;
  const bytes = () => socket.bytesRead + socket.bytesWritten;
  const before = await cpu(), usage = process.cpuUsage(), start = now(), initial = bytes();
  async function step(name, action, delay = 115) {
    const base = frames.at(-1);
    const at = now();
    await action();
    await wait(delay);
    if (failure) throw failure;
    trials.push({ name, base, at, end: now() });
  }
  const expression = code => () => evaluate(code + '; true');
  const insert = text => () => send('Input.insertText', { text });
  await insert('.')();
  await wait(1200);
  await evaluate("ed.trigger('test','hideSuggestWidget'); true");
  await wait(300);
  await step('completion', expression("ed.trigger('test','editor.action.triggerSuggest')"), 600);
  assert.ok(await evaluate("!!document.querySelector('.suggest-widget.visible .focused')"));
  await evaluate("ed.trigger('test','hideSuggestWidget'); ed.setValue(''); ed.focus(); true");
  await wait(350);
  for (let i = 0; i < Number(count); i++) {
    await step('typing', insert('a'));
    await step('commit', insert('日本'));
    if (i % 8 === 7) {
      await evaluate("ed.setValue(''); ed.focus(); true");
      await wait(200);
    }
  }
  await evaluate("ed.updateOptions({cursorBlinking:'blink'}); true");
  await wait(250);
  await step('caret', () => {}, 1250);
  await evaluate(`ed.dispose(); document.body.innerHTML = '<svg width="800" height="100"><rect id="r" width="50" height="50"/></svg><canvas id="c" width="800" height="100"></canvas><div id="s" style="height:100px;overflow:auto"><div style="height:2000px;background:repeating-linear-gradient(red,blue 29px)"></div></div><div id="a" style="height:50px;background:red;will-change:opacity"></div>'; true`);
  await wait(350);
  for (let i = 0; i < Number(count); i++) {
    await step('svg', expression("r.setAttribute('x'," + (i % 2 ? 30 : 130) + ")"));
    await step('canvas', expression("c.getContext('2d')." + (i % 2 ? 'clear' : 'fill') + 'Rect(40,20,75,28)'));
    await step('scroll', expression('s.scrollTop += 13'));
    await step('opacity', expression("a.animate([{opacity:1},{opacity:0}],{duration:80,fill:'forwards'})"), 150);
    await evaluate('a.getAnimations().forEach(anim => anim.cancel()); true');
    await wait(80);
  }
  const elapsed = now() - start, traffic = bytes() - initial, node = process.cpuUsage(usage);
  console.log({ mode, elapsed, traffic, nodeMs: (node.user + node.system) / 1000,
    chromeMs: (await cpu()) - before, frames: frames.length, hints: hints.length });
  await send('Page.stopScreencast');
  active = false;
  if (listener) await evaluate('finishHints()', context);
  await listener;
  if (failure) throw failure;
} finally {
  active = false;
  client?.close();
  control.close();
  server.close();
  if (browser && browser.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}

if (save) await writeFile(save, JSON.stringify({ trials, frames, hints }));
const decode = data => decodePng(Buffer.from(data, 'base64'));
const results = {};
for (const { name, base, at, end } of trials) {
  const rows = results[name] ??= [];
  const candidates = hints.filter(h => h.at >= at && h.at < end);
  const old = decode(base.data);
  assert.deepEqual([old.width, old.height], [800, 600]);
  for (const frame of frames) {
    if (frame.at < at || frame.at >= end || frame.data === base.data) continue;
    const image = decode(frame.data);
    const mask = new Uint8Array(800 * 600);
    for (const hint of candidates) {
      if (hint.at > frame.at) break;
      for (const [x, y, right, bottom] of hint.boxes) {
        const left = Math.max(0, Math.floor(x)), limit = Math.min(800, Math.ceil(right));
        if (left >= limit || x >= right || y >= bottom) continue;
        for (let j = Math.max(0, Math.floor(y)); j < Math.min(600, bottom); j++)
          mask.fill(1, j * 800 + left, j * 800 + limit);
      }
    }
    let changed = 0, missed = 0, excess = 0;
    for (let j = 0; j < mask.length; j++) {
      const x = j % 800, y = Math.floor(j / 800);
      const a = old.px(x, y), b = image.px(x, y);
      if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) excess += mask[j];
      else { changed++; missed += 1 - mask[j]; }
    }
    if (!changed) continue;
    rows.push({ ms: frame.at - at, lead: frame.at - candidates[0]?.at, changed, missed, excess });
    break;
  }
}
for (const [name, rows] of Object.entries(results)) {
  const sum = key => rows.reduce((total, row) => total + row[key], 0);
  console.log(JSON.stringify({ name, trials: trials.filter(t => t.name === name).length, ms: stats(rows.map(r => r.ms)), lead: stats(rows.map(r => r.lead)),
    late: rows.filter(r => r.lead < 0).length, exactCoverage: rows.filter(r => !r.missed).length,
    changed: sum('changed'), missed: sum('missed'), excess: sum('excess') }));
}
