import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = promisify(execFile);

test('overlapping managed installs publish one verified shell and clean failed staging directories', async t => {
  const home = await mkdtemp(join(tmpdir(), 'casty-install-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = join(home, 'tools'), browsers = join(home, '.casty', 'browsers');
  await mkdir(bin);
  const command = (name, script) => writeFile(join(bin, name), '#!/bin/sh\n' + script, { mode: 0o755 });
  await command('npx', 'exit 97');
  await command('uname', 'case "$1" in -s) echo Linux ;; *) echo x86_64 ;; esac\n');
  const metadata = version => JSON.stringify({ channels: { Stable: {
    version, downloads: { 'chrome-headless-shell': [{ platform: 'linux64', url: 'https://example.test/archive' }] },
  } } });
  const manifest = join(home, 'manifest');
  await writeFile(manifest, metadata('1.0.0.1'));
  await command('curl', 'case "$*" in *googlechromelabs*) cat "$HOME/manifest" ;; *) echo archive >> "$HOME/downloads"; sleep 0.2 ;; esac\n');
  await command('unzip', [
    'test ! -e "$HOME/broken" || exit 1',
    'mkdir "$4/chrome-headless-shell-linux64"',
    'printf "#!/bin/sh\\nexit 0\\n" > "$4/chrome-headless-shell-linux64/chrome-headless-shell"',
  ].join('\n'));
  await mkdir(join(browsers, '.install.killed'), { recursive: true });
  const install = () => run('bash', ['bin/casty'], { env: { ...process.env, HOME: home, CASTY_ENSURE_CHROME: '1', PATH: bin + ':' + process.env.PATH } });
  await Promise.all([install(), install()]);
  assert.equal((await readFile(join(home, 'downloads'), 'utf8')).trim(), 'archive');
  assert.deepEqual(await readdir(join(browsers, 'chrome-headless-shell-1.0.0.1')), ['chrome-headless-shell']);
  await rm(join(home, '.casty', '.update-check'));
  await writeFile(manifest, metadata('1.0.0.2'));
  await writeFile(join(home, 'broken'), '');
  await assert.rejects(install);
  assert.deepEqual((await readdir(browsers)).sort(), ['.updating', 'chrome-headless-shell-1.0.0.1']);
  assert.deepEqual(await readdir(join(browsers, '.updating')), []);

  const shell = join(browsers, 'chrome-headless-shell-1.0.0.1', 'chrome-headless-shell');
  await chmod(shell, 0o644);
  await writeFile(manifest, metadata('1.0.0.1'));
  await assert.rejects(install);
  assert.match(await readFile(shell, 'utf8'), /exit 0/);
  await rm(join(home, 'broken'));
  await Promise.all([install(), install()]);
  await run(shell, ['--version']);
  assert.deepEqual(await readdir(join(browsers, 'chrome-headless-shell-1.0.0.1')), ['chrome-headless-shell']);
  assert.deepEqual((await readdir(browsers)).sort(), ['.updating', 'chrome-headless-shell-1.0.0.1']);
});

test('an ARM64 update keeps an active Linux shell and the previous generation', async t => {
  const home = await mkdtemp(join(tmpdir(), 'casty-install-arm-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = join(home, 'tools'), browsers = join(home, '.casty', 'browsers');
  await mkdir(bin);
  const fake = (name, script) => writeFile(join(bin, name), '#!/bin/sh\n' + script, { mode: 0o755 });
  await fake('curl', 'exit 97');
  await fake('uname', 'case "$1" in -s) echo Linux ;; *) echo aarch64 ;; esac');
  await fake('npx', [
    'test "$PLAYWRIGHT_SKIP_BROWSER_GC" = 1 || exit 1',
    'test "$2" = playwright@latest || exit 1',
    'dir="$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-300"',
    'mkdir -p "$dir" && touch "$dir/headless_shell" && chmod +x "$dir/headless_shell"',
  ].join('\n'));
  const chrome = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '--', '--remote-debugging-pipe']);
  t.after(() => chrome.kill());
  const claim = join(home, '.casty/profile/.casty-running', chrome.pid + '-test-active');
  await mkdir(claim, { recursive: true });
  for (const version of [100, 200]) {
    const dir = join(browsers, 'chromium_headless_shell-' + version);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'headless_shell'), '', { mode: 0o755 });
  }
  const install = () => run('bash', ['bin/casty'], { env: { ...process.env, HOME: home, PATH: bin + ':' + process.env.PATH, CASTY_ENSURE_CHROME: '1' } });
  await install();
  const versions = async () => (await readdir(browsers)).filter(name => name.startsWith('chromium_'));
  assert.equal((await versions()).length, 3);
  await rm(claim, { recursive: true });
  await mkdir(join(home, '.casty/profile/.casty-running/2147483647-test-active'));
  await install();
  assert.deepEqual((await versions()).sort(), ['chromium_headless_shell-200', 'chromium_headless_shell-300']);
});
