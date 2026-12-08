// Chrome process launch and binary detection

import { spawn } from 'node:child_process';
import { readdirSync, existsSync, rmSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, statSync, accessSync, constants } from 'node:fs';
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

const HEADLESS_BINS =['chrome-headless-shell', 'headless_shell'];
function findBinInDir(base) {
  try {
    for (const name of HEADLESS_BINS) {
      // Check directly under base
      const direct = join(base, name);
      if (existsSync(direct) && statSync(direct).isFile()) return direct;
    }
    // Search subdirectories
    for (const sub of readdirSync(base)) {
      for (const name of HEADLESS_BINS) {
        const bin = join(base, sub, name);
        if (existsSync(bin) && statSync(bin).isFile()) return bin;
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
    try {
      if (!statSync(bin).isFile()) throw new Error('Not a file');
      accessSync(bin, constants.X_OK);
    } catch {
      throw new Error(`Headless shell is not executable: ${bin}`);
    }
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
        if (existsSync(bin)) return { bin, headless: false };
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
function cleanProfile(userDataDir) {
  const def = join(userDataDir, 'Default');
  if (!existsSync(def)) return;
  for (const cache of ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache']) {
    try { rmSync(join(def, cache), { recursive: true, force: true }); } catch {}
  }
}

// A unique claim belongs to the shell PID that execs Chrome. An orphaned
// Chrome keeps its claim, and dead claims can be removed without racing a
// new owner's claim. Publish before scanning so two launches cannot both win.
async function claimProfile(userDataDir, pid) {
  const dir = join(userDataDir, '.casty-running');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let claim = mkdtempSync(join(dir, pid + '-'));
  const release = () => rmdirSync(claim);
  const busy = () => new Error('The casty profile is already in use: ' + userDataDir);
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      let competing = false;
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        const entry = name.match(/^(\d+)-[a-zA-Z0-9]+(-active)?$/);
        if (path === claim || !entry) continue;
        const owner = Number(entry[1]);
        let alive = owner !== pid; // An older claim for this child's PID is stale.
        if (alive) {
          try { process.kill(owner, 0); }
          catch (err) {
            if (err.code === 'ESRCH') alive = false;
            else if (err.code !== 'EPERM') throw err;
          }
        }
        if (!alive) {
          try { rmdirSync(path); } catch (err) { if (err.code !== 'ENOENT') throw err; }
        } else {
          if (entry[2] || owner < pid) throw busy();
          competing = true;
        }
      }
      if (!competing) {
        renameSync(claim, claim + '-active');
        claim += '-active';
        return release;
      }
      // Simultaneous newcomers yield to the lower PID. A stopped contender
      // must not hold up a new launch indefinitely.
      await delay(10);
    }
    throw busy();
  } catch (err) { release(); throw err; }
}

// Launch Chrome, return DevTools WebSocket URL
export function launchChrome({ userDataDir, windowSize, args = [], headlessShellPath = '' } = {}) {
  const chrome = findChrome(headlessShellPath);
  if (!chrome) throw new Error('Headless shell not found. Run casty to install it, or specify --headless-shell /path/to/chromium-headless-shell.');

  const chromeArgs = [
    '--remote-debugging-port=0',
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
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  // The caller takes ownership only after Chrome announces its DevTools URL.
  const stopDuringStartup = () => proc.kill();
  process.once('exit', stopDuringStartup);
  proc.stdin.on('error', () => {}); // The child can exit before the signal.
  // Extract DevTools URL from stderr
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  let stderr = '';
  const timeout = setTimeout(() => {
    proc.kill();
    reject(new Error('Chrome startup timeout'));
  }, 15000);

  const onData = (chunk) => {
    stderr += chunk.toString();
    const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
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

  proc.on('error', (err) => { clearTimeout(timeout); reject(err); });
  proc.on('exit', (code) => { clearTimeout(timeout); reject(new Error(`Chrome exited with code ${code}\n${stderr}`)); });

  if (proc.pid) claimProfile(userDataDir, proc.pid).then(release => {
    if (proc.exitCode !== null || proc.signalCode !== null) { release(); return; }
    proc.once('exit', () => { try { release(); } catch {} });
    cleanProfile(userDataDir);
    proc.stdin.end('start\n');
  }).catch(err => { proc.stdin.end(); reject(err); });

  return promise.finally(() => process.off('exit', stopDuringStartup));
}
