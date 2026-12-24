import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from '../scripts/e2e/harness.mjs';

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('a rejected certificate is visible in the address bar and stays rejected on a second navigation',
  { skip: !shell, timeout: 20000 }, async t => {
    const home = mkdtempSync(join(tmpdir(), 'casty-cert-'));
    let cli, exited, server;
    t.after(async () => {
      if (cli?.exitCode === null) cli.kill();
      await exited;
      server?.close();
      rmSync(home, { recursive: true, force: true });
    });
    const key = join(home, 'key.pem'), cert = join(home, 'cert.pem');
    const result = spawnSync('openssl', ['req', '-x509', '-nodes', '-newkey', 'rsa:2048',
      '-days', '1', '-subj', '/CN=localhost', '-keyout', key, '-out', cert]);
    if (result.error?.code === 'ENOENT') return t.skip('openssl unavailable');
    assert.equal(result.status, 0, result.stderr.toString());
    let hits = 0;
    server = createServer({ key: readFileSync(key), cert: readFileSync(cert) },
      (req, res) => { hits++; res.end('unexpected'); }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'https://127.0.0.1:' + server.address().port + '/test';
    cli = spawn(process.execPath, ['--input-type=module', '-e',
      "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
      '--', '--headless-shell', shell, url], {
      env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline' },
    });
    exited = once(cli, 'exit');
    let output = '';
    for (const stream of [cli.stdout, cli.stderr]) stream.on('data', data => { output += data; });
    // Wait for the steady warning, not the intermediate redraw with a spinner.
    const failed = address => waitFor(() => output.replace(/\x1b\[[\d;]*m/g, '')
      .split(/ ! ERR_CERT_[A-Z_]+  /).slice(1).some(line => line.startsWith(address)), 5000);
    await failed(url);
    output = '';
    cli.stdin.write('\x1bl' + url + '2#section\r');
    await failed(url + '2');
    assert.equal(hits, 0);
  });
