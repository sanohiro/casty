import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from '../lib/cli.js';
import { findChrome } from '../lib/chrome.js';

test('exiting casty before DevTools is ready stops its headless shell', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-exit-test-'));
  const shell = join(dir, 'slow-shell');
  const marker = join(dir, 'pid');
  writeFileSync(shell, '#!/bin/sh\necho $$ > "$HOME/pid"\nexec sleep 15\n', { mode: 0o755 });
  const casty = spawn(process.execPath, ['bin/casty.js', '--headless-shell', shell], {
    env: { ...process.env, HOME: dir, CASTY_ENSURE_CHROME: '' }, stdio: 'ignore',
  });
  const exited = once(casty, 'exit');
  let pid;
  try {
    for (let i = 0; i < 150 && !existsSync(marker); i++) await delay(20);
    pid = Number(readFileSync(marker, 'utf8'));
    assert.ok(pid > 0);
    casty.kill('SIGTERM');
    await exited;
    for (let i = 0; i < 50; i++) {
      try { process.kill(pid, 0); }
      catch (err) {
        if (err.code !== 'ESRCH') throw err;
        pid = undefined;
        return;
      }
      await delay(20);
    }
    assert.fail('headless shell is still running after casty exited');
  } finally {
    casty.kill();
    if (pid > 0) { try { process.kill(pid); } catch {} }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('external shell path can precede or follow the URL', () => {
  const expected = { url: 'https://example.com', headlessShellPath: '/a path/headless_shell' };
  assert.deepEqual(parseArgs(['--headless-shell', expected.headlessShellPath, expected.url]), expected);
  assert.deepEqual(parseArgs([expected.url, '--headless-shell=' + expected.headlessShellPath]), expected);
  assert.deepEqual(parseArgs(['--headless-shell', expected.headlessShellPath]), { headlessShellPath: expected.headlessShellPath });
});

test('--mac-option is a flag before or after the URL', () => {
  assert.deepEqual(parseArgs(['--mac-option', 'example.com']), { macOption: true, url: 'example.com' });
  assert.deepEqual(parseArgs(['example.com', '--mac-option']), { url: 'example.com', macOption: true });
  assert.deepEqual(parseArgs(['--no-mac-option', 'example.com']), { macOption: false, url: 'example.com' });
});

test('--image-layer accepts a mode before or after a URL and with doctor', () => {
  assert.deepEqual(parseArgs(['--image-layer', 'normal', 'example.com']), { imageLayer: 'normal', url: 'example.com' });
  assert.deepEqual(parseArgs(['example.com', '--image-layer=background']), { url: 'example.com', imageLayer: 'background' });
  assert.deepEqual(parseArgs(['--image-layer=native']), { imageLayer: 'native' });
  assert.deepEqual(parseArgs(['doctor', '--image-layer=auto']), { doctor: true, imageLayer: 'auto' });
  assert.deepEqual(parseArgs(['--', '--image-layer=normal']), { url: '--image-layer=normal' });
  for (const args of [['--image-layer'], ['--image-layer='], ['--image-layer', 'other'], ['--image-layer', '--help']]) {
    assert.throws(() => parseArgs(args), /--image-layer requires auto, normal, background or native/);
  }
});

test('startup validates hand-edited settings and honors locale overrides', t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-config-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.casty'));
  writeFileSync(join(home, '.casty/config.json'), JSON.stringify({ media: 'false', mouseMode: '1002', format: 'pdf', videoDevice: 0 }));
  const load = locale => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { loadConfig } from './lib/config.js'; console.log(JSON.stringify(loadConfig()))"],
    { env: { ...process.env, HOME: home, LC_ALL: locale, LC_MESSAGES: 'fr_FR.UTF-8', LANG: 'en_US.UTF-8' } }));
  const config = load('ja_JP.UTF-8');
  assert.equal(load('fil_PH.UTF-8').language, 'fil-PH');
  assert.equal(config.language, 'ja-JP');
  assert.equal(config.media, false);
  assert.equal(config.mouseMode, 1002);
  assert.equal(config.format, 'auto');
  assert.equal(config.videoDevice, 0);
  writeFileSync(join(home, '.casty/config.json'), JSON.stringify({ language: 'de-DE' }));
  assert.equal(load('C').language, 'de-DE');
});

test('the startup locale matches Intl for C locales and falls back without ICU', () => {
  for (const [locale, flags, setup = ''] of [
    ['C', []], ['C.UTF-8', []], ['C@calendar=buddhist', []],
    ['C', ['--no-experimental-global-navigator']], ['C@calendar=buddhist', [], 'delete globalThis.Intl;'],
  ]) {
    execFileSync(process.execPath, [...flags, '--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      ${setup}
      const { DEFAULTS } = await import('./lib/config.js');
      assert.equal(DEFAULTS.language, globalThis.Intl?.DateTimeFormat().resolvedOptions().locale ?? 'en-US');
    `], { env: { ...process.env, LC_ALL: locale } });
  }
});

test('image layer overrides apply to one window and survive terminal identification', t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-layer-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.casty'));
  const path = join(home, '.casty/config.json');
  function read(layer) {
    return execFileSync(process.execPath, ['--input-type=module', '-e', `
      import * as kitty from './lib/kitty.js';
      kitty.setImageLayers('unknown 1.0');
      const unknown = kitty.imageLayer;
      kitty.setImageLayers('kitty(0.41.1)');
      console.log(unknown, kitty.imageLayer);
    `], { encoding: 'utf8', env: { ...process.env, HOME: home, CASTY_IMAGE_LAYER: layer, TMUX: '' } }).trim();
  }
  assert.equal(read(), 'normal normal');
  writeFileSync(path, JSON.stringify({ imageLayer: 'invalid' }));
  assert.equal(read(), 'normal normal');
  writeFileSync(path, JSON.stringify({ imageLayer: 'auto' }));
  assert.equal(read(), 'normal background');
  writeFileSync(path, JSON.stringify({ imageLayer: 'background' }));
  assert.equal(read('invalid'), 'background background');
  assert.equal(read('auto'), 'normal background');
  assert.equal(read('normal'), 'normal normal');
  assert.equal(read(), 'background background');
});

test('adaptive resolution defaults on and each window can override the saved boolean', t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-resolution-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.casty'));
  const path = join(home, '.casty/config.json');
  function read(override) {
    const env = { ...process.env, HOME: home };
    delete env.CASTY_ADAPTIVE_RESOLUTION;
    if (override !== undefined) env.CASTY_ADAPTIVE_RESOLUTION = override;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { loadConfig } from './lib/config.js'; console.log(loadConfig().adaptiveResolution)"], { env }));
  }
  assert.equal(read(), true);
  writeFileSync(path, JSON.stringify({ adaptiveResolution: 'false' }));
  assert.equal(read(), true);
  writeFileSync(path, JSON.stringify({ adaptiveResolution: false }));
  assert.equal(read(), false);
  assert.equal(read('1'), true);
  assert.equal(read('invalid'), false);
  writeFileSync(path, JSON.stringify({ adaptiveResolution: true }));
  assert.equal(read('0'), false);
  assert.equal(read(), true);
  assert.equal(read('invalid'), true);
});

test('invalid command-line arguments fail rather than selecting a different browser', () => {
  for (const args of [['--headless-shell'], ['--headless-shell='], ['--headless-shell', '--help'], ['--unknown'], ['a', 'b']]) {
    assert.throws(() => parseArgs(args));
  }
});

test('an explicit executable wins over managed downloads; invalid paths fail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-shell-test-'));
  try {
    const bin = join(dir, 'custom headless shell');
    writeFileSync(bin, '#!/bin/sh\nexit 0\n');
    chmodSync(bin, 0o755);
    assert.equal(findChrome(bin), bin);
    chmodSync(bin, 0o644);
    assert.throws(() => findChrome(bin), /not executable/);
    assert.throws(() => findChrome(dir), /not executable/);
    assert.throws(() => findChrome(join(dir, 'missing')), /not executable/);
    assert.throws(() => findChrome(false), /must be a string/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('both entry points handle help before invoking the browser installer', () => {
  for (const [bin, args] of [[process.execPath, ['bin/casty.js']], ['bash', ['bin/casty']]]) {
    const output = execFileSync(bin, [...args, '--help'], { encoding: 'utf8' });
    assert.match(output, /--headless-shell PATH/);
    assert.doesNotMatch(output, /Installing/);
  }
});

test('startup uses config or CLI precedence and skips the managed installer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-startup-test-'));
  try {
    mkdirSync(join(dir, '.casty'));
    const chosen = join(dir, 'chosen.json');
    const configShell = join(dir, 'configured-shell');
    const cliShell = join(dir, 'cli-shell');
    for (const bin of [configShell, cliShell]) {
      writeFileSync(bin, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(chosen)}, JSON.stringify(process.argv));\nprocess.exit(1);\n`);
      chmodSync(bin, 0o755);
    }
    // A mistakenly invoked installer must fail before it can download anything.
    const bash = join(dir, 'bash');
    writeFileSync(bash, '#!/bin/sh\nexit 99\n');
    chmodSync(bash, 0o755);
    writeFileSync(join(dir, '.casty', 'config.json'), JSON.stringify({ headlessShellPath: configShell }));
    for (const [args, expected] of [[[], configShell], [['--headless-shell', cliShell], cliShell]]) {
      rmSync(chosen, { force: true });
      const source = `
        import os from 'node:os';
        import { syncBuiltinESMExports } from 'node:module';
        os.homedir = () => ${JSON.stringify(dir)};
        syncBuiltinESMExports();
        process.argv = [process.execPath, 'casty', ...${JSON.stringify(args)}];
        await import(${JSON.stringify(new URL('../bin/casty.js', import.meta.url).href)});
      `;
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
        encoding: 'utf8', timeout: 5000, env: { ...process.env, PATH: dir, CASTY_ENSURE_CHROME: '' },
      });
      assert.equal(result.status, 1, result.stderr);
      assert.doesNotMatch(result.stderr, /installation failed|Installing/);
      const argv = JSON.parse(readFileSync(chosen, 'utf8'));
      assert.equal(argv[1], expected);
      assert.ok(argv.includes('--force-device-scale-factor=1.25'));
      assert.ok(!argv.includes('--headless=new'));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('compile cache support is optional and respects explicit cache settings', () => {
  const env = { ...process.env };
  for (const name of ['NODE_COMPILE_CACHE', 'NODE_DISABLE_COMPILE_CACHE', 'NODE_V8_COVERAGE']) delete env[name];
  const stub = `
    import mod from 'node:module';
    mod.enableCompileCache = () => { console.error('cache attempt'); throw Error('unsupported'); };
  `;
  for (const disabled of [true, false]) {
    const result = spawnSync(process.execPath, [
      '--import', 'data:text/javascript,' + encodeURIComponent(stub),
      'bin/casty.js', '--headless-shell', '/nonexistent-casty-test-shell',
    ], { encoding: 'utf8', env: disabled ? { ...env, NODE_DISABLE_COMPILE_CACHE: '1' } : env });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Headless shell is not executable/);
    assert.equal(result.stderr.includes('cache attempt'), !disabled);
  }
});

test('doctor is a command unless passed after the option terminator', () => {
  assert.deepEqual(parseArgs(['doctor', '--headless-shell', '/tmp/external']), { doctor: true, headlessShellPath: '/tmp/external' });
  assert.deepEqual(parseArgs(['--', 'doctor']), { url: 'doctor' });
  assert.throws(() => parseArgs(['doctor', 'other']), /Unexpected argument/);
});

test('redirected doctor skips terminal probes, browser launch and installation', t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-doctor-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, TERM_PROGRAM: 'bad\x1b[2J\nname', CASTY_ENSURE_CHROME: '' };
  const run = (...args) => spawnSync(process.execPath, ['bin/casty.js', 'doctor', ...args],
    { env, encoding: 'utf8', timeout: 5000 });
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /Not installed/);
  assert.doesNotMatch(missing.stdout, /Installed Chrome/);
  assert.match(missing.stdout, /Terminal probes +Skipped/);
  assert.doesNotMatch(missing.stdout, /\x1b/);
  assert.ok(!existsSync(join(home, '.casty')));
  const shell = join(home, 'shell');
  writeFileSync(shell, '#!/bin/sh\ntouch "$HOME/launched"\n', { mode: 0o755 });
  const external = run('--headless-shell', shell);
  assert.ok(external.stdout.includes(shell));
  assert.doesNotMatch(external.stdout, /Installed Chrome|Last update check/);
  assert.ok(!existsSync(join(home, 'launched')));
  assert.match(run('--headless-shell', shell + '-missing').stdout, /not executable/);

  const dir = join(home, '.casty', 'browsers', 'chromium_headless_shell-1208', 'chrome-linux');
  mkdirSync(dir, { recursive: true });
  const managed = join(dir, 'headless_shell');
  writeFileSync(managed, '#!/bin/sh\n[ "$1" = --version ] || exit 1\necho "Chromium 145.0.7632.0"\n', { mode: 0o755 });
  assert.match(run().stdout, /Installed Chrome +145\.0\.7632\.0\n/);
  assert.match(run().stdout, /Last update check +unknown/);
  writeFileSync(join(home, '.casty', '.update-check'), '');
  assert.match(run().stdout, /Last update check +\d{4}-\d\d-\d\dT/);
  writeFileSync(managed, '#!/bin/sh\nexit 1\n');
  assert.match(run().stdout, /Installed Chrome +unknown\n/);
});

test('doctor checks inline graphics independently from SSH selection and reports keyboard events', t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-probes-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const stub = String.raw`
    import { writeSync } from 'node:fs';
    const { stdin, stdout } = process;
    stdin.isTTY = stdout.isTTY = true;
    stdin.isRaw = !!process.env.REPLY;
    stdin.setRawMode = raw => { stdin.isRaw = raw; };
    const write = stdout.write.bind(stdout);
    process.on('beforeExit', () => {
      process.once('exit', () => writeSync(1, 'Raw mode at exit ' + stdin.isRaw));
    });
    stdout.write = data => {
      if (!data.startsWith('\x1b')) return write(data);
      let reply;
      if (data.includes('\x1b[16t')) reply = '\x1b[?997;1n\x1b[6;20;10t\x1b[?0u';
      else if (data.includes('\x1b[>31u')) reply = '\x1b[?31u';
      else if (data.includes('a=q,t=d')) reply = process.env.REPLY ? '\x1b_Gi=999;OK\x1b\\\x1b_Gi=' + data.match(/i=(\d+)/)[1] + ';OK\x1b\\' : '';
      else throw Error('unexpected terminal output');
      queueMicrotask(() => {
        stdin.emit('data', reply.slice(0, 5));
        stdin.emit('data', reply.slice(5) + '\x1b[?62c');
      });
      return true;
    };
  `;
  for (const REPLY of ['', 'yes']) {
    const env = { ...process.env, HOME: home, REPLY, SSH_CONNECTION: 'test', TMUX: '', ZELLIJ: '', HERDR_PANE_ID: '', CASTY_TRANSPORT: 'shm' };
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub), 'bin/casty.js', 'doctor'],
      { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('Raw mode at exit ' + !!REPLY), result.stdout);
    assert.match(result.stdout, /Kitty keyboard +flags 31/);
    assert.match(result.stdout, /Image transfer +inline/);
    assert.match(result.stdout, /zoom 1.25x/);
    assert.match(result.stdout, /Color scheme +dark/);
    assert.match(result.stdout, REPLY ? /Kitty graphics +confirmed/ : /Kitty graphics +No confirmation/);
  }
});
