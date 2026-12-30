import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createConnection, createServer as createNetServer, Socket } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { waitFor } from '../scripts/e2e/harness.mjs';
import { CDPClient } from '../lib/cdp.js';
import { WindowConnection, WindowPage, windowProtocol } from '../lib/window-session.js';
import { HintMode } from '../lib/hints.js';

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('background rendering is isolated per terminal and resumes on activation', { skip: !shell, timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-background-'));
  const host = fork(new URL('../lib/window-host.js', import.meta.url), [], {
    execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, HOME: home },
  });
  const ended = once(host, 'exit'), peers = [], clients = [];
  t.after(async () => {
    if (host.connected) host.disconnect();
    for (const client of clients) client.close();
    for (const peer of peers) peer.socket.destroy();
    await ended;
    rmSync(home, { recursive: true, force: true });
  });
  const [endpoint] = await once(host, 'message');
  async function window() {
    const socket = createConnection(endpoint);
    await once(socket, 'connect');
    const peer = new WindowConnection(socket);
    peers.push(peer);
    const { port } = await peer.request('join', { protocol: windowProtocol, zoom: 1, headlessShellPath: shell });
    const id = await peer.request('create');
    const client = new WindowPage(peer, id);
    clients.push(client);
    await client.connect(`ws://127.0.0.1:${port}/devtools/page/${id}`);
    await client.send('Runtime.runIfWaitingForDebugger');
    await peer.request('activate', { id });
    const evaluate = async expression => (await client.send('Runtime.evaluate', { expression })).result.value;
    await evaluate('window.ticks=0; requestAnimationFrame(function step() { window.ticks++; requestAnimationFrame(step) })');
    return { id, peer, client, evaluate };
  }
  const a = await window(), b = await window();
  await a.peer.request('background', { id: a.id });
  assert.equal(await a.evaluate('document.hidden'), false);
  const next = await a.peer.request('create');
  await a.peer.request('activate', { id: next });
  assert.equal(await a.evaluate('document.hidden'), false);
  await assert.rejects(b.peer.request('background', { id: a.id }), /Tab closed/);
  await a.peer.request('background', { id: a.id });
  assert.equal(await a.evaluate('document.hidden'), true);
  assert.equal(await b.evaluate('document.hidden'), false);
  const before = await a.evaluate('ticks');
  await a.peer.request('activate', { id: a.id });
  const restored = await a.evaluate('document.visibilityState');
  assert.equal(restored, 'visible');
  const { result } = await a.client.send('Runtime.evaluate', {
    expression: 'new Promise(resolve => requestAnimationFrame(() => resolve(ticks)))', awaitPromise: true,
  }, 2000);
  assert.ok(result.value > before);
});

async function startTestHost(t, setup) {
  const home = mkdtempSync(join(tmpdir(), 'casty-host-test-'));
  const source = `
    import { CDPClient } from './lib/cdp.js';
    ${setup}
    await import('./lib/window-host.js');
  `;
  const host = spawn(process.execPath, ['--input-type=module', '-e', source], {
    env: { ...process.env, HOME: home }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const exit = once(host, 'exit'), peers = [];
  t.after(async () => {
    if (host.connected) host.disconnect();
    for (const peer of peers) peer.socket.destroy();
    await exit;
    rmSync(home, { recursive: true, force: true });
  });
  const [endpoint] = await once(host, 'message');
  async function joinWindow(protocol = windowProtocol) {
    const socket = createConnection(endpoint);
    await once(socket, 'connect');
    const peer = new WindowConnection(socket);
    peers.push(peer);
    const opened = [];
    peer.on('opened', event => opened.push(event));
    const { port } = await peer.request('join', { protocol, zoom: 1, headlessShellPath: shell });
    const id = await peer.request('create');
    const command = (method, params = {}) => peer.request('pageCommand', { id, method, params });
    return { peer, port, id, opened, command };
  }
  return { host, joinWindow };
}

test('windows without the image layer setting must restart before sharing settings', { timeout: 5000 }, async t => {
  const { joinWindow } = await startTestHost(t, '');
  await assert.rejects(joinWindow(2), /Close the existing casty windows before switching versions/);
});

test('a failed target close is retried when its window leaves the shared browser', { skip: !shell, timeout: 15000 }, async t => {
  const { host, joinWindow } = await startTestHost(t, `
    let failId;
    process.on('message', id => { failId = id; process.send('armed'); });
    const send = CDPClient.prototype.send;
    CDPClient.prototype.send = function(method, params, ...rest) {
      if (method === 'Target.closeTarget' && params.targetId === failId) {
        failId = null;
        process.send('interrupted');
        return Promise.reject(new Error('close interrupted'));
      }
      return send.call(this, method, params, ...rest);
    };
  `);
  const first = await joinWindow(), second = await joinWindow();
  const armed = once(host, 'message');
  host.send(first.id); await armed;
  const interrupted = once(host, 'message');
  await first.peer.request('leave');
  assert.equal((await interrupted)[0], 'interrupted');
  let remaining;
  for (let i = 0; i < 40; i++) {
    const response = await fetch('http://127.0.0.1:' + second.port + '/json/list');
    remaining = (await response.json()).map(tab => tab.id);
    if (!remaining.includes(first.id)) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.ok(!remaining.includes(first.id) && remaining.includes(second.id));
  assert.ok(!second.opened.some(event => event.info.targetId === first.id));
  await second.peer.request('leave');
});

test('a window that disconnects during activation cannot claim tabs without an opener', { skip: !shell, timeout: 15000 }, async t => {
  const { host, joinWindow } = await startTestHost(t, `
    import { once } from 'node:events';
    let heldId;
    process.on('message', id => { if (id) { heldId = id; process.send('armed'); } });
    const send = CDPClient.prototype.send;
    CDPClient.prototype.send = async function(method, params, ...rest) {
      const result = await send.call(this, method, params, ...rest);
      if (method === 'Target.activateTarget' && params.targetId === heldId) {
        // Chrome has activated the tab, but the host has not seen the reply.
        heldId = null;
        process.send('activated');
        await once(process, 'message');
      }
      return result;
    };
  `);
  const first = await joinWindow(), second = await joinWindow();
  const targets = async () => (await (await fetch('http://127.0.0.1:' + second.port + '/json/list')).json()).map(tab => tab.id);
  const armed = once(host, 'message');
  host.send(first.id); await armed;
  const activated = once(host, 'message');
  first.peer.request('activate', { id: first.id }).catch(() => {});
  assert.equal((await activated)[0], 'activated');
  first.peer.socket.destroy();
  // Its tab is closed once the host has processed the disconnect.
  while ((await targets()).includes(first.id)) await new Promise(resolve => setTimeout(resolve, 25));
  host.send(0);
  await second.peer.request('readSettings');
  await new Promise(resolve => setTimeout(resolve, 100));
  const opened = once(second.peer, 'opened', { signal: AbortSignal.timeout(3000) });
  const created = await (await fetch('http://127.0.0.1:' + second.port + '/json/new?about:blank', { method: 'PUT' })).json();
  assert.equal((await opened)[0].info.targetId, created.id);
  assert.ok((await targets()).includes(created.id));
  await second.peer.request('leave');
});

test('a background link stays in its window when its navigation event arrives late', { skip: !shell, timeout: 15000 }, async t => {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<style>body{margin:0}a{display:block;height:200px}</style><a href="/next">next</a>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const { host, joinWindow } = await startTestHost(t, `
    import { once } from 'node:events';
    const send = CDPClient.prototype.send;
    let creates = 0;
    CDPClient.prototype.send = async function(method, ...args) {
      const result = await send.call(this, method, ...args);
      if (method === 'Target.createTarget' && ++creates === 3) {
        process.send('created');
        await once(process, 'message');
      }
      return result;
    };
    const receive = CDPClient.prototype.receiveEvent;
    CDPClient.prototype.receiveEvent = function(method, params) {
      if (method === 'Page.frameRequestedNavigation') setTimeout(() => receive.call(this, method, params), 300);
      else receive.call(this, method, params);
    };
  `);
  const { peer, id, opened, command } = await joinWindow();
  await command('Page.enable');
  await command('Runtime.runIfWaitingForDebugger');
  const loaded = new Promise(resolve => peer.on('pageEvent', event => { if (event.method === 'Page.loadEventFired') resolve(); }));
  await command('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
  await loaded;
  // The most recently used window must not receive the tab.
  const other = await joinWindow();
  for (const overlap of [false, true]) {
    let creating;
    if (overlap) {
      // Hold the other window's create reply until after the mouse release.
      const created = once(host, 'message');
      creating = other.peer.request('create');
      await created;
    }
    await peer.request('beginLink', { id, background: true });
    for (const type of ['mousePressed', 'mouseReleased'])
      await command('Input.dispatchMouseEvent', { type, x: 20, y: 20, button: 'middle', clickCount: 1 });
    await peer.request('endLink', { id });
    if (creating) {
      host.send('release');
      await creating;
    }
    await waitFor(() => opened.length + other.opened.length, 4000, 'tab from the link');
    assert.deepEqual([opened.map(event => event.background), other.opened.length], [[true], 0]);
    opened.length = 0;
  }
  await other.peer.request('leave');
  await peer.request('leave');
});

for (const action of ['leave', 'dialog', 'destroy', 'non-link']) {
  test(`a click without navigation cannot claim a waiting tab without an opener (${action})`, { skip: !shell, timeout: 15000 }, async t => {
    const { host, joinWindow } = await startTestHost(t, `
      const receive = CDPClient.prototype.receiveEvent;
      CDPClient.prototype.receiveEvent = function(method, params) {
        receive.call(this, method, params);
        if (method === 'Target.attachedToTarget') process.send(params.targetInfo.targetId);
      };
    `);
    const attached = new Set();
    host.on('message', id => attached.add(id));
    const first = await joinWindow(), second = await joinWindow();
    const { peer, id, command } = first;
    await command('Page.enable');
    await command('Runtime.runIfWaitingForDebugger');
    const mouse = type => command('Input.dispatchMouseEvent', { type, x: 10, y: 10, button: 'middle', clickCount: 1 });
    if (action === 'non-link') await mouse('mousePressed');
    await peer.request('beginLink', { id, background: true });
    const tab = await (await fetch('http://127.0.0.1:' + second.port + '/json/new?about:blank', { method: 'PUT' })).json();
    await waitFor(() => attached.has(tab.id), 3000, 'pending tab attached');
    assert.equal(first.opened.length + second.opened.length, 0);

    if (action === 'non-link') {
      await mouse('mouseReleased');
      await peer.request('endLink', { id });
    }
    if (action === 'leave') await peer.request('leave');
    if (action === 'destroy') {
      const destroyed = once(peer, 'destroyed');
      await peer.request('closeTab', { id });
      await destroyed;
    }
    if (action === 'dialog') {
      const opened = new Promise(resolve => peer.on('pageEvent', event => {
        if (event.method === 'Page.javascriptDialogOpening') resolve();
      }));
      const alert = command('Runtime.evaluate', { expression: 'alert("pause")' });
      await opened;
      await command('Page.handleJavaScriptDialog', { accept: true });
      await alert;
      await peer.request('endLink', { id });
    }

    // The next link must be able to start after the pending tab is routed.
    await second.peer.request('beginLink', { id: second.id }, 3000);
    assert.deepEqual(first.opened, []);
    assert.deepEqual(second.opened.map(e => [e.info.targetId, e.background]), [[tab.id, false]]);
    await second.peer.request('endLink', { id: second.id });
  });
}

test('closing the last window during media startup releases the host and deferred downloads', { skip: !shell, timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-media-start-'));
  const data = join(home, '.casty'), browsers = join(data, 'browsers');
  for (const n of [1, 2, 3]) mkdirSync(join(browsers, 'chrome-headless-shell-' + n), { recursive: true });
  writeFileSync(join(browsers, '.prune-pending'), '');
  writeFileSync(join(data, 'config.json'), JSON.stringify({ media: true }));
  writeFileSync(join(home, 'ffmpeg'), '#!' + process.execPath + '\n' +
    "require('node:fs').writeFileSync(process.env.HOME + '/probing', String(process.pid)); setTimeout(() => {}, 5000);", { mode: 0o755 });
  const host = fork(new URL('../lib/window-host.js', import.meta.url), [], {
    execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, HOME: home, PATH: home + ':' + process.env.PATH },
  });
  const ended = once(host, 'exit');
  let socket;
  t.after(async () => {
    socket?.destroy();
    if (host.exitCode === null && host.signalCode === null) host.kill('SIGKILL');
    await ended;
    rmSync(home, { recursive: true, force: true });
  });
  const [endpoint] = await once(host, 'message');
  socket = createConnection(endpoint);
  await once(socket, 'connect');
  host.disconnect();
  const peer = new WindowConnection(socket);
  const joining = peer.request('join', { protocol: windowProtocol, zoom: 1, headlessShellPath: shell }).catch(() => {});
  await waitFor(() => existsSync(join(home, 'probing')), 8000, 'ffmpeg startup probe');
  socket.destroy();
  await joining;
  await waitFor(() => host.exitCode === 0, 3500, 'host exits before the five-second probe timeout');
  assert.throws(() => process.kill(Number(readFileSync(join(home, 'probing'))), 0), { code: 'ESRCH' });
  assert.deepEqual(readdirSync(join(data, 'profile', '.casty-windows')), []);
  assert.deepEqual(readdirSync(browsers).filter(n => !n.startsWith('.')).sort(), ['chrome-headless-shell-2', 'chrome-headless-shell-3']);
  assert.equal(existsSync(join(browsers, '.prune-pending')), false);
});

test('concurrent terminal windows share storage and own their tabs until the last exit', { skip: !shell, timeout: 45000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-windows-'));
  const events = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/report') {
      events.push(url.searchParams);
      return res.writeHead(204).end();
    }
    const name = url.pathname.slice(1);
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>${name}</title>
      <style>html,body{margin:0}a{display:block;height:100px}</style><a href="/same">Open</a>
      <script>
      const report = (key, data = {}) => fetch('/report?' + new URLSearchParams({name: document.title, key, ...data}));
      const db = new Promise(resolve => {
        const req = indexedDB.open('shared', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('values');
        req.onsuccess = () => resolve(req.result);
      });
      onkeydown = async e => {
        if (['g', 'j', 'k'].includes(e.key)) {
          const a = document.querySelector('a');
          a.href = e.key === 'g' ? '/from-dialog' : e.key === 'j' ? '/while-dialog' : '/same';
          if (e.key === 'g') a.addEventListener('mouseup', () => { report('dialog-open'); alert('First'); report('second-dialog'); alert('Second'); }, { once: true });
          report('armed-' + e.key);
        }
        if (e.key === 'o') window.open('/popup', '_blank', 'popup,width=320,height=200');
        if (e.key === 's') {
          document.cookie = 'signed=yes; Path=/';
          localStorage.value = 'stored';
          sessionStorage.value = 'left';
          const tx = (await db).transaction('values', 'readwrite');
          tx.objectStore('values').put('shared record', 'key');
          tx.oncomplete = () => report('written');
        }
        if (e.key === 'v') {
          const req = (await db).transaction('values').objectStore('values').get('key');
          req.onsuccess = () => report('read', {
            cookie: document.cookie, value: localStorage.value, record: req.result,
            session: sessionStorage.value || '', width: innerWidth, opener: !!window.opener,
          });
        }
      };
      report('loaded');
      </script>`);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const opened = [];
  t.after(async () => {
    for (const win of opened) if (win.proc.exitCode === null && win.proc.signalCode === null) win.proc.kill();
    await Promise.all(opened.map(win => win.exit));
    server.closeAllConnections(); server.close();
    rmSync(home, { recursive: true, force: true });
  });
  function launch(name) {
    const proc = spawn(process.execPath, ['--input-type=module', '-e',
      "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
      '--', '--headless-shell', shell, name.startsWith('casty://') ? name : base + '/' + name], {
      env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline' },
    });
    const win = { proc, exit: once(proc, 'exit'), title: '', stderr: '' };
    let tail = '';
    proc.stdout.setEncoding('utf8').on('data', chunk => {
      const buf = tail + chunk;
      for (const m of buf.matchAll(/\x1b\]2;([^\x1b\x07]*)\x1b\\/g)) win.title = m[1];
      tail = buf.slice(-100);
    });
    proc.stderr.on('data', data => { win.stderr += data; });
    opened.push(win);
    return win;
  }
  const key = (win, str) => win.proc.stdin.write(str);
  async function title(win, name) {
    try { await waitFor(() => win.title === name + ' | casty', 7000, 'window title ' + name); }
    catch (err) {
      throw new Error(`Expected ${name}, last title ${win.title}, exit ${win.proc.exitCode}: ${win.stderr}`, { cause: err });
    }
  }
  const event = (name, key, from = 0) => waitFor(() => events.slice(from).find(e =>
    e.get('name') === name && e.get('key') === key), 5000, key + ' in ' + name);

  const left = launch('left'), right = launch('right');
  await Promise.all([title(left, 'left'), title(right, 'right')]);
  const profile = join(home, '.casty/profile');
  const claims = () => readdirSync(join(profile, '.casty-running')).filter(f => f.endsWith('-active'));
  assert.equal(claims().length, 1);
  const chromePid = Number(claims()[0].split('-')[0]);
  // Editing the last tab must delete a word and keep the window open.
  key(left, '\x1bl' + base + '/edited word\x17\r');
  await title(left, 'edited');
  key(left, '\x1bl' + base + '/left\r');
  await title(left, 'left');
  key(left, 's'); await event('left', 'written');
  key(right, 'v');
  const read = await event('right', 'read');
  assert.equal(read.get('cookie'), 'signed=yes'); assert.equal(read.get('value'), 'stored');
  assert.equal(read.get('record'), 'shared record'); assert.equal(read.get('session'), '');

  key(left, 'o'); await title(left, 'popup'); key(left, 'v');
  const popup = await event('popup', 'read');
  assert.equal(popup.get('opener'), 'true'); assert.ok(Number(popup.get('width')) > 320);
  assert.equal(right.title, 'right | casty');
  key(left, '\x17'); await title(left, 'left');

  const click = '\x1b[<1;6;3M\x1b[<1;6;3m';
  key(left, 'g'); key(right, 'j');
  await Promise.all([event('left', 'armed-g'), event('right', 'armed-j')]);
  key(left, click); await event('left', 'dialog-open');
  key(right, click); await event('while-dialog', 'loaded');
  key(left, '\r'); await event('left', 'second-dialog');
  // The mouse release times out while a second dialog still owns its default action.
  key(right, '\x1b[1;3B'); await title(right, 'while-dialog');
  key(right, '\x1b[1;3A'); await title(right, 'right');
  await new Promise(resolve => setTimeout(resolve, 10500));
  key(left, '\r'); await event('from-dialog', 'loaded');
  assert.equal(left.title, 'left | casty');
  assert.equal(right.title, 'right | casty');
  key(left, '\x1b[1;3B'); key(right, '\x1b[1;3B');
  await Promise.all([title(left, 'from-dialog'), title(right, 'while-dialog')]);
  key(left, '\x17'); key(right, '\x17');
  await Promise.all([title(left, 'left'), title(right, 'right')]);
  key(left, 'k'); key(right, 'k');
  await Promise.all([event('left', 'armed-k'), event('right', 'armed-k')]);

  // The two native middle clicks create identical URLs without CDP opener IDs.
  key(left, click); key(right, click);
  await waitFor(() => events.filter(e => e.get('name') === 'same' && e.get('key') === 'loaded').length === 2,
    7000, 'both background links');
  assert.equal(left.title, 'left | casty'); assert.equal(right.title, 'right | casty');
  key(left, '\x1b[1;3B'); key(right, '\x1b[1;3B');
  await Promise.all([title(left, 'same'), title(right, 'same')]);

  key(right, '\x1b[1;3A'); await title(right, 'right');
  const [port, wsPath] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
  const control = new CDPClient();
  await control.connect('ws://127.0.0.1:' + port + wsPath);
  try {
    await control.send('Target.createTarget', { url: base + '/external', newWindow: true });
    await title(right, 'external');
    assert.equal(left.title, 'same | casty');
    key(right, '\x17'); await title(right, 'same');
  } finally { control.close(); }

  key(left, '\x11'); assert.equal((await left.exit)[0], 0, left.stderr);
  process.kill(chromePid, 0);
  const urls = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).map(p => p.url);
  assert.equal(urls.filter(u => u === base + '/same').length, 1);
  assert.ok(!urls.includes(base + '/left'));
  key(right, '\x17'); await title(right, 'right');

  // A dropped terminal must not take the other windows or its tabs with it.
  const third = launch('third'); await title(third, 'third'); third.proc.kill('SIGKILL'); await third.exit;
  const offset = events.length; key(right, 'v'); await event('right', 'read', offset);

  const editors = [launch('casty://bookmarks'), launch('casty://bookmarks')];
  await Promise.all(editors.map(win => title(win, 'Bookmarks')));
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const apis = pages.filter(p => p.url.endsWith('/bookmarks')).map(p => new URL('api/bookmarks', p.url));
  assert.equal(apis.length, 2);
  const { version } = await (await fetch(apis[0])).json();
  const saves = await Promise.all(apis.map((api, i) => fetch(api, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: api.origin },
    body: JSON.stringify({ version, action: 'add', name: 'window ' + i, url: base }),
  })));
  assert.deepEqual(saves.map(r => r.status).sort(), [200, 409]);
  for (const win of editors) key(win, '\x17');
  await Promise.all(editors.map(win => win.exit));

  key(right, '\x11'); assert.equal((await right.exit)[0], 0, right.stderr);
  assert.deepEqual(claims(), []);
  assert.throws(() => process.kill(chromePid, 0), { code: 'ESRCH' });

  const exiting = launch('exiting'); await title(exiting, 'exiting');
  key(exiting, '\x11');
  const arriving = launch('arriving'); await title(arriving, 'arriving');
  assert.equal((await exiting.exit)[0], 0);
  key(arriving, 'v'); assert.equal((await event('arriving', 'read')).get('record'), 'shared record');
  const hostDir = join(profile, '.casty-windows');
  const endpoint = JSON.parse(readFileSync(join(hostDir, 'endpoint'), 'utf8'));
  t.after(() => rmSync(dirname(endpoint), { recursive: true, force: true }));
  const hostClaim = readdirSync(hostDir).find(name => name.endsWith('-active'));
  const oldChrome = claims()[0];
  process.kill(Number(hostClaim.split('-')[0]), 'SIGKILL');
  const recovered = launch('recovered');
  await title(recovered, 'recovered');
  await arriving.exit;
  assert.equal(claims().length, 1);
  assert.notEqual(claims()[0], oldChrome);
  key(recovered, 'v'); assert.equal((await event('recovered', 'read')).get('record'), 'shared record');
  key(recovered, '\x17'); assert.equal((await recovered.exit)[0], 0);
  assert.deepEqual(claims(), []);
});

test('foreground popup handshakes preserve early hint input and restore the terminal on quit', { skip: !shell, timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-popup-exit-'));
  // Hold the actual popup connection and the leave acknowledgement independently.
  const source = `
    import { WindowPage, WindowConnection } from './lib/window-session.js';
    process.stdin.isTTY = true;
    process.stdin.isRaw = false;
    process.stdin.setRawMode = raw => process.send({ raw });
    const connect = WindowPage.prototype.connect;
    let first = true;
    WindowPage.prototype.connect = async function(url) {
      if (!first) {
        process.stdin.once('data', () => process.send('popup input'));
        process.send('popup waiting');
        await new Promise(r => process.once('message', r));
      }
      first = false;
      await connect.call(this, url);
      process.send('connected');
    };
    const request = WindowConnection.prototype.request;
    WindowConnection.prototype.request = async function(method, ...args) {
      if (method === 'leave') {
        process.send('leaving');
        await new Promise(resolve => {
          const listener = msg => {
            if (msg === 'leave') { process.off('message', listener); resolve(); }
          };
          process.on('message', listener);
        });
      }
      return request.call(this, method, ...args);
    };
    process.argv.splice(1, 0, 'bin/casty.js');
    await import('./bin/casty.js');
  `;
  const url = 'data:text/html,' + encodeURIComponent(`<title>Ready</title><script>onkeydown = () => {
    const popup = window.open('about:blank');
    const button = popup.document.createElement('button');
    button.textContent = 'Select';
    button.onclick = () => { popup.document.title = 'Selected'; };
    popup.document.body.append(button);
  }</script>`);
  const cli = spawn(process.execPath, ['--input-type=module', '-e', source, '--', '--no-mac-option', '--headless-shell', shell, url], {
    env: { ...process.env, HOME: home, TERM_PROGRAM: 'kitty', TMUX: '' }, stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });
  const exit = once(cli, 'exit');
  t.after(async () => {
    if (cli.exitCode === null && cli.signalCode === null) cli.kill('SIGTERM');
    await exit;
    rmSync(home, { recursive: true, force: true });
  });
  let screen = '';
  const messages = [];
  cli.on('message', m => messages.push(m));
  cli.stdout.setEncoding('utf8').on('data', bytes => { screen += bytes; });
  cli.stderr.resume();
  await waitFor(() => screen.includes('\x1b[?u\x1b[c'), 2000, 'keyboard query before DA1');
  cli.stdin.write('\x1b[6;20;10t\x1b[?0u\x1b[?1;2c');
  await waitFor(() => screen.includes('\x1b[>31u\x1b[?u\x1b[<u\x1b[c'), 2000, 'probe and restore flags');
  cli.stdin.write('\x1b[?11u\x1b[?1;2c'); // bunterm supports all keys without associated text.
  await waitFor(() => screen.includes('Ready | casty'), 6000, 'first tab');
  assert.ok(!messages.some(m => m.raw === false), 'late terminal replies must not echo during startup');
  assert.ok(screen.includes('\x1b[>11u\x1b[?1004h'));
  cli.stdin.write('\x1b[111u\x1b[111;1:3u');
  await waitFor(() => messages.includes('popup waiting'), 3000, 'foreground popup is connecting');
  cli.stdin.write('\x1bfa');
  await waitFor(() => messages.includes('popup input'), 1000, 'hint keys received before the handshake');
  cli.send('connect');
  await waitFor(() => screen.includes('Selected | casty'), 3000, 'early hint selected the popup button');
  const selectedAt = screen.length;
  cli.stdin.write('\x17');
  await waitFor(() => screen.slice(selectedAt).includes('Ready | casty'), 3000, 'popup closed');
  cli.stdin.write('\x1b[111u\x1b[111;1:3u');
  await waitFor(() => messages.filter(m => m === 'popup waiting').length === 2, 3000, 'second popup is connecting');
  cli.stdin.write('\x1b[113;5u');
  await waitFor(() => messages.includes('leaving'), 1000, 'Ctrl+Q restores the terminal before the handshake');
  const restored = messages.length;
  cli.send('connect');
  await waitFor(() => messages.filter(m => m === 'connected').length === 3, 2000, 'late popup connection');
  cli.send('leave');
  assert.equal((await exit)[0], 0);
  assert.equal(screen.split('\x1b[>11u').length, 2);
  assert.ok(screen.includes('\x1b[?1004l\x1b[<u'));
  assert.equal(screen.split('\x1b[<u').length, 3);
  assert.ok(messages.some(m => m.raw === false));
  assert.ok(!messages.slice(restored).some(m => m.raw === true));
});

test('resize waits for the new viewport and a failed tab switch cannot replay typing', { skip: !shell, timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-view-input-'));
  const source = `
    import { WindowPage, WindowConnection } from './lib/window-session.js';
    process.stdin.setRawMode = () => {};
    let holdResize, firstId, failActivate, holdClose, unblock;
    process.on('message', msg => {
      if (msg === 'resize') {
        holdResize = true;
        process.stdout.columns = 70;
        process.emit('SIGWINCH');
      } else if (msg === 'resume') unblock();
      else if (msg.keys) {
        failActivate ||= msg.failActivate;
        holdClose ||= msg.holdClose;
        process.stdin.emit('data', msg.keys);
        setImmediate(() => process.send('read'));
      }
    });
    const receive = WindowPage.prototype.receiveEvent;
    WindowPage.prototype.receiveEvent = function(method, params) {
      receive.call(this, method, params);
      if (method === 'Page.javascriptDialogClosed') process.send('dismissed');
    };
    const viewport = WindowPage.prototype.setViewport;
    WindowPage.prototype.setViewport = async function(view) {
      if (holdResize) {
        process.send('resizing');
        await new Promise(resolve => { unblock = resolve; });
        holdResize = false;
      }
      return viewport.call(this, view);
    };
    const send = WindowPage.prototype.send;
    WindowPage.prototype.send = async function(method, p, ...args) {
      if (holdClose && method === 'Page.close') {
        holdClose = false;
        process.send('closing');
        await new Promise(resolve => { unblock = resolve; });
        // The new document can report readiness before the old one rejects the close.
        this.emit('Page.domContentEventFired', {});
        throw new Error('Not attached to an active page');
      }
      if (p?.expression?.includes('const CLICKABLE')) process.send(holdResize ? 'early hints' : 'hints');
      if (method === 'Input.insertText') process.send({ text: p.text });
      return send.call(this, method, p, ...args);
    };
    const request = WindowConnection.prototype.request;
    WindowConnection.prototype.request = async function(method, ...args) {
      // The popup can publish its title before activation. Only interrupt
      // the requested switch back to the first tab.
      if (method === 'activate') firstId ??= args[0].id;
      if (method === 'activate' && failActivate && args[0].id === firstId) {
        failActivate = false;
        process.send('activating');
        await new Promise(resolve => { unblock = resolve; });
        throw new Error('activation interrupted');
      }
      return request.call(this, method, ...args);
    };
    process.argv.splice(1, 0, 'bin/casty.js');
    await import('./bin/casty.js');
  `;
  const url = 'data:text/html,' + encodeURIComponent('<title>First</title><button>Hint</button><script>onbeforeunload = e => e.preventDefault(); onkeydown = e => { if (e.key === "o") window.open().document.title = "Second"; }</script>');
  const cli = spawn(process.execPath, ['--input-type=module', '-e', source, '--', '--no-mac-option', '--headless-shell', shell, url], {
    env: { ...process.env, HOME: home, TERM_PROGRAM: 'kitty', TMUX: '' }, stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });
  const exit = once(cli, 'exit');
  t.after(async () => {
    if (cli.exitCode === null && cli.signalCode === null) cli.kill();
    await exit;
    rmSync(home, { recursive: true, force: true });
  });
  let screen = '';
  const messages = [];
  cli.stdout.setEncoding('utf8').on('data', bytes => { screen += bytes; });
  cli.stderr.resume();
  cli.on('message', m => messages.push(m));
  const seen = m => waitFor(() => messages.includes(m), 3000, m);
  const displayed = s => waitFor(() => screen.includes(s), 5000, s);
  await displayed('First | casty');
  cli.send('resize'); await seen('resizing');
  cli.send({ keys: '\x1bf' }); await seen('read');
  cli.send('resume'); await seen('hints');
  assert.ok(!messages.includes('early hints'));
  cli.send({ keys: '\x03o' }); await displayed('Second | casty');
  cli.send({ keys: '\x1b[1;3Aqueued', failActivate: true }); await seen('activating');
  cli.send({ keys: '\x1b[200~private\x1b[201~' });
  cli.send('resume'); await displayed('Tab switch failed');
  screen = '';
  cli.send({ keys: '\x1b[1;3A' }); await displayed('First | casty');
  cli.send({ keys: 'fresh' });
  await waitFor(() => messages.some(m => m.text === 'fresh'), 3000, 'new input after retry');
  assert.deepEqual(messages.filter(m => m.text).map(m => m.text), ['fresh']);
  screen = '';
  cli.send({ keys: '\x17', holdClose: true }); await seen('closing');
  cli.send({ keys: '\x1b[1;3B' }); await displayed('Second | casty');
  cli.send('resume'); await displayed('! First');
  assert.ok(!screen.includes('Leave this page?'), 'a late confirmation stays on its own tab');
  cli.send({ keys: '\x1b[1;3A' }); await displayed('Leave this page?');
  cli.send({ keys: '\x03' });
  await seen('dismissed');
  cli.send({ keys: 'resumed' });
  await waitFor(() => messages.some(m => m.text === 'resumed'), 3000, 'input after dismissing the dialog');
});

test('a tab whose page connection is lost can still be closed', { skip: !shell, timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-lost-page-'));
  const source = `
    import { WindowPage } from './lib/window-session.js';
    process.stdin.setRawMode = () => {};
    const pages = [], connect = WindowPage.prototype.connect;
    WindowPage.prototype.connect = function(url) { pages.push(this); return connect.call(this, url); };
    process.on('message', () => {
      pages.at(-1).once('close', () => process.send('lost'));
      pages.at(-1)._ws.terminate();
    });
    process.argv.splice(1, 0, 'bin/casty.js');
    await import('./bin/casty.js');
  `;
  const url = 'data:text/html,' + encodeURIComponent('<title>First</title><script>onkeydown = () => { window.open().document.title = "Second"; }</script>');
  const cli = spawn(process.execPath, ['--input-type=module', '-e', source, '--', '--headless-shell', shell, url], {
    env: { ...process.env, HOME: home, TERM_PROGRAM: 'kitty', TMUX: '' }, stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });
  const exit = once(cli, 'exit');
  t.after(async () => {
    if (cli.exitCode === null && cli.signalCode === null) cli.kill();
    await exit;
    rmSync(home, { recursive: true, force: true });
  });
  let screen = '';
  cli.stdout.setEncoding('utf8').on('data', bytes => { screen += bytes; });
  cli.stderr.resume();
  await waitFor(() => screen.includes('First | casty'), 6000, 'first tab');
  cli.stdin.write('o');
  await waitFor(() => screen.includes('Second | casty'), 5000, 'second tab');
  const lost = once(cli, 'message');
  cli.send('disconnect');
  await lost;
  screen = '';
  cli.stdin.write('\x17');
  await waitFor(() => screen.includes('First | casty'), 5000, 'the lost tab closed');
});

test('a window request that cannot be encoded releases its pending call', async t => {
  const socket = new Socket();
  t.after(() => socket.destroy());
  const peer = new WindowConnection(socket);
  await assert.rejects(peer.request('save', { value: 1n }, 1000, 'starting'), TypeError);
  assert.equal(peer.pending.size, 0);
  assert.equal(peer.listenerCount('starting'), 0);
});

test('WindowConnection rejects empty error messages and WindowPage routes file chooser commands to host', async t => {
  const requests = [];
  const peer = { request: async (method, params) => { requests.push({ method, params }); return {}; } };
  const page = new WindowPage(peer, 'tab-1');
  await page.sendRaw('Page.setInterceptFileChooserDialog', { enabled: true });
  await page.sendRaw('DOM.setFileInputFiles', { files: ['/tmp/a'], backendNodeId: 42 });
  assert.deepEqual(requests.map(r => r.params.method), ['Page.setInterceptFileChooserDialog', 'DOM.setFileInputFiles']);

  const server = createNetServer(sock => {
    const conn = new WindowConnection(sock, method => {
      if (method === 'rawEmpty') { conn.write({ reply: 2, error: '' }); return; }
      throw new Error('');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const sock = createConnection(server.address().port, '127.0.0.1');
  await once(sock, 'connect');
  const client = new WindowConnection(sock);
  t.after(() => { sock.destroy(); server.close(); });
  await assert.rejects(client.request('fail', {}, 1000), /Error/);
  await assert.rejects(client.request('rawEmpty', {}, 1000), /Error/);
});

test('HintMode ignores non-BMP Unicode input without recursing and rejects injected hint ids', async () => {
  let selected;
  const client = {
    send: async (method, params) => {
      if (params.expression?.includes('const CLICKABLE')) {
        return { result: { value: JSON.stringify([
          { id: '");alert(1);//', label: 's', type: 'click' },
          ['s', 'click', 'extra id'], ['', 'click'], ['d', 'unknown'], [42, 'click'], null,
          ['a', 'click'],
        ]) } };
      }
      if (method === 'Runtime.evaluate' && params.awaitPromise) selected = params.expression;
      return { result: { value: { x: 10, y: 10 } } };
    },
  };
  const hints = new HintMode();
  await hints.start(client);
  assert.equal(hints.active, true);
  assert.deepEqual(hints._hints, [{ id: '6', label: 'a', type: 'click' }]);
  // Non-BMP emoji (UTF-16 length 2) must not cause infinite recursion
  assert.equal(await hints.handleInput('😀'), '');
  assert.equal(hints.active, true);
  assert.equal(await hints.handleInput('s'), '');
  assert.equal(hints.active, true);
  assert.equal(await hints.handleInput('a続'), '続');
  assert.match(selected, /targets\?\.\[6\]/);
  assert.equal(hints.active, false);
});

test('window messages survive split UTF-8 and multiple messages in one socket read', async t => {
  const socket = new Socket();
  t.after(() => socket.destroy());
  const peer = new WindowConnection(socket);
  const titles = ['分割😀', 'a\u2028b\u2029c\u2028', 'last'];
  const received = [], lines = [];
  peer.on('changed', ({ title }) => received.push(title));
  socket.write = line => lines.push(line);
  for (const title of titles) peer.write({ method: 'changed', params: { title } });
  assert.match(lines[1], /a\\u2028b\\u2029c\\u2028/);
  const wire = Buffer.from(lines.join(''));
  const cut = wire.indexOf('😀') + 2;
  socket.push(wire.subarray(0, cut));
  socket.push(wire.subarray(cut, -1));
  socket.push(wire.subarray(-1));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(received, titles);
});

test('window messages keep line separators from page text inside one line', async () => {
  const net = createNetServer();
  const received = new Promise(resolve => net.on('connection', socket => {
    new WindowConnection(socket, async () => {}).on('changed', resolve);
  }));
  net.listen(0, '127.0.0.1');
  await once(net, 'listening');
  const socket = createConnection(net.address().port, '127.0.0.1');
  await once(socket, 'connect');
  const peer = new WindowConnection(socket, async () => {});
  let closed = false;
  peer.on('close', () => { closed = true; });
  try {
    // Reserved event names neither throw nor fake a disconnect
    peer.write({ method: 'error', params: {} });
    peer.write({ method: 'close' });
    peer.write({ method: 'changed', params: { title: 'a\u20281\u2029b' } });
    assert.deepEqual(await received, { title: 'a\u20281\u2029b' });
    assert.equal(closed, false);
  } finally {
    socket.destroy();
    net.close();
  }
});

function terminalProbe(t, env, doctor = false, options = []) {
  const home = mkdtempSync(join(tmpdir(), 'casty-probe-'));
  const source = `
    process.stdin.isTTY = true;
    process.stdin.setRawMode = () => {};
    process.stdout.isTTY = true;
    process.stdout.columns = 80;
    process.argv.splice(1, 0, 'bin/casty.js');
    await import('./bin/casty.js');
    if (process.argv.includes('doctor')) {
      const { imageShiftX } = await import('./lib/terminal-input.js');
      console.log('imageShiftX=' + imageShiftX);
    }
  `;
  const args = doctor ? ['doctor', '--headless-shell', process.execPath] : ['--headless-shell', shell, 'about:blank'];
  const cli = spawn(process.execPath, ['--input-type=module', '-e', source, '--', ...args, ...options], {
    env: {
      ...process.env, HOME: home, TMUX: '', TMUX_PANE: '', ZELLIJ: '', HERDR_PANE_ID: '',
      TERM_PROGRAM: '', SSH_TTY: '', SSH_CLIENT: '', SSH_CONNECTION: '', CASTY_TRANSPORT: 'inline', CASTY_IMAGE_LAYER: 'auto', ...env,
    },
  });
  const exit = once(cli, 'close');
  t.after(async () => {
    if (cli.exitCode === null && cli.signalCode === null) cli.kill();
    await exit;
    rmSync(home, { recursive: true, force: true });
  });
  let screen = '';
  cli.stdout.setEncoding('utf8').on('data', bytes => { screen += bytes; });
  cli.stderr.resume();
  return { cli, exit, screen: () => screen };
}

test('doctor honors --image-layer ahead of the environment and skips unused probes', async t => {
  for (const mode of ['normal', 'background', 'native', 'auto']) {
    const { cli, exit, screen } = terminalProbe(t, {
      CASTY_IMAGE_LAYER: mode === 'normal' ? 'background' : 'normal',
    }, true, ['--image-layer', mode]);
    await waitFor(() => screen().includes('\x1b[c'), 3000, 'startup sentinel');
    assert.equal(screen().includes('e=T,z='), mode === 'auto');
    cli.stdin.write('\x1b[6;18;9t\x1bP>|' + (mode === 'background' ? 'Rio 0.6.0' : 'kitty(0.41.1)') + '\x1b\\\x1b[?62;c');
    await waitFor(() => screen().includes('a=q,t=d'), 3000, 'inline probe');
    cli.stdin.write('\x1b[?62;c');
    assert.equal((await exit)[0], 0);
    const expected = mode === 'auto' ? 'background (automatic)' : mode + ' (configured)';
    assert.ok(screen().includes('Page image layer'.padEnd(19) + expected));
  }
});

test('doctor retains early keyboard flags and inline confirmation through a long reply', async t => {
  const { cli, exit, screen } = terminalProbe(t, {}, true);
  await waitFor(() => screen().includes('\x1b[16t'), 3000, 'cell query');
  cli.stdin.write('\x1b[6;18;9t\x1b[?0u\x1b[?62;c');
  await waitFor(() => screen().includes('\x1b[>31u'), 3000, 'keyboard flags');
  const tail = 'x'.repeat(550) + '\x1b[?62;c';
  cli.stdin.write('\x1b[?31u' + tail);
  const probe = await waitFor(() => screen().match(/a=q,t=d,[^;]*,i=(\d+);/), 3000, 'inline probe');
  cli.stdin.write('\x1b_Gi=' + probe[1] + ';OK\x1b\\');
  await new Promise(resolve => setTimeout(resolve, 10));
  cli.stdin.write(tail);
  assert.equal((await exit)[0], 0);
  assert.match(screen(), /Kitty keyboard +flags 31/);
  assert.match(screen(), /Kitty graphics +confirmed/);
});

function layerReplies(query) {
  const requests = [...query.matchAll(/\x1b_Ga=q,i=(\d+),e=T,z=(-?\d+)\x1b\\/g)];
  assert.deepEqual(requests.map(m => +m[2]).sort((a, b) => a - b), [-1073741826, -1073741825]);
  // Feature replies can arrive in either order, with the keys reordered.
  return requests.reverse().map(([, id, z], i) => '\x1b_Gi=' + id +
    (i ? ',e=T,z=' + z : ',z=' + z + ',e=T') + ';OK\x1b\\');
}

test('doctor accepts split image layer feature replies before the startup DA1', async t => {
  const { cli, exit, screen } = terminalProbe(t, {}, true);
  await waitFor(() => screen().includes('\x1b[c'), 3000, 'startup sentinel');
  const [a, b] = layerReplies(screen().split('\x1b[c')[0]);
  cli.stdin.write('\x1b[6;18;9t\x1bP>|unknown 1.0\x1b\\' + a);
  for (const part of [b.slice(0, 1), b.slice(1, 2), b.slice(2, -1)]) {
    cli.stdin.write(part);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(!screen().includes('a=q,t=d'), 'the size grace cannot interrupt a split reply');
  }
  cli.stdin.write(b.slice(-1) + '\x1b[?62;c');
  const probe = await waitFor(() => screen().match(/a=q,t=d,[^;]*,i=(\d+);/), 3000, 'inline probe');
  cli.stdin.write('\x1b_Gi=' + probe[1] + ';OK\x1b\\\x1b[?62;c');
  assert.equal((await exit)[0], 0);
  assert.match(screen(), /Page image layer +background \(automatic\)/);
  assert.equal(screen().split('\x1b[c').length, 3, 'only startup and inline sentinels');
});

for (const outer of [true, false]) {
  test('doctor through remote tmux ' + (outer ? 'uses outer layer support' : 'ignores inner layer support'), async t => {
    const { cli, exit, screen } = terminalProbe(t, { SSH_TTY: '/dev/pts/1' }, true);
    await waitFor(() => screen().includes('\x1b[c'), 3000, 'startup sentinel');
    const inner = layerReplies(screen().split('\x1b[c')[0]);
    cli.stdin.write('\x1b[6;18;9t\x1bP>|tmux 3.7c\x1b\\' + (outer ? '' : inner.join('')) + '\x1b[?62;c');
    await waitFor(() => screen().includes('\x1b\x1b[c'), 3000, 'outer sentinel');
    const wrapped = [...screen().matchAll(/\x1bPtmux;((?:\x1b\x1b|[^\x1b])*)\x1b\\/g)];
    const query = wrapped.map(m => m[1].replaceAll('\x1b\x1b', '\x1b')).join('').split('\x1b[c')[0];
    const replies = layerReplies(query);
    const probe = query.match(/a=q,t=d,[^;]*,i=(\d+);/);
    assert.ok(probe);
    cli.stdin.write((outer ? replies.join('') : '') + '\x1b_Gi=' + probe[1] + ';OK\x1b\\\x1b[?62;c');
    assert.equal((await exit)[0], 0);
    assert.match(screen(), outer ? /Page image layer +background \(automatic\)/ : /Page image layer +normal \(automatic\)/);
    assert.match(screen(), /Kitty graphics +confirmed/);
    assert.equal(screen().split('\x1b[c').length, 3, 'only startup and inline sentinels');
  });
}

test('doctor identifies the graphics terminal through remote tmux with its inline query', async t => {
  const { cli, exit, screen } = terminalProbe(t, { TERM_PROGRAM: 'tmux', SSH_TTY: '/dev/pts/1' }, true);
  await waitFor(() => screen().includes('\x1b[>0q'), 3000, 'version query');
  cli.stdin.write('\x1b[6;18;9t\x1bP>|tmux 3.7c\x1b\\\x1b[?62;c');
  const probe = await waitFor(() => screen().match(/a=q,t=d,[^;]*,i=(\d+);/), 3000, 'inline probe');
  assert.ok(screen().includes('\x1bPtmux;\x1b\x1b[>0q\x1b\\'));
  cli.stdin.write('\x1bP>|kitty(0.41.1)\x1b\\\x1b_Gi=' + probe[1] + ';OK\x1b\\\x1b[?62;c');
  assert.equal((await exit)[0], 0);
  assert.match(screen(), /Page image layer +background \(automatic\)/);
  assert.match(screen(), /Kitty graphics +confirmed/);
});

function localTmux(t) {
  const dir = mkdtempSync(join(tmpdir(), 'casty-tmux-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'tmux'), `#!/bin/sh
[ "$1" = display ] || exit 1
if [ -f "$HOME/attached" ]; then
  echo '0 0 on bottom 1 0 1 21 Rio 0.5.32'
else
  touch "$HOME/attached"
  echo '0 0 on bottom 1 0 1 20 kitty(0.41.1)'
fi
`, { mode: 0o755 });
  return { TMUX: '/tmp/casty-test,1,0', PATH: dir + ':' + process.env.PATH };
}

test('a tmux pane size alone releases startup without waiting out the outer deadline', async t => {
  const { cli, exit, screen } = terminalProbe(t, localTmux(t), true);
  await waitFor(() => screen().includes('\x1b[16t'), 3000, 'cell query');
  cli.stdin.write('\x1b[6;18;9t');
  await waitFor(() => screen().includes('a=q,t=d'), 600, 'doctor inline probe');
  cli.stdin.write('\x1b[?62;c');
  assert.equal((await exit)[0], 0);
  assert.match(screen(), /Page image layer +background \(automatic\)/, 'tmux identifies the client without XTVERSION');
});

test('a tmux client replaced during browser launch does not inherit startup layers', { skip: !shell, timeout: 15000 }, async t => {
  const { cli, exit, screen } = terminalProbe(t, localTmux(t));
  await waitFor(() => screen().includes('\x1b[>0q'), 3000, 'version query');
  cli.stdin.write('\x1b[6;18;9t\x1bP>|kitty(0.41.1)\x1b\\\x1b[?62;c');
  const frame = await waitFor(() => screen().match(/_Ga=T,[^;]*;/), 6000, 'first frame for Rio');
  assert.doesNotMatch(frame[0], /,z=/);
  cli.stdin.write('\x1b[?62;c\x11');
  assert.equal((await exit)[0], 0);
});

for (const [version, shift] of [['3.7.9', 10], ['3.7.10', 0]]) {
  test('point-based click alignment with a delayed iTerm2 ' + version + ' reply', async t => {
    const { cli, exit, screen } = terminalProbe(t, {}, true);
    await waitFor(() => screen().includes('\x1b[>0q'), 3000, 'version query');
    cli.stdin.write('\x1b]1337;ReportCellSize=18;9;2\x07\x1b[6;18;9t\x1b[4;414;730t');
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.ok(!screen().includes('a=q,t=d'));
    cli.stdin.write('\x1bP>|iTerm2 ' + version + '\x1b\\\x1b[?62;c');
    await waitFor(() => screen().includes('a=q,t=d'), 3000, 'doctor inline probe');
    cli.stdin.write('\x1b[?62;c');
    assert.equal((await exit)[0], 0);
    assert.ok(screen().includes('imageShiftX=' + shift));
  });
}

for (const tmux of [false, true]) {
  test('a split Rio XTVERSION overrides stale TERM_PROGRAM ' + (tmux ? 'through local tmux' : 'on a direct connection'),
    { skip: !shell, timeout: 15000 }, async t => {
      const { cli, exit, screen } = terminalProbe(t, {
        TERM_PROGRAM: 'ghostty', TMUX: tmux ? '/tmp/casty-test,1,0' : '', CASTY_TRANSPORT: tmux ? 'auto' : 'inline',
      });
      const query = tmux ? '\x1bPtmux;\x1b\x1b[>0q\x1b\\' : '\x1b[>0q';
      await waitFor(() => screen().includes(query), 3000, 'graphics terminal version query');
      const probe = screen().match(/_Ga=q,t=[sf],f=100,i=(\d+);/);
      if (tmux) assert.ok(probe);
      cli.stdin.write('\x1b[6;18;9t' + (probe ? '\x1b_Gi=' + probe[1] + ';OK\x1b\\' : ''));
      // Start the size grace, then split the version across its deadline.
      await new Promise(resolve => setTimeout(resolve, 10));
      cli.stdin.write('\x1bP>|Rio 0.');
      await new Promise(resolve => setTimeout(resolve, 120));
      cli.stdin.write('5.32\x1b\\\x1b[?62;4;6;22;52c');
      const frame = await waitFor(() => screen().match(/_Ga=T,[^;]*;/), 6000, 'visible Rio page');
      assert.doesNotMatch(frame[0], /,z=/);
      if (tmux) assert.match(frame[0], /,t=[sf],/);
      assert.equal(screen().split('\x1b[>0q').length, 2);
      cli.stdin.write('\x1b[?62;c\x11');
      assert.equal((await exit)[0], 0);
    });
}

test('startup negotiates pixel mouse reports without a terminal name', { skip: !shell, timeout: 15000 }, async t => {
  const { cli, exit, screen } = terminalProbe(t, { SSH_TTY: '/dev/pts/1' });
  await waitFor(() => screen().includes('\x1b[?1016$p'), 3000, 'pixel mode query');
  cli.stdin.write('\x1b[?1016;');
  cli.stdin.write('2$y\x1b[6;18;9t\x1b[?62;c');
  await waitFor(() => screen().includes('\x1b[?1016h'), 6000, 'pixel mouse enabled');
  cli.stdin.write('\x1b[?62;c\x11');
  assert.equal((await exit)[0], 0);
  assert.ok(screen().includes('\x1b[?1016l'));
});

test('SSH inside tmux measures the outer pane offset and keeps keyboard modes local', { skip: !shell, timeout: 15000 }, async t => {
  const { cli, exit, screen } = terminalProbe(t, { TERM_PROGRAM: 'ghostty', SSH_TTY: '/dev/pts/1' });
  await waitFor(() => screen().includes('\x1b[>0q'), 3000, 'version query');
  cli.stdin.write('\x1b]1337;ReportCellSize=18;9;2\x07\x1b[6;18;9t\x1bP>|tmu');
  cli.stdin.write('x 3.7c\x1b\\\x1b[?1;2;4c');
  const probe = '\x1bPtmux;\x1b\x1b[6n\x1b\\';
  await waitFor(() => screen().split(probe).length === 3, 2000, 'two outer cursor reports');
  assert.equal(screen().split('\x1b[>0q').length, 3, 'one query each for tmux and its outer terminal');
  assert.ok(screen().includes('\x1bPtmux;\x1b\x1b[>0q\x1b\\' + probe));
  cli.stdin.write('\x1bP>|Rio 0.6.0\x1b\\\x1b[3;37R\x1b[4;38R');
  await waitFor(() => screen().includes('\x1bPtmux;\x1b\x1b[3;37H\x1b\x1b_Ga=T'), 6000, 'positioned image');
  assert.doesNotMatch(screen(), /_Ga=T,[^;]*,z=/);
  assert.ok(screen().includes('\x1b[>4;1m\x1b[?1004h'));
  assert.ok(!screen().includes('\x1b[?1016h'));
  assert.ok(!screen().includes('\x1b[>1u') && !screen().includes('\x1b[>31u'));
  cli.stdin.write('\x1b[?62;c\x11');
  assert.equal((await exit)[0], 0);
  assert.ok(screen().includes('\x1b[?1004l\x1b[>4m'));
});
