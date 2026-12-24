import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from '../scripts/e2e/harness.mjs';
import { authInput } from '../lib/auth-input.js';
import { textWidth } from '../lib/urlbar.js';

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('Basic auth in a real window handles cancellation, redirects and retry on a new tab POST', { skip: !shell, timeout: 25000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-basic-'));
  const hits = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const ok = req.headers.authorization === 'Basic ' + Buffer.from('test:fixture:pass').toString('base64');
    hits.push([req.url, ok, req.method, body]);
    if (req.url === '/go') {
      res.writeHead(302, { Location: '/private' });
      return res.end();
    }
    if (req.url === '/private' && !ok) {
      res.writeHead(401, { 'Content-Type': 'text/html', 'WWW-Authenticate': 'Basic realm="hidden-realm"' });
      return res.end(`<title>Cancelled</title>
        <form method="post" action="/private" target="_blank"><input name="a" value="sent"></form>
        <script>onkeydown = () => document.forms[0].submit(); onload = () => fetch('/denied')</script>`);
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Granted</title>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const cli = spawn(process.execPath, ['--input-type=module', '-e',
    "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
    '--', '--headless-shell', shell, 'http://' + host + '/go'], {
    env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline' },
  });
  const exited = once(cli, 'exit');
  t.after(async () => {
    if (cli.exitCode === null) cli.kill();
    await exited;
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  let output = '';
  for (const stream of [cli.stdout, cli.stderr]) stream.on('data', data => { output += data; });
  const prompt = () => waitFor(() => output.includes(host + '  User > '), 5000);
  await prompt();
  assert.match(output, /\[Basic HTTP\]/);
  cli.stdin.write('\x03');
  await waitFor(() => hits.some(([path]) => path === '/denied'), 5000);
  output = '';
  cli.stdin.write('x');
  await prompt();
  cli.stdin.write('test\rwrong-secret');
  await waitFor(() => output.includes('Password > ************'), 5000);
  assert.doesNotMatch(output, /wrong-secret|hidden-realm/);
  output = '';
  cli.stdin.write('\r');
  await prompt();
  cli.stdin.write('test\rfixture:pass\r');
  await waitFor(() => hits.some(([path, ok]) => path === '/private' && ok), 5000);
  assert.doesNotMatch(output, /fixture:pass|hidden-realm/);
  assert.deepEqual(hits.filter(([path]) => path === '/private'), [
    ['/private', false, 'GET', ''],
    ['/private', false, 'POST', 'a=sent'],
    ['/private', false, 'POST', 'a=sent'],
    ['/private', true, 'POST', 'a=sent'],
  ]);
  cli.stdin.write('\x11');
  await exited;
});

test('the Basic row drops the label before the host and confirms a hidden host once', () => {
  for (const cols of [13, 14, 32, 34, 35, 36, 38, 39, 40, 42, 43, 46, 47, 80]) {
    let sent;
    const auth = authInput(new URL('https://admin.example.com'), value => { sent = value; }, () => {}, () => {});
    const render = () => {
      const row = auth.line(cols).replace(/\x1b\[[0-9]+m/g, '');
      assert.equal(textWidth(row), cols);
      return row;
    };
    let row = render();
    if (cols < 14) { assert.match(row, /Resize/); continue; }
    if (cols < 35) {
      let pages = 0;
      while (!auth.editable()) {
        assert(++pages <= 3);
        auth.key('\r');
        row = render();
      }
    }
    assert.equal(row.includes('[Basic]'), cols >= 43);
    assert.equal(row.includes('admin.example.com'), cols >= 35);
    auth.key('a:b');
    auth.key('あ');
    auth.key('\r');
    row = render();
    assert.equal(row.includes('[Basic]'), cols >= 47);
    assert.equal(row.includes('admin.example.com'), cols >= 39);
    auth.insert('e\u0301x');
    auth.key('\x7f');
    assert.match(render(), /Password > \*/);
    auth.line(10);
    auth.key('\r');
    assert.equal(sent, undefined);
    render();
    auth.key('\r');
    assert.deepEqual(sent, { username: 'あ', password: 'e\u0301' });
  }
});

test('HTTP warning stays visible through paging, resize and password input', () => {
  const auth = authInput(new URL('http://[2001:db8::1]:8080'), () => {}, () => {}, () => {});
  assert.match(auth.line(20), /Resize/);
  assert.match(auth.line(22), /^\[HTTP\] .*2001/);
  auth.key('\r');
  assert.match(auth.line(22), /8080/);
  auth.key('\r');
  assert.match(auth.line(22), /^\[HTTP\] User/);
  auth.key('\r');
  assert.match(auth.line(30), /^\[HTTP\] Password/);
  assert.match(auth.line(80), /^\[Basic HTTP\] \[2001:db8::1\]:8080  Password/);
});

test('a short host confirmation never clips the Enter hint', () => {
  const auth = authInput(new URL('https://admin.example.com'), () => {}, () => {}, () => {});
  for (let cols = 21; cols <= 26; cols++) {
    const row = auth.line(cols);
    assert.equal(textWidth(row), cols);
    assert.match(row.trimEnd(), /^admin\.example\.com +(?:↵|\[Enter\])$/);
  }
});
