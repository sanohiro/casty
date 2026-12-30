import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startScreencast, stopScreencast } from '../lib/browser.js';
import { enableTimers } from '../scripts/mock-timers.mjs';
import { saveDownload, trackDownloads } from '../lib/downloads.js';

function delayedClient() {
  const client = new EventEmitter();
  const captures = [];
  client.send = async method => {
    if (method !== 'Page.captureScreenshot') return {};
    return new Promise(resolve => captures.push(resolve));
  };
  return { client, captures };
}

test('an immediate capture replaces an older timer but preserves later changes and failures', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  for (const kind of ['fast', 'slow', 'changed', 'failed']) {
    const { client, captures } = delayedClient();
    const frames = [];
    const stream = await startScreencast(client, { width: 800, height: 600, onFrame: data => frames.push(data) });
    const preview = data => client.emit('Page.screencastFrame', { data, sessionId: 1 });
    try {
      captures[0]({ data: 'base' });
      await nextTurn();
      preview('before');
      const forced = stream.forceCapture();
      if (kind !== 'fast') t.mock.timers.tick(60);
      if (kind === 'changed') preview('after');
      captures[1]({ data: kind === 'failed' ? '' : 'current' });
      await forced;
      t.mock.timers.tick(120);
      const retry = kind === 'changed' || kind === 'failed';
      assert.equal(captures.length, retry ? 3 : 2, kind);
      if (retry) {
        captures[2]({ data: 'latest' });
        await nextTurn();
      }
      assert.equal(frames.at(-1), retry ? 'latest' : 'current');
    } finally { await stream.cleanup(); }
  }
});

test('a forced refresh during capture is coalesced and delivered afterward', async () => {
  const { client, captures } = delayedClient();
  const frames = [];
  const capture = await startScreencast(client, { width: 800, height: 600, onFrame: f => frames.push(f) });
  try {
    await capture.forceCapture();
    await capture.forceCapture();
    assert.equal(captures.length, 1);
    captures[0]({ data: 'old page' });
    await nextTurn();
    assert.equal(captures.length, 2);
    captures[1]({ data: 'new page' });
    await nextTurn();
    assert.deepEqual(frames, ['old page', 'new page']);
  } finally { capture.cleanup(); }
});

test('screencast marks viewport changes for the inline sender', async () => {
  const { client } = delayedClient();
  const changes = [];
  const stream = await startScreencast(client, { width: 800, height: 600, motion: true,
    onFrame: (_, moved) => changes.push(moved) });
  try {
    for (const [scrollOffsetY, deviceWidth, deviceHeight] of [[0], [0], [0.25], [0.25], [0], [0, 800], [0, 800, 600]]) {
      client.emit('Page.screencastFrame', { data: 'png', metadata: { scrollOffsetY, deviceWidth, deviceHeight }, sessionId: 1 });
    }
    assert.deepEqual(changes, [false, false, true, false, true, true, true]);
  } finally { stream.cleanup(); }
});

test('late encodes tagged with the new session cannot replace motion or trigger idle captures', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  const client = new EventEmitter(), acks = [], shown = [];
  let captures = 0;
  client.send = async (method, params) => {
    if (method === 'Page.screencastFrameAck') acks.push(params.sessionId);
    if (method === 'Page.captureScreenshot') return { data: 'exact' + ++captures };
    return {};
  };
  const stream = await startScreencast(client, { width: 800, height: 600, playback: false, motion: true,
    onFrame: data => shown.push(data) });
  const emit = (sessionId, data) => client.emit('Page.screencastFrame', { data, sessionId });
  try {
    emit(1, 'iVBORw0KGgoA');
    stream.redraw();
    await nextTurn();
    assert.equal(captures, 1);
    t.mock.timers.tick(100);
    emit(2, 'iVBORw0KGgoB');
    await nextTurn();
    assert.equal(captures, 1);
    emit(2, '/9j/preview');
    await nextTurn();
    assert.equal(captures, 2);
    await stream.noteMotion();
    emit(3, '/9j/late');
    emit(3, 'iVBORw0KGgoC');
    assert.deepEqual(shown, ['iVBORw0KGgoA', 'exact1', 'exact2', 'iVBORw0KGgoC']);
    assert.deepEqual(acks, [1, 2, 2, 3, 3]);
  } finally { await stream.cleanup(); }
});

test('late motion encodes are acknowledged without rolling back pixels or scroll', async () => {
  const client = new EventEmitter(), acks = [], shown = [];
  client.send = async (method, params) => {
    if (method === 'Page.screencastFrameAck') acks.push(params.sessionId);
    return {};
  };
  const stream = await startScreencast(client, { width: 800, height: 600, motion: true, playback: false,
    onFrame: (data, moved) => shown.push([data, moved]) });
  function emit(data, monotonicTimestamp, scrollOffsetY = 0, sessionId = 1) {
    client.emit('Page.screencastFrame', {
      data, sessionId, metadata: { monotonicTimestamp, scrollOffsetY, timestamp: 100 - shown.length },
    });
  }
  try {
    emit('new', 10);
    emit('old', 8, 50);
    emit('also old', 9, 20);
    emit('tie', 10);
    emit('moved', 11, 10);
    emit('missing', undefined, 10);
    emit('resumed', 2, 10);
    emit('restart', 1, 10, 2);
    assert.deepEqual(shown, [['new', false], ['tie', false], ['moved', true],
      ['missing', false], ['resumed', false], ['restart', false]]);
    assert.deepEqual(acks, [1, 1, 1, 1, 1, 1, 1, 2]);
  } finally { await stream.cleanup(); }
});

test('matching screencast suffixes still require a complete frame match', async () => {
  const { client } = delayedClient(), frames = [];
  const stream = await startScreencast(client, { width: 800, height: 600, motion: true,
    onFrame: (data, moved) => frames.push([data, moved]) });
  const first = 'QUJD'.repeat(8192);
  const middle = first.slice(0, 16000) + 'A' + first.slice(16001);
  const tail = middle.slice(0, -20) + 'B' + middle.slice(-19);
  try {
    const expected = [first, middle, middle, tail, first];
    for (const [i, data] of expected.entries()) {
      client.emit('Page.screencastFrame', { data, sessionId: i, metadata: { scrollOffsetY: i >> 1 } });
    }
    assert.deepEqual(frames, expected.map((data, i) => [data, i === 2 || i === 4]));
  } finally { await stream.cleanup(); }
});

test('idle scroll survives an identical preview and an older capture in flight', async () => {
  const { client, captures } = delayedClient();
  const changes = [];
  const stream = await startScreencast(client, { width: 800, height: 600,
    onFrame: (_, moved) => changes.push(moved) });
  const preview = scrollOffsetY => client.emit('Page.screencastFrame',
    { data: 'preview', metadata: { scrollOffsetY }, sessionId: 1 });
  try {
    preview(0);
    captures[0]({ data: 'initial' });
    await delay(100);
    preview(80);
    captures[1]({ data: 'before scroll' });
    await delay(100);
    captures[2]({ data: 'after scroll' });
    await nextTurn();
    assert.deepEqual(changes, [false, false, true]);
  } finally { stream.cleanup(); }
});

function adaptivePngClient() {
  const client = new EventEmitter(), scales = [], acks = [], frames = [];
  client.setViewport = async view => { scales.push(view.renderScale); };
  client.send = async (method, opts) => {
    if (method === 'Page.screencastFrameAck') acks.push(opts.sessionId);
    return method === 'Page.captureScreenshot' ? { data: 'exact' } : {};
  };
  // A 1.5x terminal at 75% page zoom still exercises the one-pixel floor.
  const view = { width: 1280, height: 784, displayScale: 1.5, zoom: 1.125, motion: true, adaptiveResolution: true,
    onFrame(data, moved) { frames.push([data, moved]); return true; } };
  let id = 0;
  function emit(w = 1440, h = 882, size = 180) {
    const png = Buffer.alloc(size);
    png.write('89504e470d0a1a0a0000000d49484452', 'hex');
    png.writeUInt32BE(w, 16);
    png.writeUInt32BE(h, 20);
    png.writeUInt32BE(++id, 24);
    const data = png.toString('base64');
    client.emit('Page.screencastFrame', { sessionId: id, data });
    return data;
  }
  return { client, view, scales, acks, frames, emit };
}

test('page zoom alone cannot enable adaptive resolution below 1.5x terminal scale', async () => {
  for (const displayScale of [1.25, 1.375, 1.5]) {
    const { client, view, scales, emit } = adaptivePngClient();
    const stream = await startScreencast(client, { ...view, displayScale, zoom: 1.5 });
    try {
      for (let i = 0; i < 3; i++) emit(1920, 1176);
      await nextTurn();
      assert.deepEqual(scales, displayScale === 1.5 ? [0.75] : []);
    } finally { await stopScreencast(client, stream.cleanup); }
  }
});

test('PNG transitions ignore stale dimensions and restore the original view on idle', async () => {
  const { client, view, scales, acks, frames, emit } = adaptivePngClient();
  const stream = await startScreencast(client, view);
  try {
    emit(); emit(); emit();
    await nextTurn();
    emit();
    const first = emit(1280, 783, 90), second = emit(1280, 783, 90);
    assert.deepEqual(acks, [1, 2, 3, 4, 5, 6]);
    assert.equal(frames.length, 5);
    assert.deepEqual(frames.slice(-2), [[first, true], [second, false]]);
    await delay(350);
    assert.deepEqual(scales, [1 / 1.125, 1]);
    assert.deepEqual(frames.at(-1), ['exact', true]);
  } finally { await stopScreencast(client, stream.cleanup); }
});

test('input-driven motion adapts only to distinct dropped frames without playback detection', async () => {
  const { client, view, scales, emit } = adaptivePngClient();
  let dropped = false;
  const stream = await startScreencast(client, { ...view, playback: false, onFrame: () => dropped });
  try {
    for (let i = 0; i < 6; i++) emit();
    dropped = true;
    const data = emit();
    for (let i = 0; i < 3; i++) client.emit('Page.screencastFrame', { sessionId: 100 + i, data });
    emit();
    await nextTurn();
    assert.deepEqual(scales, []);
    emit();
    await nextTurn();
    assert.deepEqual(scales, [1 / view.zoom]);
  } finally { await stopScreencast(client, stream.cleanup); }
});

test('a failed PNG resize or persistent wrong size falls back to native resolution', async () => {
  for (const reject of [true, false]) {
    const { client, view, scales, frames, emit } = adaptivePngClient();
    if (reject) {
      const resize = client.setViewport;
      client.setViewport = async v => {
        await resize(v);
        if (v.renderScale !== 1) throw new Error('resize failed');
      };
    }
    const stream = await startScreencast(client, view);
    try {
      emit(); emit(); emit();
      await nextTurn();
      if (!reject) {
        emit(); emit(); emit();
        await nextTurn();
        await stream.noteMotion();
      }
      emit(); emit(); const last = emit();
      await nextTurn();
      assert.deepEqual(scales, [1 / 1.125, 1]);
      assert.equal(frames.at(-1)[0], last);
    } finally { await stopScreencast(client, stream.cleanup); }
  }
});

test('stopping during a PNG resize waits for native geometry before releasing the tab', async () => {
  const { client, view, scales, emit } = adaptivePngClient();
  let finish;
  client.setViewport = async ({ renderScale }) => {
    scales.push(renderScale);
    if (renderScale !== 1) await new Promise(resolve => { finish = resolve; });
  };
  const stream = await startScreencast(client, view);
  emit(); emit(); emit();
  await nextTurn();
  const stopped = stopScreencast(client, stream.cleanup);
  finish();
  await stopped;
  assert.deepEqual(scales, [1 / 1.125, 1]);
});

test('stopping retries the native geometry when a busy page misses the first attempt', async () => {
  const { client, view, scales, emit } = adaptivePngClient();
  let failed = false;
  client.setViewport = async ({ renderScale }, timeoutMs) => {
    assert.ok(timeoutMs <= 1000);
    scales.push(renderScale);
    if (renderScale === 1 && !failed) { failed = true; throw new Error('CDP timeout'); }
  };
  const stream = await startScreencast(client, view);
  emit(); emit(); emit();
  await nextTurn();
  await stopScreencast(client, stream.cleanup);
  assert.deepEqual(scales, [1 / 1.125, 1, 1]);
});

test('adaptive JPEG motion caps only congested high-DPI streams and restores an exact idle frame', async () => {
  const client = new EventEmitter(), starts = [], frames = [];
  client.send = async (method, opts) => {
    if (method === 'Page.startScreencast') starts.push([opts.maxWidth, opts.maxHeight]);
    return method === 'Page.captureScreenshot' ? { data: 'exact' } : {};
  };
  let id = 0, congested = false;
  const emit = size => client.emit('Page.screencastFrame', { sessionId: ++id, data: String(id).padStart(size, '0') });
  const stream = await startScreencast(client, {
    width: 800, height: 600, zoom: 2, motion: true, adaptiveResolution: true, format: 'jpeg',
    onFrame(data, moved) { frames.push([data, moved]); return congested; },
  });
  try {
    for (let i = 0; i < 10; i++) emit(100);
    await nextTurn();
    assert.deepEqual(starts, [[4096, 4096]]);
    congested = true;
    for (const size of [100, 50]) {
      for (let i = 0; i < 3; i++) emit(size);
      await nextTurn();
    }
    emit(25);
    emit(24);
    // The first frame at each new scale is full. Subsequent frames
    // are eligible for comparison with that scale's base.
    assert.deepEqual(frames.slice(-5).map(([, moved]) => moved), [true, false, false, true, false]);
    assert.deepEqual(starts.slice(1), [[1200, 900], [800, 600]]);
    await delay(350);
    assert.equal(stream.motion, false);
    assert.deepEqual(frames.at(-1), ['exact', true]);
  } finally { stream.cleanup(); }
});

test('adaptive recovery skips an ineffective intermediate cap for the rest of the burst', async t => {
  let now = Date.now(), id = 0, congested = true;
  t.mock.method(Date, 'now', () => now);
  const client = new EventEmitter(), widths = [];
  client.send = async (method, opts) => {
    if (method === 'Page.startScreencast') widths.push(opts.maxWidth);
    return {};
  };
  const stream = await startScreencast(client, { width: 800, height: 600,
    zoom: 2, format: 'jpeg', adaptiveResolution: true, motion: true, onFrame: () => congested });
  async function emit(size) {
    client.emit('Page.screencastFrame', { sessionId: ++id, data: String(id).padStart(size, '0') });
    await nextTurn();
  }
  try {
    for (const size of [100, 100, 100, 110, 50]) await emit(size);
    congested = false;
    now += 1500;
    await emit(50);
    assert.deepEqual(widths, [4096, 1200, 800, 4096]);
    congested = true;
    for (let i = 0; i < 3; i++) await emit(100);
    assert.equal(widths.at(-1), 800);
  } finally { stream.cleanup(); }
});

test('adaptive motion rejects larger encodings and leaves 1x or disabled streams alone', async () => {
  for (const [zoom, adaptiveResolution] of [[1, true], [2, false], [2, true]]) {
    const client = new EventEmitter(), widths = [];
    client.send = async (method, opts) => {
      if (method === 'Page.startScreencast') widths.push(opts.maxWidth);
      return {};
    };
    const stream = await startScreencast(client, { width: 800, height: 600,
      zoom, format: 'jpeg', adaptiveResolution, motion: true, onFrame: () => true });
    try {
      for (let i = 0; i < 15; i++) {
        client.emit('Page.screencastFrame', { sessionId: i, data: String(i).padStart(10, '0') });
        await nextTurn();
      }
      assert.deepEqual(widths, zoom === 2 && adaptiveResolution ? [4096, 1200, 800, 4096] : [4096]);
    } finally { stream.cleanup(); }
  }
});

test('moving a pane during motion requests a frame even on a static page', async () => {
  const { client, captures } = delayedClient(), frames = [];
  const stream = await startScreencast(client, { width: 800, height: 600, motion: true, onFrame: data => frames.push(data) });
  try {
    stream.redraw();
    await nextTurn();
    assert.equal(stream.motion, false);
    assert.equal(captures.length, 1);
    captures[0]({ data: 'current page' });
    await nextTurn();
    assert.deepEqual(frames, ['current page']);
  } finally { stream.cleanup(); }
});

test('stopping capture discards in-flight frames and queued refreshes', async () => {
  const { client, captures } = delayedClient();
  const frames = [];
  const capture = await startScreencast(client, { width: 800, height: 600, onFrame: f => frames.push(f) });
  await capture.forceCapture();
  capture.cleanup();
  captures[0]({ data: 'stale frame' });
  await nextTurn();
  await capture.forceCapture();
  assert.deepEqual(frames, []);
  assert.equal(captures.length, 1);
  assert.equal(client.listenerCount('Page.screencastFrame'), 0);
});

test('a page change during capture is displayed after the older frame completes', async () => {
  const { client, captures } = delayedClient();
  const frames = [];
  const capture = await startScreencast(client, { width: 800, height: 600, onFrame: f => frames.push(f) });
  try {
    client.emit('Page.screencastFrame', { data: 'changed page', sessionId: 1 });
    captures[0]({ data: 'old page' });
    await delay(60);
    assert.equal(captures.length, 2);
    captures[1]({ data: 'new page' });
    await nextTurn();
    assert.deepEqual(frames, ['old page', 'new page']);
    client.emit('Page.screencastFrame', { data: 'changed page', sessionId: 2 });
    await delay(60);
    assert.equal(captures.length, 2);
  } finally { capture.cleanup(); }
});

test('unchanged screencast frames do not start redundant screenshots', async () => {
  const client = new EventEmitter();
  let screenshots = 0;
  client.send = async method => {
    if (method === 'Page.captureScreenshot') return { data: String(++screenshots) };
    return {};
  };
  const capture = await startScreencast(client, { width: 800, height: 600, onFrame: () => {} });
  try {
    await nextTurn();
    const initial = screenshots;
    client.emit('Page.screencastFrame', { data: 'same', sessionId: 1 });
    await delay(100);
    assert.equal(screenshots, initial + 1);
    client.emit('Page.screencastFrame', { data: 'same', sessionId: 2 });
    await delay(100);
    assert.equal(screenshots, initial + 1);
    client.emit('Page.screencastFrame', { data: 'changed', sessionId: 3 });
    await delay(100);
    assert.equal(screenshots, initial + 2);
  } finally { capture.cleanup(); }
});

test('identical idle previews trigger one full resolution check without feedback', async () => {
  const client = new EventEmitter();
  const preview = () => client.emit('Page.screencastFrame', { data: 'same', sessionId: 1 });
  let count = 0;
  client.send = async method => {
    if (method !== 'Page.captureScreenshot') return {};
    if (++count >= 3) preview();
    return { data: String(count) };
  };
  const frames = [];
  const stream = await startScreencast(client, { width: 800, height: 600, onFrame: data => frames.push(data) });
  try {
    await nextTurn();
    preview();
    await delay(100);
    preview();
    preview();
    await delay(300);
    assert.deepEqual(frames, ['1', '2', '3']);
  } finally { stream.cleanup(); }
});

test('an identical preview after the capture echo is checked, however late the echo is', async () => {
  const { client, captures } = delayedClient();
  const preview = () => client.emit('Page.screencastFrame', { data: 'same', sessionId: 1 });
  const stream = await startScreencast(client, { width: 800, height: 600, onFrame() {} });
  try {
    captures[0]({ data: '0' });
    await delay(80);
    preview();
    assert.equal(captures.length, 2);
    preview(); // The echo of that capture
    preview(); // A tiny change after the picture was taken
    captures[1]({ data: '1' });
    await delay(150);
    assert.equal(captures.length, 3);
    await delay(110);
    preview(); // A slow echo of the check does not start another one
    captures[2]({ data: '2' });
    await delay(150);
    assert.equal(captures.length, 3);
  } finally { stream.cleanup(); }
});

test('a slow verification ignores its first echo after completion', async () => {
  const { client, captures } = delayedClient();
  const preview = () => client.emit('Page.screencastFrame', { data: 'same', sessionId: 1 });
  const stream = await startScreencast(client, { width: 800, height: 600, onFrame() {} });
  try {
    captures[0]({ data: 'initial' });
    await delay(90);
    preview();
    captures[1]({ data: 'first' });
    await nextTurn();
    preview();
    await delay(250);
    captures[2]({ data: 'verified' });
    await nextTurn();
    preview();
    await delay(150);
    assert.equal(captures.length, 3);
  } finally { stream.cleanup(); }
});

test('pending preview, verification and refinement timers respect a newly hidden page', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  for (const timer of ['preview', 'verify', 'refine']) {
    const client = new EventEmitter(), captures = [];
    let hidden = false;
    client.send = async (method, params) => {
      if (method !== 'Page.captureScreenshot') return {};
      captures.push(params.format);
      return { data: 'image' };
    };
    const preview = () => client.emit('Page.screencastFrame', { data: 'small', sessionId: 1 });
    const stream = await startScreencast(client, { width: 800, height: 600, format: 'jpeg',
      paused: () => hidden, onFrame() {} });
    try {
      await nextTurn();
      if (timer === 'preview') preview();
      if (timer === 'verify') {
        t.mock.timers.tick(60);
        preview();
        await nextTurn();
        preview();
      }
      const before = captures.length;
      hidden = true;
      t.mock.timers.tick(600);
      await nextTurn();
      assert.equal(captures.length, before, timer);
      hidden = false;
      await stream.redraw();
      t.mock.timers.tick(500);
      await nextTurn();
      assert.deepEqual(captures.slice(before), ['jpeg', 'png']);
    } finally { await stream.cleanup(); }
  }
});

test('a hidden motion stream is acknowledged slowly until it is shown again', async () => {
  const client = new EventEmitter(), acks = [];
  client.send = async (method, params) => { if (method === 'Page.screencastFrameAck') acks.push(params.sessionId); return {}; };
  let paused = true;
  const stream = await startScreencast(client, { width: 800, height: 600, motion: true, paused: () => paused, onFrame() {} });
  const frame = sessionId => client.emit('Page.screencastFrame', { data: 'frame ' + sessionId, sessionId });
  try {
    frame(1);
    await delay(100);
    assert.deepEqual(acks, []);
    await delay(200);
    assert.deepEqual(acks, [1]);
    frame(2);
    paused = false;
    stream.noteMotion();
    assert.deepEqual(acks, [1, 2]);
    frame(3);
    assert.deepEqual(acks, [1, 2, 3]);
  } finally { stream.cleanup(); }
});

test('a hidden animation stops and resumes on input, exact redraw or timer', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  const client = new EventEmitter(), acks = [], shown = [], streams = [];
  let paused = true, captures = 0;
  client.send = async (method, params) => {
    if (method === 'Page.startScreencast') streams.push(params.format);
    if (method === 'Page.stopScreencast') streams.push('stop');
    if (method === 'Page.screencastFrameAck') acks.push(params.sessionId);
    if (method === 'Page.captureScreenshot') return { data: 'exact' + ++captures };
    return {};
  };
  const stream = await startScreencast(client, {
    width: 800, height: 600, motion: true, paused: () => paused, onFrame: data => shown.push(data),
  });
  async function burst(sessionId) {
    for (let i = 0; i < 3; i++) client.emit('Page.screencastFrame', { data: 'frame' + i, sessionId });
    t.mock.timers.tick(250);
    t.mock.timers.tick(250);
    await nextTurn();
  }
  try {
    await burst(1);
    assert.deepEqual(acks, []);
    assert.deepEqual(streams, ['png', 'stop']);
    paused = false;
    await stream.noteMotion();
    assert.deepEqual(acks, []);
    assert.deepEqual(streams.splice(0), ['png', 'stop', 'png']);
    paused = true;
    await burst(2);
    t.mock.timers.tick(1500);
    await nextTurn();
    assert.equal(stream.motion, false);
    assert.equal(captures, 0);
    assert.deepEqual(streams, ['stop']);
    assert.deepEqual(shown, []);
    paused = false;
    await stream.redraw();
    assert.deepEqual(shown, ['exact1']);
    assert.deepEqual(streams.splice(0), ['stop', 'jpeg']);
    paused = true;
    await burst(3);
    paused = false;
    t.mock.timers.tick(250);
    await nextTurn();
    assert.deepEqual(streams.splice(0), ['stop', 'jpeg']);
    assert.deepEqual(acks, []);
    paused = true;
    await burst(4);
  } finally { await stream.cleanup(); }
  paused = false;
  t.mock.timers.tick(1000);
  await nextTurn();
  assert.deepEqual(streams, ['stop']);
  assert.deepEqual(acks, []);
});

test('resuming during a failed suspension retries the stop before restarting', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  const client = new EventEmitter(), log = [];
  let paused = true, rejectStop, acks = 0;
  client.send = async method => {
    if (method === 'Page.screencastFrameAck') acks++;
    if (method === 'Page.startScreencast') log.push('start');
    if (method === 'Page.stopScreencast') {
      log.push('stop');
      if (!rejectStop) return new Promise((_, reject) => { rejectStop = reject; });
    }
    return {};
  };
  const stream = await startScreencast(client, {
    width: 800, height: 600, motion: true, paused: () => paused, onFrame() {},
  });
  try {
    for (let i = 0; i < 3; i++) client.emit('Page.screencastFrame', { data: 'busy', sessionId: 1 });
    t.mock.timers.tick(250);
    await nextTurn();
    paused = false;
    const resumed = stream.noteMotion();
    assert.deepEqual(log, ['start', 'stop']);
    assert.equal(acks, 3);
    rejectStop(new Error('interrupted'));
    await resumed;
    assert.deepEqual(log, ['start', 'stop', 'stop', 'start']);
  } finally { await stream.cleanup(); }
});

test('a failed screenshot does not suppress the next identical change notification', async () => {
  const client = new EventEmitter(), frames = [];
  let screenshots = 0;
  client.send = async method => {
    if (method !== 'Page.captureScreenshot') return {};
    if (++screenshots === 2) throw new Error('Capture interrupted');
    if (screenshots === 3) return { data: '' };
    return { data: String(screenshots) };
  };
  const stream = await startScreencast(client, { width: 800, height: 600, onFrame: f => frames.push(f) });
  try {
    for (const sessionId of [1, 2, 3]) {
      await delay(80);
      client.emit('Page.screencastFrame', { data: 'changed', sessionId });
    }
    await nextTurn();
    assert.deepEqual(frames, ['1', '4']);
  } finally { stream.cleanup(); }
});

test('motion mode shows stream frames only and drops captures from before it', async () => {
  const client = new EventEmitter();
  const captures = [], casts = [], log = [];
  client.send = async (method, params) => {
    if (method === 'Page.startScreencast') casts.push(params);
    if (method === 'Page.screencastFrameAck') log.push(`ack ${params.sessionId}`);
    if (method !== 'Page.captureScreenshot') return {};
    return new Promise(resolve => captures.push(resolve));
  };
  const capture = await startScreencast(client, { width: 800, height: 600, onFrame: f => log.push(f) });
  try {
    // The first detection frame after motion can match the last one before it.
    client.emit('Page.screencastFrame', { data: 'detect', sessionId: 5 });
    // The startup capture is in flight when scrolling starts
    capture.noteMotion();
    // A detection frame arriving during the switch is never shown
    client.emit('Page.screencastFrame', { data: 'old jpeg', sessionId: 6 });
    await delay(5);
    assert.equal(casts.at(-1).format, 'png');
    assert.deepEqual(casts.map(opts => opts.sendLastFrame), [true, true]);
    assert.ok(casts.at(-1).maxWidth > 800 * 4, 'motion frames keep native resolution');
    captures[0]({ data: 'stale capture' });
    await nextTurn();
    client.emit('Page.screencastFrame', { data: 'cast 1', sessionId: 7 });
    await nextTurn();
    assert.deepEqual(log, ['ack 5', 'ack 6', 'cast 1', 'ack 7'], 'old stream dropped, shown before ack, stale capture dropped');
    void capture.forceCapture();
    await nextTurn();
    assert.equal(captures.length, 1, 'no captures during motion');

    // Motion ends: once the detection stream runs, one exact capture is shown
    await delay(2100);
    assert.equal(casts.at(-1).format, 'jpeg');
    assert.equal(captures.length, 2);
    captures[1]({ data: 'exact frame' });
    await nextTurn();
    assert.equal(log.at(-1), 'exact frame');
    // The first detection frame may show a later state: it is not skipped
    client.emit('Page.screencastFrame', { data: 'detect', sessionId: 8 });
    await delay(80);
    assert.equal(captures.length, 3);
  } finally { capture.cleanup(); }
});

test('a motion stream start rejected during a navigation commit is retried', async () => {
  const client = new EventEmitter();
  const starts = [];
  let reject = 2;
  client.send = async (method, params) => {
    if (method === 'Page.startScreencast') {
      starts.push(params);
      if (params.maxWidth === 4096 && reject-- > 0) throw new Error('Not attached to an active page');
    }
    return {};
  };
  const frames = [];
  const capture = await startScreencast(client, { width: 800, height: 600, onFrame: f => frames.push(f) });
  try {
    await capture.noteMotion();
    assert.equal(starts.filter(p => p.maxWidth === 4096).length, 3);
    client.emit('Page.screencastFrame', { data: 'new page', sessionId: 1 });
    assert.deepEqual(frames, ['new page']);
  } finally { capture.cleanup(); }
});

test('stopping a stream drains its in-flight switch before starting a replacement', async () => {
  const client = new EventEmitter(), calls = [];
  let resume;
  client.send = async method => {
    calls.push(method);
    if (method === 'Page.startScreencast' && calls.filter(m => m === method).length === 2)
      await new Promise(resolve => { resume = resolve; });
    return { data: 'frame' };
  };
  const view = { width: 800, height: 600, onFrame() {} };
  const old = await startScreencast(client, view);
  old.noteMotion();
  await nextTurn();
  const replacement = stopScreencast(client, old.cleanup).then(() => startScreencast(client, { ...view, motion: true }));
  await nextTurn();
  assert.equal(calls.filter(m => m === 'Page.startScreencast').length, 2);
  resume();
  const stream = await replacement;
  assert.equal(calls.at(-1), 'Page.startScreencast');
  await stopScreencast(client, stream.cleanup);
});

test('an exhausted stream switch retries while still in the same mode', async () => {
  const client = new EventEmitter();
  let attempts = 0;
  client.send = async (method, params) => {
    if (method === 'Page.startScreencast' && params.maxWidth === 4096 && ++attempts <= 21) throw Error('busy');
    return { data: 'frame' };
  };
  const stream = await startScreencast(client, { width: 800, height: 600, onFrame() {} });
  try {
    await stream.noteMotion();
    assert.equal(attempts, 21);
    await delay(650);
    assert.equal(attempts, 22);
  } finally { await stopScreencast(client, stream.cleanup); }
});

test('a finished download takes its suggested name without replacing an existing file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-download-'));
  try {
    await writeFile(join(dir, 'report.pdf'), 'old');
    await writeFile(join(dir, 'guid-1'), 'new');
    await writeFile(join(dir, 'guid-2'), 'odd');
    assert.equal(await saveDownload('guid-1', 'report.pdf', dir), 'report (1).pdf');
    assert.equal(await saveDownload('guid-2', '../.hidden\x01', dir), 'hidden_');
    assert.deepEqual((await readdir(dir)).sort(), ['hidden_', 'report (1).pdf', 'report.pdf']);
    assert.equal(await readFile(join(dir, 'report.pdf'), 'utf8'), 'old');
    assert.equal(await readFile(join(dir, 'report (1).pdf'), 'utf8'), 'new');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a numbered download still fits the filename limit', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-download-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const name = 'a'.repeat(251) + '.pdf';
  await writeFile(join(dir, name), 'old');
  await writeFile(join(dir, 'guid'), 'new');
  const result = await saveDownload('guid', name, dir);
  assert.equal(result, 'a'.repeat(247) + ' (1).pdf');
  assert.equal(await readFile(join(dir, name), 'utf8'), 'old');
  assert.equal(await readFile(join(dir, result), 'utf8'), 'new');
  await writeFile(join(dir, 'guid2'), 'more');
  const unicode = await saveDownload('guid2', '資料'.repeat(150) + '.txt', dir);
  assert.equal(unicode, '資料'.repeat(41) + '資.txt');
});

test('each tab close restores the download policy even after an earlier restore failed', async () => {
  const control = new EventEmitter();
  const calls = [], errors = [];
  const failure = new Error('interrupted');
  control.send = async (method, params) => {
    calls.push({ method, params });
    if (calls.length === 2) throw failure;
  };
  await trackDownloads(control, { dir: '/downloads', reportError: err => errors.push(err) });
  control.emit('Target.targetDestroyed', { targetId: 'first' });
  await nextTurn();
  assert.deepEqual(errors, [failure]);
  control.emit('Target.targetDestroyed', { targetId: 'second' });
  await nextTurn();
  assert.deepEqual(calls, Array(3).fill({
    method: 'Browser.setDownloadBehavior',
    params: { behavior: 'allowAndName', downloadPath: '/downloads', eventsEnabled: true },
  }));
  assert.deepEqual(errors, [failure]);
});

test('PNG playback starts at native resolution regardless of adaptive resolution', async () => {
  for (const adaptiveResolution of [false, true]) {
    const { client, view, frames, scales, emit } = adaptivePngClient();
    const stream = await startScreencast(client, { ...view, motion: false, adaptiveResolution });
    try {
      await nextTurn();
      assert.deepEqual(frames.splice(0), [['exact', false]]);
      for (let i = 0; i < 5; i++) emit(320, 196);
      assert.equal(stream.motion, false);
      emit(320, 196);
      await nextTurn();
      assert.equal(stream.motion, true);
      assert.deepEqual(frames, [], 'never show detection previews');
      // The sender reports a displaced frame on every write.
      const native = [emit(), emit(), emit()];
      await nextTurn();
      assert.deepEqual(frames.map(([data]) => data), native);
      assert.deepEqual(scales, adaptiveResolution ? [1 / view.zoom] : []);
    } finally { stream.cleanup(); }
  }
});

test('late playback frames get one more pause check after input', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  for (const continues of [false, true]) {
    const { client, captures } = delayedClient();
    const stream = await startScreencast(client, { width: 800, height: 600, motion: true, onFrame() {} });
    const tick = ms => t.mock.timers.tick(ms);
    const play = n => {
      for (let i = 0; i < n; i++) {
        tick(40);
        client.emit('Page.screencastFrame', { data: String(Date.now()), sessionId: 1 });
      }
    };
    try {
      play(6);
      stream.noteMotion();
      play(6);
      tick(10);
      assert.equal(stream.motion, true);
      if (continues) play(6);
      tick(continues ? 10 : 250);
      await nextTurn();
      assert.equal(stream.motion, continues);
      assert.equal(captures.length, continues ? 0 : 1);
      if (continues) {
        tick(500);
        assert.equal(stream.motion, true);
      } else {
        captures[0]({ data: 'settled' });
        await nextTurn();
      }
    } finally { await stream.cleanup(); }
  }
});

test('input that stops playback checks the final paint without interrupting active frames', async t => {
  enableTimers(t.mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  const { client, captures } = delayedClient();
  const frames = [];
  const stream = await startScreencast(client, {
    width: 800, height: 600, motion: true, onFrame: data => frames.push(data),
  });
  const emit = data => client.emit('Page.screencastFrame', { data, sessionId: 1 });
  const tick = ms => t.mock.timers.tick(ms);
  try {
    for (let i = 0; i < 6; i++) {
      tick(40);
      emit('frame' + i);
    }
    stream.noteMotion();
    for (let i = 6; i < 14; i++) {
      tick(40);
      emit('frame' + i);
    }
    assert.equal(stream.motion, true);
    assert.equal(captures.length, 0);

    stream.noteMotion();
    tick(20);
    emit('in flight');
    tick(200);
    emit('in flight');
    tick(30);
    await nextTurn();
    assert.equal(stream.motion, false);
    assert.equal(captures.length, 1);
    captures[0]({ data: 'paused' });
    await nextTurn();
    assert.equal(frames.at(-1), 'paused');
  } finally { await stream.cleanup(); }
});

test('sustained JPEG changes enter direct streaming and a paused video returns to capture', async () => {
  const { client, captures } = delayedClient();
  const frames = [];
  const stream = await startScreencast(client, { width: 800, height: 600, format: 'jpeg', onFrame: f => frames.push(f) });
  const emit = data => client.emit('Page.screencastFrame', { data, sessionId: 1 });
  try {
    for (let i = 0; i < 10; i++) emit('static');
    assert.equal(stream.motion, false);
    for (let i = 0; i < 8; i++) emit('preview' + i);
    await nextTurn();
    assert.equal(stream.motion, true);
    captures[0]({ data: 'stale' });
    await nextTurn();
    emit('full');
    assert.deepEqual(frames, ['full']);
    await delay(2100);
    assert.equal(stream.motion, false);
    assert.equal(captures.length, 2);
  } finally { stream.cleanup(); }
});

test('fullscreen repairs use the widget size once per change and acknowledge stale frames', async t => {
  const client = new EventEmitter();
  const sizes = [], frames = [], acks = [];
  client.visibleSize = { width: 960, height: 720 };
  client.send = async (method, params) => {
    if (method === 'Emulation.setVisibleSize') sizes.push(params);
    if (method === 'Page.screencastFrameAck') acks.push(params.sessionId);
  };
  const stream = await startScreencast(client, { width: 800, height: 600, motion: true,
    onFrame: frame => frames.push(frame) });
  t.after(stream.cleanup);
  for (const [sessionId, deviceWidth] of [960.4, 640, 640, 960, 640, 960].entries()) {
    client.emit('Page.screencastFrame', { sessionId, metadata: { deviceWidth, deviceHeight: 720 }, data: String(sessionId) });
  }
  assert.deepEqual(sizes, [client.visibleSize, client.visibleSize]);
  assert.deepEqual(acks, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(frames, ['0', '3', '5']);
  const stale = { sessionId: 6, metadata: { deviceWidth: 640, deviceHeight: 720 }, data: 'fallback' };
  client.emit('Page.screencastFrame', stale);
  await nextTurn();
  client.emit('Page.screencastFrame', { ...stale, sessionId: 7 });
  assert.equal(sizes.length, 3);
  assert.deepEqual(frames, ['0', '3', '5', 'fallback']);
});
