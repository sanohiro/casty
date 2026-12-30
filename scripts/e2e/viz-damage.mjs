// Compare compositor damage reported by Viz with screencast pixel changes.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { decodePng } from './harness.mjs';

const profile = await mkdtemp(join(tmpdir(), 'casty-damage-'));
let browser, client;
try {
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL,
    args: ['--force-device-scale-factor=1'] });
  ({ client } = await setupPage(browser, { width: 480, height: 320, zoom: 1 }));
  const send = client.send.bind(client);
  console.log((await send('Browser.getVersion')).product);
  const protocol = await (await fetch('http://127.0.0.1:' + browser.port + '/json/protocol')).json();
  const page = protocol.domains.find(d => d.domain === 'Page');
  const schema = page.types.find(t => t.id === 'ScreencastFrameMetadata');
  console.log('Declared metadata', schema.properties.map(p => p.name));
  // Inspect the original JSON before casty parses it, including undeclared fields.
  const fields = new Set(), metadata = new Set();
  client._ws.prependListener('message', data => {
    const message = JSON.parse(data);
    if (message.method !== 'Page.screencastFrame') return;
    for (const key of Object.keys(message.params)) fields.add(key);
    for (const key of Object.keys(message.params.metadata)) metadata.add(key);
  });
  const loaded = once(client, 'Page.loadEventFired');
  const html = `<!doctype html><body style="margin:0">
    <canvas style="display:block" id=c width=480 height=320></canvas>
    <div id=b style="position:absolute;left:31px;top:147px;background:red;
      width:50px;height:30px;will-change:transform"></div>`;
  await send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(html) });
  await loaded;
  let frame, frames = 0;
  const onFrame = ({ data, sessionId }) => {
    frames++;
    frame = data;
    void send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  };
  client.on('Page.screencastFrame', onFrame);
  await send('Page.startScreencast', { format: 'png', maxWidth: 4096, maxHeight: 4096 });
  await wait(350);
  assert.ok(frame);
  const damage = [];
  let events = 0;
  client.on('Tracing.dataCollected', ({ value }) => {
    events += value.length;
    for (const event of value) {
      if (event.args?.root_damage_rect) damage.push(event.args.root_damage_rect);
    }
  });
  await send('Tracing.start', { categories: '-*,viz', transferMode: 'ReportEvents' });
  const snapshots = [frame];
  for (const expression of [
    "c.getContext('2d').fillRect(37,41,53,27)",
    "c.getContext('2d').fillRect(110,41,53,27)",
    "b.style.transform='translateX(13px)'",
  ]) {
    const reply = await send('Runtime.evaluate', { expression });
    assert.equal(reply.exceptionDetails, undefined);
    await wait(350);
    assert.notEqual(frame, snapshots.at(-1));
    snapshots.push(frame);
  }
  console.log('Raw screencast fields', [...fields], 'metadata', [...metadata]);
  console.log('Before Tracing.end', { frames, events, rectangles: damage.length });
  const done = once(client, 'Tracing.tracingComplete');
  await send('Tracing.end');
  await done;
  await send('Page.stopScreencast');
  // Trace events and frames have no guaranteed one-to-one correspondence.
  console.log('After Tracing.end', { events, damage });
  const images = snapshots.map(data => decodePng(Buffer.from(data, 'base64')));
  console.log('Pixel bounds', images.slice(1).map((image, i) => bounds(images[i], image)));
} finally {
  client?.close();
  if (browser && browser.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}

function bounds(before, after) {
  let left = before.width, top = before.height, right = -1, bottom = -1;
  assert.equal(before.width, after.width);
  assert.equal(before.height, after.height);
  for (let y = 0; y < before.height; y++) {
    for (let x = 0; x < before.width; x++) {
      const a = before.px(x, y), b = after.px(x, y);
      if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
  }
  assert.ok(right >= left);
  return `${left},${top} ${right - left + 1}x${bottom - top + 1}`;
}
