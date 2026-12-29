import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { startMedia, createMjpegParser } from '../lib/media.js';
import { launchChrome } from '../lib/chrome.js';
import { setupPage } from '../lib/browser.js';
import { loadConfig } from '../lib/config.js';

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail('Timed out waiting for media state');
}

// Replace every device probe and capture process; never open real camera/mic devices.
async function fixture(t, { ignoreTerm = false, listAudio = false, crash = '' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'casty-media-test-'));
  const bin = join(dir, 'bin');
  const log = join(dir, 'capture.log');
  await mkdir(bin);
  await writeFile(log, '');
  await writeFile(join(bin, 'ffmpeg'), `#!${process.execPath}
const { appendFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('-version')) process.exit(0);
if (args.includes('-list_devices')) {
  appendFileSync(${JSON.stringify(join(dir, 'probes'))}, 'list\\n');
  if (!${listAudio} && !require('node:fs').existsSync(${JSON.stringify(join(dir, 'plugged-in'))})) process.exit(1);
  console.error('AVFoundation video devices:\\nAVFoundation audio devices:\\n[0] Offline phone\\n[1] Built-in microphone');
  process.exit(1);
}
if (!args.includes('pipe:1')) process.exit(1);
writeFileSync(${JSON.stringify(join(dir, 'capture-args.json'))}, JSON.stringify(args));
const log = ${JSON.stringify(log)};
appendFileSync(log, 'start ' + process.pid + '\\n');
// crash=always: device never opens; crash=once: first capture dies after output
const crashMarker = ${JSON.stringify(join(dir, 'crashed'))};
if (${JSON.stringify(crash)} === 'always') process.exit(1);
if (${JSON.stringify(crash)} === 'once' && !require('node:fs').existsSync(crashMarker)) {
  writeFileSync(crashMarker, '');
  setTimeout(() => process.exit(1), 250);
}
process.on('SIGTERM', () => {
  if (${ignoreTerm}) return;
  appendFileSync(log, 'stop ' + process.pid + '\\n');
  process.exit(0);
});
process.stdout.on('error', () => {});
const pcm = Buffer.alloc(9600);
for (let i = 0; i < 4800; i++) pcm.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / 48000) * 16000), i * 2);
setInterval(() => process.stdout.write(args.includes('mjpeg') ? Buffer.from([255,216,255,217]) : pcm), 100);
`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = bin + delimiter + oldPath;
  const sockets = [];
  const relays = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    await Promise.all(relays.map(media => media.cleanup()));
    await until(async () => {
      const entries = (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean);
      return entries.filter(s => s.startsWith('start ')).every(s => !isRunning(Number(s.split(' ')[1])));
    });
    process.env.PATH = oldPath;
    await rm(dir, { recursive: true, force: true });
  });
  async function start(config = { audioDevice: 'test-input', videoDevice: { idx: null } }, onActivity) {
    const media = await startMedia(config, onActivity);
    relays.push(media);
    media.token = media.createTab(() => true).navigate('https://meeting.example');
    return media;
  }
  function connect(media, path, origin = 'https://meeting.example') {
    const ws = new WebSocket(`ws://127.0.0.1:${media.port}${path}`, { origin });
    sockets.push(ws);
    return ws;
  }
  async function counts() {
    const entries = (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean);
    return {
      starts: entries.filter(s => s.startsWith('start ')).length,
      stops: entries.filter(s => s.startsWith('stop ')).length,
    };
  }
  return { start, connect, counts, dir, log };
}

function isRunning(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

test('macOS selects the default audio device instead of the first enumerated microphone', { skip: process.platform !== 'darwin', timeout: 10000 }, async t => {
  const f = await fixture(t, { listAudio: true });
  const media = await f.start({ videoDevice: { idx: null } });
  const ws = f.connect(media, `/${media.token}/audio`);
  await once(ws, 'message');
  const args = JSON.parse(await readFile(join(f.dir, 'capture-args.json'), 'utf8'));
  assert.equal(args[args.indexOf('-i') + 1], ':default');
  ws.close();
});

test('concurrent microphone requests share discovery and retry after a missing device', { skip: process.platform !== 'darwin' }, async t => {
  const f = await fixture(t);
  const media = await f.start({}), origin = 'https://meeting.example';
  const token = media.createTab(() => true).navigate(origin);
  await Promise.all([media.token, token].map(async value => {
    const ws = f.connect(media, '/' + value + '/audio');
    await assert.rejects(once(ws, 'open'), /403/);
  }));
  const probes = () => readFile(join(f.dir, 'probes'), 'utf8');
  assert.equal(await probes(), 'list\n');
  await writeFile(join(f.dir, 'plugged-in'), '');
  const ws = f.connect(media, '/' + token + '/audio');
  await once(ws, 'message');
  assert.equal(await probes(), 'list\nlist\n');
  ws.close();
});

test('camera output uses a single MJPEG encoder thread and preserves the video packet header', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const media = await f.start({ videoDevice: { idx: 'test-video', fps: 30 } });
  const ws = f.connect(media, `/${media.token}/video`);
  const [data] = await once(ws, 'message');
  assert.deepEqual(data, Buffer.from([1, 0xff, 0xd8, 0xff, 0xd9]));
  const args = JSON.parse(await readFile(join(f.dir, 'capture-args.json'), 'utf8'));
  const threads = args.indexOf('-threads:v');
  assert.ok(threads > args.indexOf('-i') && threads < args.indexOf('pipe:1'));
  assert.equal(args[threads + 1], '1');
  ws.close();
});

test('stopping capture terminates an unresponsive device process', { timeout: 10000 }, async t => {
  const f = await fixture(t, { ignoreTerm: true });
  const media = await f.start();
  const ws = f.connect(media, `/${media.token}/audio`);
  await once(ws, 'message');
  const pid = Number((await readFile(f.log, 'utf8')).trim().split(' ')[1]);
  assert.ok(isRunning(pid));
  ws.close();
  await until(() => !isRunning(pid));
});

for (const disconnectFirst of [false, true]) {
  test(`cleanup waits for capture before process exit (disconnected=${disconnectFirst})`, { timeout: 10000 }, async t => {
    const f = await fixture(t, { ignoreTerm: true });
    const source = `
      import { startMedia } from ${JSON.stringify(new URL('../lib/media.js', import.meta.url).href)};
      import WebSocket from ${JSON.stringify(pathToFileURL(createRequire(import.meta.url).resolve('ws')).href)};
      import { once } from 'node:events';
      const media = await startMedia({ audioDevice: 'test-input', videoDevice: { idx: null } });
      const token = media.createTab(() => true).navigate('https://meeting.example');
      const ws = new WebSocket('ws://127.0.0.1:' + media.port + '/' + token + '/audio', { origin: 'https://meeting.example' });
      await once(ws, 'message');
      if (${disconnectFirst}) {
        ws.close();
        await once(ws, 'close');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      await media.cleanup();
      process.exit(0);
    `;
    const parent = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: 'ignore' });
    const timer = setTimeout(() => parent.kill('SIGKILL'), 5000);
    let pid;
    try {
      const [code] = await once(parent, 'exit');
      clearTimeout(timer);
      assert.equal(code, 0);
      pid = Number((await readFile(f.log, 'utf8')).trim().split(' ')[1]);
      assert.equal(isRunning(pid), false, 'Capture must exit before its parent');
    } finally {
      clearTimeout(timer);
      if (pid && isRunning(pid)) process.kill(pid, 'SIGKILL');
    }
  });
}

test('media relay authenticates before starting capture and rotates session tokens', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const first = await f.start();
  const second = await f.start();
  assert.match(first.token, /^[0-9a-f]{32}$/);
  assert.notEqual(first.token, second.token);
  for (const path of ['/', '/incorrect', `/${first.token}?extra=1`, `/${first.token}/`, `/${second.token}`]) {
    await assert.rejects(once(f.connect(first, path), 'open'), /Unexpected server response: 403/);
  }
  await assert.rejects(once(f.connect(first, `/${first.token}/audio`, 'https://different.example'), 'open'), /403/);
  assert.deepEqual(await f.counts(), { starts: 0, stops: 0 });
  const ws = f.connect(first, `/${first.token}/audio`);
  const [data] = await once(ws, 'message');
  assert.equal(data[0], 2);
  assert.equal(data.length, 3841);
  const other = f.connect(first, `/${first.token}/audio`);
  await once(other, 'message');
  ws.close();
  await once(ws, 'close');
  assert.equal((await f.counts()).stops, 0);
  other.close();
  await until(async () => (await f.counts()).stops === 1);
});

test('pending approval and document credentials expire on navigation', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const media = await f.start();
  const origin = 'https://meeting.example';
  let decide;
  const tab = media.createTab(() => new Promise(resolve => { decide = resolve; }));
  assert.equal(tab.navigate('http://meeting.example'), undefined);
  const first = tab.navigate(origin);
  const opening = once(f.connect(media, `/${first}/audio`), 'open');
  const refused = assert.rejects(opening, /403/);
  await until(() => !!decide);
  const second = tab.navigate(origin);
  assert.notEqual(first, second);
  await refused;
  decide(true);
  await assert.rejects(once(f.connect(media, `/${first}/audio`), 'open'), /403/);
  tab.close();
  await assert.rejects(once(f.connect(media, `/${second}/audio`), 'open'), /403/);
  assert.deepEqual(await f.counts(), { starts: 0, stops: 0 });
});

test('cleanup rejects a pending media handshake without waiting for permission', { timeout: 3000 }, async t => {
  const f = await fixture(t);
  const media = await f.start();
  let decide;
  const tab = media.createTab(() => new Promise(resolve => { decide = resolve; }));
  const token = tab.navigate('https://meeting.example');
  const refused = assert.rejects(once(f.connect(media, `/${token}/audio`), 'open'), /403/);
  await until(() => !!decide);
  await media.cleanup();
  await refused;
  decide(true);
  assert.deepEqual(await f.counts(), { starts: 0, stops: 0 });
});

test('a capture process that dies mid-session is restarted', { timeout: 10000 }, async t => {
  const f = await fixture(t, { crash: 'once' });
  const media = await f.start();
  const ws = f.connect(media, `/${media.token}/audio`);
  await once(ws, 'message');
  await until(async () => (await f.counts()).starts === 2);
  // Data keeps flowing from the replacement process
  const [data] = await once(ws, 'message');
  assert.equal(data[0], 2);
  ws.close();
});

test('a capture device that keeps failing ends the page media session', { timeout: 10000 }, async t => {
  const f = await fixture(t, { crash: 'always' });
  const media = await f.start();
  const ws = f.connect(media, `/${media.token}/audio`);
  await once(ws, 'open');
  await once(ws, 'close'); // Server gives up after its restart budget
  assert.equal((await f.counts()).starts, 4); // First attempt + 3 restarts
});

const headlessShellPath = process.env.CASTY_TEST_HEADLESS_SHELL;
test('page media lifecycle releases capture and supports restarting', { skip: !headlessShellPath, timeout: 30000 }, async t => {
  const f = await fixture(t);
  let activeDevices = [];
  const media = await f.start({ audioDevice: 'test-input', videoDevice: 'test-video' }, kinds => { activeDevices = kinds; });
  const server = createServer((req, res) => res.end('<!doctype html><title>Media regression</title>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = loadConfig();
  const previousMedia = config.media;
  config.media = true;
  const profile = await mkdtemp(join(tmpdir(), 'casty-media-profile-'));
  let browser, client;
  t.after(async () => {
    config.media = previousMedia;
    if (browser) {
      const exited = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
      if (client) {
        await client.send('Browser.close').catch(() => {});
        client.close();
      }
      browser.proc.kill();
      await exited;
    }
    server.close();
    await rm(profile, { recursive: true, force: true });
  });
  browser = await launchChrome({ userDataDir: profile, headlessShellPath });
  const approvals = [];
  const tab = media.createTab((_origin, kinds) => { approvals.push(kinds); return true; });
  ({ client } = await setupPage(browser, { width: 800, height: 600, mediaPort: media.port, mediaTab: tab,
    // Observe the relay before the document captures its WebSocket constructor.
    onConnect: page => page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.sockets = [];
      window.packetCount = 0;
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url) {
          super(url);
          sockets.push(this);
          this.addEventListener('message', () => packetCount++);
        }
      };
    ` }),
  }));
  const evaluate = async expression => {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(exceptionDetails, undefined);
    return result.value;
  };
  async function navigate() {
    const loaded = once(client, 'Page.loadEventFired');
    await client.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    await loaded;
    await evaluate(`
      window.WebSocket = class { constructor() { throw new Error('Page socket wrapper'); } };
      window.contexts = [];
      const NativeAudioContext = window.AudioContext;
      window.AudioContext = class extends NativeAudioContext {
        constructor(options) { super(options); contexts.push(this); }
      };
    `);
  }
  async function start(constraints = '{ audio: true, video: true }') {
    await evaluate(`(async () => { window.packetCount = 0; window.stream = await navigator.mediaDevices.getUserMedia(${constraints}); })()`);
    await until(async () => await evaluate('packetCount > 0'));
  }
  async function stopped() {
    await until(async () => await evaluate('sockets.every(s => s.readyState === NativeWebSocket.CLOSED)'));
    assert.equal(await evaluate('contexts.every(c => c.state === "closed")'), true);
    await until(async () => {
      const counts = await f.counts();
      return counts.starts === counts.stops;
    });
  }
  await navigate();
  await t.test('received PCM becomes audible samples in the returned audio track', async () => {
    await start('{ audio: true }');
    assert.deepEqual(approvals, [['audio']]);
    assert.equal((await f.counts()).starts, 1);
    await evaluate(`
      window.monitor = new AudioContext({ sampleRate: 48000 });
      window.analyser = monitor.createAnalyser();
      window.input = monitor.createMediaStreamSource(stream);
      input.connect(analyser);
    `);
    await until(async () => await evaluate(`(() => {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      return samples.some(s => Math.abs(s) > 0.1);
    })()`));
    await evaluate('input.disconnect(); monitor.close(); stream.getTracks().forEach(t => t.stop())');
    await stopped();
  });
  for (const first of ['audio', 'video']) {
    await t.test('stopping ' + first + ' releases that device while its sibling stays live', async () => {
      const other = first === 'audio' ? 'video' : 'audio';
      const before = await f.counts();
      await start('{ audio: true, video: { width: 1280, height: { max: 720 } } }');
      assert.deepEqual(await evaluate('(() => { const { width, height } = stream.getVideoTracks()[0].getSettings(); return [width, height] })()'), [1280, 720]);
      await until(async () => (await f.counts()).starts === before.starts + 2);
      await evaluate(`window.first = stream.getTracks().find(t => t.kind === '${first}');
        window.clone = first.clone(); first.stop();`);
      assert.deepEqual(activeDevices, ['audio', 'video']);
      await evaluate('clone.stop()');
      try {
        await until(async () => activeDevices.join() === other && (await f.counts()).stops === before.stops + 1);
        assert.equal(await evaluate(`stream.getTracks().find(t => t.kind === '${other}').readyState`), 'live');
      } finally {
        await evaluate('stream.getTracks().forEach(t => t.stop())');
        await stopped();
      }
    });
  }
  await t.test('cloned tracks keep capture alive until they also stop', async () => {
    await start('{ audio: true }');
    await evaluate('window.clone = stream.clone(); stream.getTracks().forEach(t => t.stop())');
    assert.equal(await evaluate('sockets.at(-1).readyState'), 1);
    await evaluate('clone.getTracks().forEach(t => t.stop())');
    await stopped();
  });
  await t.test('clones of rewrapped streams keep receiving audio after originals stop', async () => {
    await start('{ audio: true }');
    await evaluate(`
      window.clone = new MediaStream(stream).clone();
      stream.getTracks().forEach(t => MediaStreamTrack.prototype.stop.call(t));
      window.monitor = new AudioContext({ sampleRate: 48000 });
      window.analyser = monitor.createAnalyser();
      window.input = monitor.createMediaStreamSource(clone);
      input.connect(analyser);
    `);
    assert.equal(await evaluate('sockets.at(-1).readyState'), 1);
    await until(async () => await evaluate(`(() => {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      return samples.some(s => Math.abs(s) > 0.1);
    })()`));
    await evaluate('input.disconnect(); monitor.close(); clone.getTracks().forEach(t => t.stop())');
    await stopped();
  });
  await t.test('cloning tracks from two relays preserves each independent lifetime', async () => {
    await start('{ audio: true }');
    await evaluate('(async () => { window.other = await navigator.mediaDevices.getUserMedia({ audio: true }); })()');
    await until(async () => await evaluate('sockets.at(-1).readyState === NativeWebSocket.OPEN'));
    await evaluate(`
      window.mixed = new MediaStream([...stream.getTracks(), ...other.getTracks()]).clone();
      stream.getTracks().forEach(t => t.stop());
      other.getTracks().forEach(t => t.stop());
    `);
    assert.deepEqual(await evaluate('sockets.slice(-2).map(s => s.readyState)'), [1, 1]);
    await evaluate('mixed.getTracks()[0].stop()');
    await until(async () => await evaluate('sockets.slice(-2).some(s => s.readyState === NativeWebSocket.CLOSED)'));
    assert.equal(await evaluate('sockets.slice(-2).filter(s => s.readyState === NativeWebSocket.OPEN).length'), 1);
    await evaluate('mixed.getTracks()[1].stop()');
    await stopped();
  });
  await t.test('native streams outside the relay retain their clone and stop behavior', async () => {
    assert.deepEqual(await evaluate(`(() => {
      const canvas = document.createElement('canvas');
      const original = canvas.captureStream();
      const clone = original.clone();
      original.getTracks()[0].stop();
      const states = [original.getTracks()[0].readyState, clone.getTracks()[0].readyState];
      clone.getTracks()[0].stop();
      return states;
    })()`), ['ended', 'live']);
  });
  await t.test('removing a live track from the stream does not lose its cleanup', async () => {
    await start();
    await evaluate('window.removed = stream.getVideoTracks()[0]; stream.removeTrack(removed); stream.getTracks().forEach(t => t.stop())');
    assert.equal(await evaluate('sockets.at(-1).readyState'), 1);
    await evaluate('removed.stop()');
    await stopped();
  });
  await t.test('navigation disconnects the old relay and a new page reconnects', async () => {
    await start('{ audio: true }');
    await navigate();
    await until(async () => {
      const counts = await f.counts();
      return counts.starts === counts.stops;
    });
    await start('{ audio: true }');
    await evaluate('stream.getTracks().forEach(t => t.stop())');
    await stopped();
  });
  await t.test('video-only streams stop without audio resources', async () => {
    await start('{ video: true }');
    await evaluate('stream.getTracks().forEach(t => t.stop())');
    await stopped();
  });
  await t.test('a lost relay connection ends tracks and releases audio resources', async () => {
    await start();
    await evaluate('sockets.at(-1).close()');
    await stopped();
    assert.equal(await evaluate('stream.getTracks().every(t => t.readyState === "ended")'), true);
  });
});

test('casty authorizes each requested device from its address bar', { skip: !headlessShellPath, timeout: 30000 }, async t => {
  const f = await fixture(t);
  const events = [];
  const site = createServer((req, res) => {
    if (req.url.startsWith('/event?')) { events.push(req.url.slice(7)); res.end(); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<script>
      const report = value => fetch('/event?' + value);
      const streams = [];
      onkeydown = async e => {
        if (e.key === 's') { streams.forEach(s => s.getTracks().forEach(t => t.stop())); return; }
        if (e.key !== 'a' && e.key !== 'v') return;
        const kind = e.key === 'a' ? 'audio' : 'video';
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ [kind]: true });
          streams.push(stream); report(stream.getTracks()[0].kind);
        } catch (err) { report(err.name); }
      };
      report('ready');
    </script>`);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  const origin = 'http://127.0.0.1:' + site.address().port;
  const home = join(f.dir, 'home');
  await mkdir(join(home, '.casty'), { recursive: true });
  await writeFile(join(home, '.casty/config.json'), JSON.stringify({
    media: true, videoDevice: 'test-video', audioDevice: 'test-input', homeUrl: origin,
  }));
  const launchWindow = () => spawn(process.execPath, ['--input-type=module', '-e',
    "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
    '--', '--headless-shell', headlessShellPath, origin], {
    env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline' },
  });
  const cli = launchWindow(), exited = once(cli, 'exit');
  let other, otherExit;
  let output = '';
  cli.stdout.on('data', data => { output += data.toString(); });
  cli.stderr.resume();
  const press = key => cli.stdin.write(key);
  try {
    await until(() => events.includes('ready'));
    press('a');
    await until(() => output.includes(origin + ' requests microphone'));
    assert.deepEqual(await f.counts(), { starts: 0, stops: 0 });
    press('\x1b');
    await until(() => events.includes('NotAllowedError'));
    assert.deepEqual(await f.counts(), { starts: 0, stops: 0 });
    output = '';
    press('a');
    await until(() => output.includes('[F2] Allow'));
    press('\x1bOQ');
    await until(() => events.includes('audio') && output.includes('[Mic]'));
    await until(async () => (await f.counts()).starts === 1);
    press('\x14');
    await until(() => events.filter(x => x === 'ready').length === 2);
    output = '';
    press('v');
    await until(() => output.includes(origin + ' requests camera'));
    assert.equal((await f.counts()).starts, 1);
    press('\x1b[<0;6;1M\x1b[<0;6;1m');
    await until(() => events.includes('video') && output.includes('[Mic+Cam]'));
    await until(async () => (await f.counts()).starts === 2);
    press('s');
    await until(async () => (await f.counts()).stops === 1);
    output = '';
    press('\x17');
    await until(() => output.includes('[Mic]'));

    other = launchWindow();
    otherExit = once(other, 'exit');
    let otherOutput = '';
    other.stdout.on('data', data => { otherOutput += data.toString(); });
    other.stderr.resume();
    await until(() => events.filter(x => x === 'ready').length === 3 && otherOutput.includes('[Mic]'));
    other.stdin.write('a');
    await until(() => events.filter(x => x === 'audio').length === 2);
    assert.equal((await f.counts()).starts, 2); // Both windows use the same microphone process.
    press('\x11');
    assert.equal((await exited)[0], 0);
    assert.equal((await f.counts()).stops, 1);
    other.stdin.write('s');
    await until(async () => (await f.counts()).stops === 2);
    other.stdin.write('\x11');
    assert.equal((await otherExit)[0], 0);
  } finally {
    cli.kill();
    await exited;
    other?.kill();
    await otherExit;
    site.closeAllConnections();
    site.close();
  }
});

test('MJPEG frames survive split markers and a missing end marker', () => {
  const frames = [];
  const feed = createMjpegParser(frame => frames.push(frame.toString('hex')));
  feed(Buffer.from([0xff]));
  feed(Buffer.from([0xd8, 1, 0xff]));
  feed(Buffer.from([0xd9, 0xff, 0xd8]));
  feed(Buffer.alloc(5 * 1024 * 1024));
  feed(Buffer.from([0xff, 0xd8, 2, 0xff, 0xd9]));
  assert.deepEqual(frames, ['ffd801ffd9', 'ffd802ffd9']);
});
