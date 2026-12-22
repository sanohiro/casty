import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { claimDirectory, launchChrome } from '../lib/chrome.js';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Create a fake chrome-headless-shell binary
function createFakeBin(dir, version, { corrupt = false } = {}) {
  const versionDir = join(dir, `chrome-headless-shell-${version}`);
  mkdirSync(versionDir, { recursive: true });
  const binPath = join(versionDir, 'chrome-headless-shell');
  if (corrupt) {
    writeFileSync(binPath, 'CORRUPT_BINARY_DATA');
    chmodSync(binPath, 0o755);
  } else {
    writeFileSync(binPath, `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "HeadlessChrome/${version}"
  exit 0
fi
exit 0
`);
    chmodSync(binPath, 0o755);
  }
  return binPath;
}

test('corrupt binary fails --version check', () => {
  const dir = join(tmpdir(), `casty-test-${Date.now()}-corrupt`);
  mkdirSync(dir, { recursive: true });
  try {
    createFakeBin(dir, '146.0.7680.80', { corrupt: true });
    const binPath = join(dir, 'chrome-headless-shell-146.0.7680.80', 'chrome-headless-shell');

    let threw = false;
    try {
      execFileSync(binPath, ['--version'], { stdio: 'pipe', timeout: 5000 });
    } catch {
      threw = true;
    }
    assert.ok(threw, 'corrupt binary should fail --version');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('valid binary passes --version check', () => {
  const dir = join(tmpdir(), `casty-test-${Date.now()}-valid`);
  mkdirSync(dir, { recursive: true });
  try {
    const binPath = createFakeBin(dir, '146.0.7680.80');
    const output = execFileSync(binPath, ['--version'], { encoding: 'utf8', timeout: 5000 });
    assert.ok(output.includes('146.0.7680.80'), 'should output version string');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unzip failure is detectable by exit code', () => {
  let threw = false;
  try {
    execFileSync('unzip', ['-q', '/nonexistent.zip', '-d', '/tmp'], { stdio: 'pipe' });
  } catch {
    threw = true;
  }
  assert.ok(threw, 'unzip with nonexistent file should fail');
});

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('a repeated claim in the same process preserves its live owner', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-claim-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claim = () => claimDirectory(dir, process.pid, () => new Error('busy'));
  const release = await claim();
  await assert.rejects(claim, /busy/);
  assert.ok(existsSync(release.path));
  release();
  (await claim())();
});

test('a claim whose PID now belongs to an unrelated process is stale', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-reused-pid-'));
  const wait = 'setTimeout(() => {}, 30000)';
  const other = spawn(process.execPath, ['-e', wait]);
  const chrome = spawn(process.execPath, ['-e', wait, '--', '--remote-debugging-pipe']);
  t.after(() => { other.kill(); chrome.kill(); rmSync(dir, { recursive: true, force: true }); });
  await Promise.all([once(other, 'spawn'), once(chrome, 'spawn')]);
  const claim = () => claimDirectory(dir, process.pid, () => new Error('busy'));
  mkdirSync(join(dir, `${chrome.pid}-AbCdEf-active`));
  await assert.rejects(claim, /busy/);
  rmSync(join(dir, `${chrome.pid}-AbCdEf-active`), { recursive: true });
  mkdirSync(join(dir, `${other.pid}-AbCdEf-active`));
  (await claim())();
  assert.ok(!existsSync(join(dir, `${other.pid}-AbCdEf-active`)));
});

test('a competing launch leaves the live profile alone and Chrome exit releases it', { skip: !shell }, async t => {
  const profile = mkdtempSync(join(tmpdir(), 'casty-claim-'));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const launch = () => launchChrome({ userDataDir: profile, headlessShellPath: shell });
  const locks = join(profile, '.casty-running');
  mkdirSync(locks);
  mkdirSync(join(locks, '2147483647-stale'));
  const first = await launch();
  try {
    const cache = join(profile, 'Default', 'Cache');
    mkdirSync(cache, { recursive: true });
    const sentinel = join(cache, 'casty-test');
    writeFileSync(sentinel, '');
    await assert.rejects(async () => launch(), /profile is already in use/);
    assert.ok(existsSync(sentinel));
  } finally {
    const exited = once(first.proc, 'exit');
    first.proc.kill();
    await exited;
  }
  const next = await launch();
  const exited = once(next.proc, 'exit');
  next.proc.kill();
  await exited;
});
