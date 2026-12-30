// Run with a local monaco-editor@0.52.2 min/vs directory. No runtime dependency.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { setupPage, startScreencast, stopScreencast } from '../../lib/browser.js';
import { launchChrome } from '../../lib/chrome.js';
import { watchCaret } from '../../lib/ime.js';
import { dispatchKey, startInputHandling } from '../../lib/input.js';
import { stats } from './metrics.mjs';
import { loadKeyBindings } from '../../lib/keys.js';

const vs = process.argv[2];
const directDot = process.argv.includes('--direct-dot');
assert.ok(vs, 'Pass the local min/vs directory');
await readFile(join(vs, 'loader.js'));
const server = createServer(async ({ url }, res) => {
  if (url === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end('<style>body{margin:0}</style><div id="root" style="width:780px;height:540px"></div><script src="/vs/loader.js"></script>');
  }
  if (!/^\/vs\/[a-z0-9_./-]+$/i.test(url) || url.includes('..')) return res.writeHead(404).end();
  try {
    const data = await readFile(join(vs, url.slice(4)));
    res.setHeader('Content-Type', url.endsWith('.css') ? 'text/css' : url.endsWith('.ttf') ? 'font/ttf' : 'text/javascript');
    res.end(data);
  } catch { res.writeHead(404).end(); }
});

const profile = await mkdtemp(join(tmpdir(), 'casty-editor-'));
let browser, client, capture, active = true, caret;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  const viewport = { width: 800, height: 600, zoom: 1 };
  ({ client } = await setupPage(browser, viewport));
  const loaded = once(client, 'Page.loadEventFired');
  await client.send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
  await loaded;
  const evaluate = async expression => {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  async function until(expression, start = performance.now()) {
    while (performance.now() - start < 5000) {
      if (await evaluate(expression)) return Math.round(performance.now() - start);
      await wait(5);
    }
    throw Error('Timed out waiting for ' + expression);
  }
  const source = 'const settings = { color: 1, width: 2, label: 3 };\nsettings';
  await evaluate(`new Promise(resolve => {
    require.config({ paths: { vs: location.origin + '/vs' } });
    require(['vs/editor/editor.main'], () => {
      window.ed = monaco.editor.create(document.getElementById('root'), {
        value: ${JSON.stringify(source)}, language: 'javascript', fontSize: 18,
        minimap: { enabled: false }
      });
      ed.setPosition({ lineNumber: 2, column: 9 });
      ed.focus();
      resolve(true);
    });
  })`);
  let frames = 0, bar;
  capture = await startScreencast(client, { ...viewport, motion: true, onFrame: () => { frames++; } });
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    bar = startInputHandling(client, 10, 20, 1, loadKeyBindings(), () => {}, capture.forceCapture, capture.noteMotion,
      { keyboardFlags: 31, initiallyActive: false, streamingMotion: () => capture.motion });
  } finally { process.stdout.write = write; }
  const anchors = [];
  let calls = 0, requestBytes = 0;
  const watcher = {
    send(method, params, timeout) {
      calls++;
      requestBytes += Buffer.byteLength(JSON.stringify({ method, params }));
      return client.send(method, params, timeout);
    },
  };
  void watchCaret(watcher, () => active, point => {
    caret = point;
    anchors.push([Date.now(), point]);
  });
  const focused = "document.querySelector('.suggest-widget.visible .focused')?.innerText";
  async function dotToSuggestion(condition) {
    const start = performance.now();
    if (directDot) {
      capture.noteMotion();
      await dispatchKey(client, { key: '.', code: 'Period', keyCode: 190, text: '.' });
    } else bar.receive('.');
    return until(focused + condition, start);
  }
  await wait(250);
  const automaticMs = await dotToSuggestion("?.startsWith('color')");
  bar.receive('\x1b[B');
  await until(focused + "?.startsWith('label')");
  bar.receive('\r');
  await until("ed.getValue().endsWith('settings.label')");
  await evaluate("ed.setValue(" + JSON.stringify(source + '.') + "); ed.setPosition({lineNumber:2,column:10}); ed.focus(); true");
  const manualStart = performance.now();
  bar.receive('\x1b[32;5u');
  bar.receive('\x1b[32;5:3u');
  const manualMs = await until(focused + "?.includes('property')", manualStart);
  bar.receive('\x1b[27u');
  bar.receive('\x1b[27;1:3u');
  await until('!' + focused);
  // Filter an open list, accept the remaining property and keep typing
  // without waiting for a render between Tab and the following keys.
  await evaluate("ed.setValue(" + JSON.stringify(source) + "); ed.setPosition({lineNumber:2,column:9}); ed.focus(); true");
  const warmDotMs = await dotToSuggestion("?.includes('property')");
  const filterStart = performance.now();
  bar.receive('w');
  bar.receive('i');
  const filterMs = await until(focused + "?.startsWith('width') && ed.getValue().endsWith('settings.wi')", filterStart);
  const acceptStart = performance.now();
  for (const key of ['\t', ';', ' ', '/', '/', '日本語']) bar.receive(key);
  const acceptMs = await until("ed.getValue().endsWith('settings.width; //日本語')", acceptStart);
  await evaluate("ed.updateOptions({quickSuggestions:false, wordBasedSuggestions:'off'}); ed.setValue(''); ed.focus(); window.edits = []; ed.onDidChangeModelContent(() => edits.push([ed.getModel().getValueLength(), Date.now()])); true");
  // Exclude the previous completion and the one-time function registration.
  await wait(150);
  calls = requestBytes = anchors.length = 0;
  const sent = [], newlineTimes = [];
  let expected = '';
  for (let i = 0; i < 10; i++) {
    for (const text of ['日本語', 'の', '入力', 'を', '確認', 'する', '。', '\r']) {
      sent.push([expected.length + text.length, Date.now()]);
      if (text === '\r') newlineTimes.push(sent.at(-1)[1]);
      bar.receive(text);
      expected += text === '\r' ? '\n' : text;
      await wait(17);
    }
  }
  await until('ed.getValue() === ' + JSON.stringify(expected));
  await wait(150);
  const { left, top, height } = await evaluate('ed.getScrolledVisiblePosition(ed.getPosition())');
  assert.ok(caret && Math.abs(caret[0] - left) <= 1 && caret[1] >= top && caret[1] < top + height, JSON.stringify({ caret, left, top, height }));
  // A later key may move the column before the next row is reported.
  const rowMs = stats(newlineTimes.map((time, i) => {
    const next = anchors.find(([at, point]) => at >= time && point && point[1] === (i + 1) * height);
    return next?.[0] - time;
  }));
  const watch = { calls, requestBytes, positions: anchors.length, rowMs };
  const edits = await evaluate('edits');
  // A single IME commit can produce several model changes.
  const times = new Map(edits);
  const editMs = stats(sent.map(([length, t]) => times.get(length) - t));
  assert.equal(editMs.missed, 0);
  assert.ok(frames);
  console.log(JSON.stringify({ directDot, automaticMs, manualMs, warmDotMs, filterMs, acceptMs, editMs, frames, caret, watch, commits: 70, newlines: 10 }));
} finally {
  active = false;
  if (capture) await stopScreencast(client, capture.cleanup).catch(() => {});
  client?.close();
  if (browser) {
    const exit = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
    browser.proc.kill();
    await exit;
  }
  server.close();
  await rm(profile, { recursive: true, force: true });
}
