import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs in the test page. Report only after the write transaction commits.
async function visit() {
  const write = location.pathname === '/write';
  if (write) localStorage.setItem('message', 'local value');
  let record = null;
  if (write || (await indexedDB.databases()).some(db => db.name === 'notes')) {
    record = await new Promise((resolve, reject) => {
      const open = indexedDB.open('notes', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('messages');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('messages', write ? 'readwrite' : 'readonly');
        const store = tx.objectStore('messages');
        if (write) store.put('indexed value', 'message');
        const read = store.get('message');
        tx.oncomplete = () => { db.close(); resolve(read.result); };
        tx.onabort = () => reject(tx.error);
      };
    });
  }
  return { record, local: localStorage.getItem('message') };
}

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('site data survives a Ctrl+Q restart with the same profile', { skip: !shell, timeout: 45000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'casty-persistence-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/report') {
      res.end();
      server.emit('report', {
        ...JSON.parse(url.searchParams.get('data')),
        cookies: (req.headers.cookie || '').split('; ').filter(Boolean).sort(),
      });
      return;
    }
    if (url.pathname === '/write') res.setHeader('Set-Cookie', [
      'saved=yes; Path=/; Max-Age=3600; HttpOnly', 'session=yes; Path=/; HttpOnly',
    ]);
    res.setHeader('Content-Type', 'text/html');
    res.end(`<script>
      (${visit})().catch(e => ({ error: String(e) })).then(data =>
        fetch('/report?' + new URLSearchParams({ data: JSON.stringify(data) })));
    </script>`);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });

  async function run(path) {
    const signal = AbortSignal.timeout(15000);
    const report = once(server, 'report', { signal });
    const cli = spawn(process.execPath, ['--input-type=module', '-e',
      "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
      '--', '--headless-shell', shell, `http://127.0.0.1:${server.address().port}/${path}`], {
      env: { ...process.env, HOME: home, TMUX: '', CASTY_TRANSPORT: 'inline' },
    });
    cli.stdout.resume();
    let stderr = '';
    cli.stderr.on('data', chunk => { stderr += chunk; });
    const exited = once(cli, 'exit');
    try {
      const [data] = await Promise.race([report, exited.then(() => { throw new Error(stderr); })]);
      cli.stdin.write('\x11'); // Ctrl+Q
      const [code] = await once(cli, 'exit', { signal });
      assert.equal(code, 0, stderr);
      return data;
    } finally {
      if (cli.exitCode === null && cli.signalCode === null) cli.kill();
      await exited;
    }
  }

  const stored = { record: 'indexed value', local: 'local value' };
  assert.deepEqual(await run('write'), { ...stored, cookies: ['saved=yes', 'session=yes'] });
  assert.deepEqual(await run('read'), { ...stored, cookies: ['saved=yes'] });
});
