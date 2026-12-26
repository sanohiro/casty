import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from '../scripts/e2e/harness.mjs';

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('local HTTP works before and after a failed link and a failed address entry',
  { skip: !shell, timeout: 30000 }, async t => {
    const home = mkdtempSync(join(tmpdir(), 'casty-nav-'));
    let cli, exited, focused, visits = 0;
    const server = createServer((req, res) => {
      if (req.url === '/closed') return req.socket.destroy();
      if (req.url === '/') visits++;
      if (req.url === '/focused') focused = true;
      res.writeHead(200, { 'Content-Type':'text/html', 'Cache-Control':'no-store' });
      res.end('<a autofocus onfocus="fetch(\'/focused\')" href="/closed">Local link</a>');
    }).listen(0, '127.0.0.1');
    t.after(async () => {
      if (cli?.exitCode === null) cli.kill();
      await exited;
      server.close();
      rmSync(home, { recursive:true, force:true });
    });
    await once(server,'listening');
    const local = 'http://127.0.0.1:' + server.address().port + '/';
    cli = spawn(process.execPath, ['--input-type=module', '-e',
      "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
      '--', '--headless-shell', shell, local], {
      env: { ...process.env, HOME:home, TMUX:'', TERM_PROGRAM:'bcon', CASTY_TRANSPORT:'inline' },
    });
    exited = once(cli,'exit');
    let output = '';
    for (const stream of [cli.stdout, cli.stderr]) stream.on('data', data => { output += data; });
    const shown = text => waitFor(() => output.replace(/\x1b\[[\d;]*m/g, '').includes(text), 5000);
    await shown('   ' + local);
    // Autofocus can follow the load event, and Enter needs the link.
    await waitFor(() => focused, 5000, 'autofocused link');
    output = '';
    cli.stdin.write('\r');
    await shown(' ! ERR_EMPTY_RESPONSE  ' + local + 'closed');
    output = '';
    cli.stdin.write('\x1b[1;3D');
    await shown('   ' + local);
    output = '';
    cli.stdin.write('\x1blhttp://127.0.0.1:1/typed\r');
    await shown(' ! ERR_UNSAFE_PORT  http://127.0.0.1:1/typed');
    output = '';
    cli.stdin.write('\x1bl' + local + '\r');
    await shown('   ' + local);
    assert.ok(visits >= 2);
  });
