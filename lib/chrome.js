// Chrome process launch and binary detection

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, rmSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, statSync, accessSync, constants } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const BROWSERS_DIR = join(homedir(), '.casty', 'browsers');
const IS_ARM_LINUX = process.platform === 'linux' && process.arch === 'arm64';

// Recursively search for headless shell binary in a Playwright-style directory
// Binary name varies by version: chrome-headless-shell or headless_shell
// Sort directory names like "chrome-headless-shell-146.0.7680.153" newest first
function compareVersionDesc(a, b) {
  const va = a.match(/\d+/g)?.map(Number) || [];
  const vb = b.match(/\d+/g)?.map(Number) || [];
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? -1) - (va[i] ?? -1);
    if (d) return d;
  }
  return b.localeCompare(a);
}

// The installer holds the update claim. The last window retries after Chrome exits.
export function pruneIdleBrowsers() {
  if (!existsSync(BROWSERS_DIR)) return;
  const running = join(homedir(), '.casty', 'profile', '.casty-running');
  const dirs = readdirSync(BROWSERS_DIR, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  const outdated = [];
  for (const prefix of ['chrome-headless-shell-', 'chromium_headless_shell-', 'ffmpeg-']) {
    const versions = dirs.filter(name => name.startsWith(prefix) && /^\d+(?:\.\d+)*$/.test(name.slice(prefix.length)))
      .sort(compareVersionDesc);
    outdated.push(...versions.slice(2));
  }
  if (outdated.length && existsSync(running) && readdirSync(running).some(name => {
    const claim = /^(\d+)-[a-zA-Z0-9]+-active$/.exec(name);
    return claim && ownerAlive(Number(claim[1]));
  })) return;
  for (const old of outdated) rmSync(join(BROWSERS_DIR, old), { recursive: true, force: true });
  rmSync(join(BROWSERS_DIR, '.prune-pending'), { force: true });
}

function executable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch { return false; }
}

const HEADLESS_BINS = ['chrome-headless-shell', 'headless_shell'];
function findBinInDir(base) {
  try {
    for (const name of HEADLESS_BINS) {
      // Check directly under base
      const direct = join(base, name);
      if (executable(direct)) return direct;
    }
    // Search subdirectories
    for (const sub of readdirSync(base)) {
      for (const name of HEADLESS_BINS) {
        const bin = join(base, sub, name);
        if (executable(bin)) return bin;
      }
    }
  } catch {}
  return null;
}

// Use an explicitly selected headless shell or a casty-managed download.
export function findChrome(headlessShellPath = '') {
  if (typeof headlessShellPath !== 'string') throw new Error('headlessShellPath must be a string');
  if (headlessShellPath) {
    const bin = resolve(headlessShellPath.startsWith('~/')
      ? join(homedir(), headlessShellPath.slice(2)) : headlessShellPath);
    if (!executable(bin)) throw new Error(`Headless shell is not executable: ${bin}`);
    return { bin, headless: false };
  }
  if (existsSync(BROWSERS_DIR)) {
    // Newest first: compare version suffixes numerically ("153" > "80")
    const entries = readdirSync(BROWSERS_DIR).sort(compareVersionDesc);

    // 1. Chrome for Testing headless-shell (x86_64 only, skip ARM64 Linux)
    if (!IS_ARM_LINUX) {
      for (const dir of entries) {
        if (!dir.startsWith('chrome-headless-shell-')) continue;
        const bin = join(BROWSERS_DIR, dir, 'chrome-headless-shell');
        if (executable(bin)) return { bin, headless: false };
      }
    }

    // 2. Playwright format (all platforms)
    for (const dir of entries) {
      if (!dir.startsWith('chromium_headless_shell-')) continue;
      const bin = findBinInDir(join(BROWSERS_DIR, dir));
      if (bin) return { bin, headless: false };
    }
  }

  return null;
}

// Remove only rebuildable browser caches. Other entries can hold site data,
// including IndexedDB, service workers, and the cookie database and its journal.
// Rename synchronously so Chrome starts with clean caches in O(1), then remove in the background.
function cleanProfile(userDataDir) {
  const def = join(userDataDir, 'Default');
  if (!existsSync(def)) return;
  let trash;
  for (const cache of ['Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache']) {
    const src = join(def, cache);
    if (!existsSync(src)) continue;
    try {
      trash ??= mkdtempSync(join(def, '.casty-trash-'));
      renameSync(src, join(trash, cache));
    } catch {
      try { rmSync(src, { recursive: true, force: true }); } catch {}
    }
  }
  try {
    for (const entry of readdirSync(def)) {
      if (entry.startsWith('.casty-trash-')) {
        void rm(join(def, entry), { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {}
}

const ownerCommand = /window-host\.js|--remote-debugging-|bin\/casty(?:\s|$)/;
function ownerAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try { process.kill(pid, 0); }
  catch (err) {
    if (err.code === 'ESRCH') return false;
    if (err.code !== 'EPERM') throw err;
  }
  // A container's init may not reap Chrome after the host dies.
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
      if (stat[stat.lastIndexOf(')') + 2] === 'Z') return false;
      const args = readFileSync('/proc/' + pid + '/cmdline', 'utf8').replaceAll('\0', ' ').trim();
      if (args) return ownerCommand.test(args);
    } catch {}
  }
  // After a crash or reboot an unrelated process can own the PID. Start times
  // shift with clock corrections, so identify our host, Chrome and installer
  // by command line. Without an answer, assume that the owner is running.
  const command = spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 });
  const args = command.status === 0 ? command.stdout.trim() : '';
  return !args || ownerCommand.test(args);
}

// Publish before scanning so two launches cannot both win. A new host gives
// the previous Chrome a short grace period to flush its profile and exit.
const localClaims = new Set();
export async function claimDirectory(dir, pid, busy, graceMs = 0) {
  dir = resolve(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let claim = mkdtempSync(join(dir, pid + '-'));
  localClaims.add(claim);
  const release = () => {
    try { rmdirSync(claim); } finally { localClaims.delete(claim); }
  };
  try {
    const deadline = Date.now() + Math.max(200, graceMs);
    for (;;) {
      let competing = false;
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        const entry = name.match(/^(\d+)-[a-zA-Z0-9]+(-active)?$/);
        if (path === claim || !entry) continue;
        const owner = Number(entry[1]);
        if (owner === pid && localClaims.has(path)) throw busy();
        if (owner === pid || !ownerAlive(owner)) {
          try { rmdirSync(path); } catch (err) { if (err.code !== 'ENOENT') throw err; }
        } else {
          if (entry[2] ? !graceMs : owner < pid) throw busy();
          competing = true;
        }
      }
      if (!competing) {
        renameSync(claim, claim + '-active');
        localClaims.delete(claim);
        claim += '-active';
        localClaims.add(claim);
        return Object.assign(release, { path: claim });
      }
      // Simultaneous newcomers yield to the lower PID. A stopped contender
      // must not hold up a new launch indefinitely.
      if (Date.now() >= deadline) throw busy();
      await delay(25);
    }
  } catch (err) {
    try { release(); } catch {}
    throw err;
  }
}

// Launch Chrome, return DevTools WebSocket URL
export function launchChrome({ userDataDir, windowSize, args = [], headlessShellPath = '', signal } = {}) {
  signal?.throwIfAborted();
  const chrome = findChrome(headlessShellPath);
  if (!chrome) throw new Error('Headless shell not found. Run casty to install it, or specify --headless-shell /path/to/chromium-headless-shell.');

  const chromeArgs = [
    '--remote-debugging-port=0',
    // Chrome exits on pipe EOF, even if its host is killed. Windows still use TCP for CDP.
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    '--auto-grant-permissions',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    // Media playback (autoplay without user gesture in headless)
    '--autoplay-policy=no-user-gesture-required',
    '--disable-backgrounding-occluded-windows',
    '--disable-features=PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
    // Reduce startup overhead
    '--disable-breakpad',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--metrics-recording-only',
    '--password-store=basic',
    '--use-mock-keychain',
    `--user-data-dir=${userDataDir}`,
  ];
  // Linux often lacks sandbox support (VMs, containers, etc.)
  if (process.platform === 'linux') {
    chromeArgs.push('--no-sandbox', '--disable-dev-shm-usage');
  }
  if (windowSize) {
    chromeArgs.push(`--window-size=${windowSize.width},${windowSize.height}`);
  }
  chromeArgs.push(...args);

  // Wait for ownership before touching the profile. EOF before the signal
  // makes the child exit even if casty dies in the middle of startup.
  const proc = spawn('/bin/sh', ['-c', 'read -r ready || exit 1; exec "$@" </dev/null', 'casty', chrome.bin, ...chromeArgs], {
    stdio: ['pipe', 'ignore', 'pipe', 'pipe', 'pipe'],
  });
  // The caller takes ownership only after Chrome announces its DevTools URL.
  const abortStartup = () => {
    for (const fd of [proc.stdin, proc.stdio[3], proc.stdio[4]]) {
      try { fd?.destroy(); } catch {}
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      try { proc.kill(); } catch {}
      const killTimer = setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) {
          try { proc.kill('SIGKILL'); } catch {}
        }
      }, 5000).unref();
      proc.once('exit', () => clearTimeout(killTimer));
    }
  };
  const stopDuringStartup = () => proc.kill();
  process.once('exit', stopDuringStartup);
  signal?.addEventListener('abort', abortStartup, { once: true });
  proc.stdin.on('error', () => {}); // The child can exit before the signal.
  // Extract DevTools URL from stderr
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  let stderr = '';
  const timeout = setTimeout(() => {
    abortStartup();
    reject(new Error('Chrome startup timeout'));
  }, 15000);

  const onData = (chunk) => {
    const output = stderr + chunk.toString();
    const m = output.match(/DevTools listening on (ws:\/\/[^\s]+)\s/);
    stderr = output.slice(-64 * 1024);
    if (m) {
      clearTimeout(timeout);
      // Stop buffering; keep draining so Chrome never blocks on a full pipe
      proc.stderr.off('data', onData);
      proc.stderr.resume();
      stderr = '';
      const wsUrl = m[1];
      const portMatch = wsUrl.match(/:(\d+)\//);
      const port = portMatch ? parseInt(portMatch[1]) : 0;
      resolve({ proc, wsUrl, port });
    }
  };
  proc.stderr.on('data', onData);

  const onError = err => reject(err);
  const onExit = code => reject(new Error(`Chrome exited with code ${code}\n${stderr}`));
  proc.once('error', onError);
  proc.once('exit', onExit);

  if (proc.pid) claimDirectory(join(userDataDir, '.casty-running'), proc.pid,
    () => new Error('The casty profile is already in use: ' + userDataDir), 2000).then(release => {
    if (proc.exitCode !== null || proc.signalCode !== null) { release(); return; }
    proc.once('exit', () => { try { release(); } catch {} });
    cleanProfile(userDataDir);
    proc.stdin.end('start\n');
  }).catch(err => { abortStartup(); reject(err); });

  return promise.finally(() => {
    clearTimeout(timeout);
    proc.off('error', onError);
    proc.off('exit', onExit);
    proc.stderr.off('data', onData);
    proc.stderr.resume();
    process.off('exit', stopDuringStartup);
    signal?.removeEventListener('abort', abortStartup);
  });
}
