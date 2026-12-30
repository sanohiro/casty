// Compare page-side hints with the pixels Chrome actually delivers.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { decodePng } from './harness.mjs';

function observe() {
  if (top !== window) return;
  const queue = [];
  let wake;
  globalThis.nextHint = () => queue.length ? queue.shift() : new Promise(resolve => { wake = resolve; });
  function send(kind, boxes = [], old = []) {
    const message = { kind, boxes, old };
    if (wake) wake(message);
    else queue.push(message);
    wake = null;
  }
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) send(entry.name);
  }).observe({ type: 'paint', buffered: true });
  globalThis.finishHints = () => send('done');
  const pending = new Set(), previous = new WeakMap();
  let scheduled = false;
  function mark(element) {
    if (!(element instanceof Element)) return;
    pending.add(element);
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const boxes = [], old = [];
      for (const node of pending) {
        if (previous.has(node)) old.push(previous.get(node));
        if (!node.isConnected) continue;
        const r = node.getBoundingClientRect();
        const box = [r.left, r.top, r.right, r.bottom];
        boxes.push(box);
        previous.set(node, box);
      }
      pending.clear();
      send('rect', boxes, old);
    });
  }
  new MutationObserver(records => {
    for (const { target, removedNodes } of records) {
      mark(target.nodeType === 1 ? target : target.parentElement);
      for (const node of removedNodes) mark(node);
    }
  }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
  for (const event of ['input', 'scroll']) addEventListener(event, e => mark(e.target), true);
}

const profile = await mkdtemp(join(tmpdir(), 'casty-damage-'));
let browser, client;
try {
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL,
    args: ['--force-device-scale-factor=1'] });
  ({ client } = await setupPage(browser, { width: 480, height: 320, zoom: 1 }));
  const send = client.send.bind(client);
  console.log((await send('Browser.getVersion')).product);
  const reference = await replay(send, client, false);
  await replay(send, client, true, reference);
} finally {
  client?.close();
  if (browser && browser.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}

async function replay(send, client, enabled, reference) {
  const hints = [], images = [];
  if (enabled) await send('Page.setLifecycleEventsEnabled', { enabled: true });
  const events = new Set();
  const lifecycle = ({ name }) => events.add(name);
  client.on('Page.lifecycleEvent', lifecycle);
  const loaded = once(client, 'Page.loadEventFired');
  const html = `<!doctype html><style>body{margin:0}div{position:absolute;width:60px;height:40px}
    #box{background:red;will-change:transform}#other{left:300px;background:blue}
    #pane{top:80px;overflow:auto}article{height:500px;background:linear-gradient(red,blue)}
    canvas{position:absolute;top:160px}</style>
    <div id=box></div><div id=other></div><div id=pane><article></article></div><canvas></canvas><span style="position:absolute;left:320px;top:220px">Test</span>`;
  await send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(html) });
  await loaded;
  let contextId, listener, failure, active = true;
  if (enabled) {
    const { frameTree } = await send('Page.getFrameTree');
    ({ executionContextId: contextId } = await send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id, worldName: 'casty-damage-test',
    }));
    const installed = await send('Runtime.evaluate', { contextId, expression: '(' + observe + ')()' });
    assert.equal(installed.exceptionDetails, undefined);
    listener = listen().catch(error => { failure = error; });
  }
  async function listen() {
    while (active) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        contextId, expression: 'nextHint()', awaitPromise: true, returnByValue: true,
      }, 0);
      assert.equal(exceptionDetails, undefined);
      if (active) hints.push(result.value);
    }
  }
  let frame, frames = 0;
  const onFrame = ({ data, sessionId }) => {
    frames++;
    frame = data;
    void send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  };
  client.on('Page.screencastFrame', onFrame);
  await send('Page.startScreencast', { format: 'png', maxWidth: 4096, maxHeight: 4096 });
  await wait(350);
  if (enabled) console.log('Lifecycle', [...events], 'page', hints.map(h => h.kind));
  assert.ok(frame);
  for (const [name, expression] of [
    ['color', "box.style.background = 'green'"],
    ['move', "box.style.transform = 'translateX(100px)'"],
    ['scroll', 'pane.scrollTop = 80'],
    ['canvas', "document.querySelector('canvas').getContext('2d').fillRect(20, 20, 50, 20)"],
    ['animation', "other.animate([{opacity:1},{opacity:0}], {duration:120,fill:'forwards'})"],
    ['remove', 'box.remove()'],
  ]) {
    const before = decodePng(Buffer.from(frame, 'base64'));
    hints.length = frames = 0;
    const reply = await send('Runtime.evaluate', { expression });
    assert.equal(reply.exceptionDetails, undefined);
    await wait(350);
    const after = decodePng(Buffer.from(frame, 'base64'));
    const boxes = hints.flatMap(h => h.boxes);
    const old = hints.flatMap(h => h.old);
    let changed = 0, missed = 0, missedWithHistory = 0;
    assert.equal(before.width, after.width);
    assert.equal(before.height, after.height);
    for (let y = 0; y < before.height; y++) {
      for (let x = 0; x < before.width; x++) {
        const a = before.px(x, y), b = after.px(x, y);
        if (reference) {
          const ref = reference[images.length].px(x, y);
          if (b[0] !== ref[0] || b[1] !== ref[1] || b[2] !== ref[2]) {
            assert.fail('Different pixels in ' + name + ' at ' + x + ',' + y);
          }
        }
        if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) continue;
        changed++;
        const contains = ([l, t, r, d]) => l <= x && x < r && t <= y && y < d;
        if (!boxes.some(contains)) {
          missed++;
          if (!old.some(contains)) missedWithHistory++;
        }
      }
    }
    images.push(after);
    if (enabled) console.log(JSON.stringify({ name, frames, boxes, changed, missed, missedWithHistory }));
    if (enabled && name === 'color') assert.equal(missed, 0);
    assert.ok(changed);
  }
  await send('Page.stopScreencast');
  client.off('Page.screencastFrame', onFrame);
  client.off('Page.lifecycleEvent', lifecycle);
  if (enabled) {
    active = false;
    await send('Runtime.evaluate', { contextId, expression: 'finishHints()' });
    await listener;
    if (failure) throw failure;
  }
  return images;
}
