import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { setupPage } from '../lib/browser.js';
import { CDPClient } from '../lib/cdp.js';

async function connection(t) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const connected = once(server, 'connection');
  const client = new CDPClient();
  await client.connect(`ws://127.0.0.1:${server.address().port}`);
  const [socket] = await connected;
  t.after(() => { client.close(); socket.terminate(); server.close(); });
  const commands = [];
  socket.on('message', data => commands.push(JSON.parse(data)));
  return { client, socket, commands };
}

test('pointer input and resizing wait for capture while frame acknowledgments proceed', async t => {
  const { client, socket, commands } = await connection(t);
  const received = once(socket, 'message');
  const capture = client.send('Page.captureScreenshot');
  await received;
  const pointer = client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 10, y: 20 });
  const resize = client.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600 });
  const ackReceived = once(socket, 'message');
  const ack = client.send('Page.screencastFrameAck', { sessionId: 1 });
  await ackReceived;
  assert.deepEqual(commands.map(c => c.method), ['Page.captureScreenshot', 'Page.screencastFrameAck']);
  socket.send(JSON.stringify({ id: commands[1].id, result: {} }));
  await ack;
  let next = once(socket, 'message');
  socket.send(JSON.stringify({ id: commands[0].id, result: { data: 'frame' } }));
  await capture;
  await next;
  assert.equal(commands[2].method, 'Input.dispatchMouseEvent');
  next = once(socket, 'message');
  socket.send(JSON.stringify({ id: commands[2].id, result: {} }));
  await pointer;
  await next;
  assert.equal(commands[3].method, 'Emulation.setDeviceMetricsOverride');
  socket.send(JSON.stringify({ id: commands[3].id, result: {} }));
  await resize;
});

test('a failed or lost capture response does not permanently block the input queue', async t => {
  const { client, socket, commands } = await connection(t);
  await assert.rejects(client.send('Page.captureScreenshot', {}, 30), /CDP timeout/);
  assert.equal(commands.length, 1);
  const next = once(socket, 'message');
  const pointer = client.send('Input.dispatchMouseEvent', {});
  await next;
  // A late reply for the timed-out screenshot must not consume the input reply.
  socket.send(JSON.stringify({ id: commands[0].id, result: { data: 'late frame' } }));
  socket.send(JSON.stringify({ id: commands[1].id, result: {} }));
  await pointer;
});

test('navigation abandons old screenshots and restores metrics before queued input', async t => {
  const { client, socket, commands } = await connection(t);
  let next = once(socket, 'message');
  const metrics = client.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2 });
  await next;
  socket.send(JSON.stringify({ id: commands[0].id, result: {} }));
  await metrics;
  next = once(socket, 'message');
  const capture = assert.rejects(client.send('Page.captureScreenshot'), /Navigation interrupted/);
  await next;
  const staleQueuedCapture = assert.rejects(client.send('Page.captureScreenshot'), /Navigation interrupted/);
  const pointer = client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 200, y: 150 });
  next = once(socket, 'message');
  socket.send(JSON.stringify({ method: 'Page.frameNavigated', params: { frame: { id: 'main', url: 'http://localhost/new' } } }));
  await next;
  await capture;
  assert.equal(commands.length, 3);
  assert.equal(commands[2].method, 'Emulation.setDeviceMetricsOverride');
  assert.deepEqual(commands[2].params, commands[0].params);
  next = once(socket, 'message');
  socket.send(JSON.stringify({ id: commands[2].id, result: {} }));
  await staleQueuedCapture;
  await next;
  assert.equal(commands[3].method, 'Input.dispatchMouseEvent');
  socket.send(JSON.stringify({ id: commands[3].id, result: {} }));
  await pointer;
});

test('only a top-level document.open interrupts a pending capture', async t => {
  const { client, socket } = await connection(t);
  const sent = once(socket, 'message');
  const capture = assert.rejects(client.send('Page.captureScreenshot'), /Navigation interrupted/);
  await sent;
  const opened = once(client, 'Page.documentOpened');
  socket.send(JSON.stringify({ method: 'Page.documentOpened', params: { frame: { parentId: 'main' } } }));
  await opened;
  const epoch = client._captureEpoch;
  socket.send(JSON.stringify({ method: 'Page.documentOpened', params: { frame: { id: 'main' } } }));
  await capture;
  assert.equal(client._captureEpoch, epoch + 1);
});

test('closing a parent CDP client rejects pending child session commands immediately', async t => {
  const { client, socket } = await connection(t);
  const child = client.session('session-1');
  const received = once(socket, 'message');
  const pending = child.send('Page.enable', {}, 5000);
  await received;
  client.close();
  await assert.rejects(pending, /Connection closed/);
});

test('a failing page connection callback releases the newly opened socket', { timeout: 3000 }, async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const socket of server.clients) socket.terminate();
    server.close();
  });
  await once(server, 'listening');
  for (const onConnect of [
    () => { throw new Error('setup failed'); },
    async () => { throw new Error('setup failed'); },
  ]) {
    const connected = once(server, 'connection');
    await assert.rejects(setupPage({ port: server.address().port, version: 'Chrome/123' }, {
      width: 800, height: 600, targetId: 'page', onConnect,
    }), /setup failed/);
    const [socket] = await connected;
    if (socket.readyState !== socket.CLOSED) await once(socket, 'close');
  }
});

test('large CDP base64 frame fast-path preserves payloads and UTF-8 IO.read text', async t => {
  const { client, socket, commands } = await connection(t);
  const bigBase64 = 'QUJDRA'.repeat(20000);
  const frameReceived = once(client, 'Page.screencastFrame');
  socket.send(Buffer.from(JSON.stringify({ method: 'Page.screencastFrame', params: { data: bigBase64, sessionId: 7, metadata: { deviceWidth: 800 } } })));
  const [frame] = await frameReceived;
  assert.equal(frame.data, bigBase64);
  assert.equal(frame.sessionId, 7);

  let next = once(socket, 'message');
  const shot = client.send('Page.captureScreenshot');
  await next;
  socket.send(Buffer.from(JSON.stringify({ id: commands[0].id, result: { data: bigBase64 } })));
  assert.equal((await shot).data, bigBase64);

  next = once(socket, 'message');
  const io = client.send('IO.read', { handle: '1' });
  await next;
  const utf8Text = '日本語テスト'.repeat(15000);
  socket.send(Buffer.from(JSON.stringify({ id: commands[1].id, result: { data: utf8Text, eof: true, base64Encoded: false } })));
  assert.equal((await io).data, utf8Text);
});

test('medium screencast frames preserve plain and JSON-escaped data', async t => {
  const { client, socket } = await connection(t);
  const data = 'QUJD'.repeat(3000) + '/w==';
  for (const escaped of [false, true]) {
    const received = once(client, 'Page.screencastFrame');
    const message = JSON.stringify({ method: 'Page.screencastFrame', params: { data, sessionId: 3 } });
    socket.send(escaped ? message.replace('/', '\\/') : message);
    assert.deepEqual((await received)[0], { data, sessionId: 3 });
  }
});

test('render scale preserves CSS metrics and maps mouse and touch to the current widget', async () => {
  const client = new CDPClient();
  const sent = [];
  client.sendRaw = async (method, params) => { sent.push([method, params]); return {}; };
  const view = { width: 800, height: 600, zoom: 2, nativeScale: 1.25 };
  const wheel = { type: 'mouseWheel', x: 100, y: 50, deltaY: 40 };
  for (const renderScale of [0.5, 1]) {
    const factor = renderScale * 1.6;
    const point = { x: 100 * factor, y: 50 * factor };
    await Promise.all([
      client.setViewport({ ...view, renderScale }),
      client.send('Input.dispatchMouseEvent', wheel),
      client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 50 }] }),
    ]);
    assert.deepEqual(sent.splice(0), [
      ['Emulation.setDeviceMetricsOverride', {
        width: 800, height: 600, deviceScaleFactor: 2, mobile: false, scale: factor,
        dontSetVisibleSize: true, screenWidth: 800, screenHeight: 600,
      }],
      ['Emulation.setVisibleSize', { width: 800 * factor, height: 600 * factor }],
      ['Input.dispatchMouseEvent', { ...wheel, ...point }],
      ['Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }],
    ]);
  }
});

test('large messages share a receive buffer without mixing sizes, fragments or neighbors', async t => {
  const { client, socket } = await connection(t);
  const buffers = [], received = [];
  client._ws.prependListener('message', data => buffers.push(data.buffer));
  // Different sizes, a message in fragments and one above the shared limit.
  const sizes = [300_000, 20, 5_000_000, 299_999, 2_000_000, 33 * 1024 * 1024, 400_000];
  const frames = sizes.map((size, i) => String.fromCharCode(65 + i).repeat(size));
  const done = new Promise(resolve => client.on('Page.screencastFrame', ({ data }) => {
    received.push(data);
    if (received.length === frames.length) resolve();
  }));
  for (const [i, data] of frames.entries()) {
    const message = JSON.stringify({ method: 'Page.screencastFrame', params: { data, sessionId: i } });
    if (i === 4) {
      socket.send(message.slice(0, 1_000_000), { fin: false });
      socket.send(message.slice(1_000_000));
    } else socket.send(message);
  }
  await done;
  assert.ok(received.every((data, i) => data === frames[i]));
  // A ws update that changes its receiver must not silently disable reuse.
  assert.equal(buffers[2], buffers[3]);
  assert.equal(buffers[2], buffers[6]);
});

test('a screenshot over 100 MiB keeps the connection and is not retained by the input queue', async t => {
  const { client, socket, commands } = await connection(t);
  const next = once(socket, 'message');
  const shot = client.send('Page.captureScreenshot');
  await next;
  const size = 101 * 1024 * 1024;
  socket.send(Buffer.concat([Buffer.from(`{"id":${commands[0].id},"result":{"data":"`), Buffer.alloc(size, 65), Buffer.from('"}}')]), { binary: false });
  assert.equal((await shot).data.length, size);
  assert.equal(await client._viewportQueue, undefined);
});
