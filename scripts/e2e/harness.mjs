import { traceEvents } from './metrics.mjs';
// Shared pieces of the real-terminal checks: launch casty behind the pty
// relay in a new Ghostty, kitty, WezTerm or iTerm2 window, inject input, read casty's log and
// mouse trace, and capture that window only.
import { spawn, spawnSync, execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, openSync, closeSync, symlinkSync, constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CASTY = join(HERE, '..', '..', 'bin', 'casty.js');
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function waitFor(fn, timeout, what) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await sleep(15);
  }
}

// ---- PNG decoding (8-bit RGB/RGBA, non-interlaced: what screencapture writes)
export function decodePng(buf) {
  let pos = 8, width, height, type;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9];
      if (data[8] !== 8 || data[12]) throw new Error('unsupported PNG');
    }
    if (kind === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[dst + x - stride] : 0;
      const c = x >= bpp && y ? px[dst + x - stride - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[dst + x] = (raw[src + x] + pred) & 255;
    }
  }
  return {
    width, height,
    at: (fx, fy) => {
      const i = Math.floor(fy * height) * stride + Math.floor(fx * width) * bpp;
      return [px[i], px[i + 1], px[i + 2]];
    },
    px: (x, y) => {
      const i = y * stride + x * bpp;
      return [px[i], px[i + 1], px[i + 2]];
    },
  };
}

// Remote casty over SSH (wrap: 'ssh'), configured by the environment:
//   CASTY_E2E_SSH        user@host, with CASTY_E2E_SSH_KEY and CASTY_E2E_SSH_KNOWN_HOSTS
//   CASTY_E2E_SSH_SHARE  /local/dir=/remote/dir, a folder both sides see
//   CASTY_E2E_SSH_WORK   optional folder inside the share for logs, traces and
//                        the throwaway HOME (default: the share itself)
//   CASTY_E2E_SSH_HOSTIP this machine's address as the remote sees it (test pages)
export const ssh = process.env.CASTY_E2E_SSH ? (() => {
  const [local, remote] = process.env.CASTY_E2E_SSH_SHARE.split('=');
  return {
    target: process.env.CASTY_E2E_SSH, local, remote, hostIp: process.env.CASTY_E2E_SSH_HOSTIP,
    work: process.env.CASTY_E2E_SSH_WORK || local,
    remotePath: p => p.replace(local, remote),
    args: ['-t', '-q', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
      '-i', process.env.CASTY_E2E_SSH_KEY, '-o', `UserKnownHostsFile=${process.env.CASTY_E2E_SSH_KNOWN_HOSTS}`],
  };
})() : null;
const shq = v => `'${String(v).replaceAll("'", `'\\''`)}'`;

function tmuxConfFile(work, extra) {
  const conf = join(work, 'tmux.conf');
  writeFileSync(conf, 'set -g allow-passthrough on\nset -g status off\nset -g escape-time 0\n' + extra);
  return conf;
}

// A throwaway HOME for casty: its own profile, config, keys and bookmarks,
// sharing only the downloaded headless shell. remote: in the SSH share, to be
// copied to the remote side at launch.
export function isolatedHome({ config = {}, bookmarks = [], keys = {} } = {}, { remote = false } = {}) {
  const home = mkdtempSync(join(remote ? ssh.work : tmpdir(), 'casty-home-'));
  mkdirSync(join(home, '.casty'));
  if (!remote) symlinkSync(join(homedir(), '.casty', 'browsers'), join(home, '.casty', 'browsers'));
  writeFileSync(join(home, '.casty', 'config.json'), JSON.stringify(config));
  writeFileSync(join(home, '.casty', 'bookmarks.json'), JSON.stringify(bookmarks));
  writeFileSync(join(home, '.casty', 'keys.json'), JSON.stringify(keys));
  // A fresh stamp skips bin/casty's daily update check: no network, and no
  // install or pruning in the shared browsers directory
  writeFileSync(join(home, '.casty', '.update-check'), '');
  return home;
}

const onScreen = id => windowId(`#${id}`);

let windowIdBin = null;
function windowId(title) {
  if (!windowIdBin) {
    windowIdBin = join(mkdtempSync(join(tmpdir(), 'casty-winid-')), 'window-id');
    execFileSync('swiftc', ['-O', join(HERE, 'window-id.swift'), '-o', windowIdBin]);
  }
  return execFileSync(windowIdBin, [title], { encoding: 'utf8' }).trim();
}

// OSC 52 clipboard reads and writes are allowed without asking (a permission
// dialog would stall the run). Tests that use the clipboard save and restore it.
const KITTY = '/Applications/kitty.app/Contents/MacOS/kitty';
const WEZTERM = '/Applications/WezTerm.app/Contents/MacOS/wezterm';
const RIO = '/Applications/rio.app/Contents/MacOS/rio';
const TERMINALS = {
  ghostty: ({ title, cols, rows, fontSize }, cmd) => spawn('open', ['-na', '/Applications/Ghostty.app', '--args',
    `--title=${title}`, `--window-width=${cols}`, `--window-height=${rows}`, `--font-size=${fontSize}`,
    '--quit-after-last-window-closed=true', '--confirm-close-surface=false', '--window-save-state=never',
    '--clipboard-read=allow', '--clipboard-write=allow', '-e', ...cmd], { stdio: 'ignore' }),
  // casty retitles the window, so the title comes from the config instead
  wezterm: ({ title, cols, rows, fontSize, work }, cmd) => {
    const config = join(work, 'wezterm.lua');
    writeFileSync(config, `local wezterm = require 'wezterm'
wezterm.on('format-window-title', function() return '${title}' end)
return { initial_cols = ${cols}, initial_rows = ${rows}, font_size = ${fontSize},
  window_close_confirmation = 'NeverPrompt', check_for_updates = false,
  -- Its gray tab bar would pass for casty's address bar in the grid search
  hide_tab_bar_if_only_one_tab = true }`);
    return spawn(WEZTERM, ['--config-file', config, 'start', '--always-new-process', '--', ...cmd],
      { stdio: 'ignore', detached: true });
  },
  rio: ({ title, cols, rows, fontSize, work }, cmd) => {
    const dir = join(work, 'rio');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'config.toml'), `confirm-before-quit = false
[window]
columns = ${cols}
rows = ${rows}
[fonts]
size = ${fontSize}
[navigation]
mode = "Plain"
`);
    return spawn(RIO, ['--title', title, '-e', ...cmd],
      { stdio: 'ignore', detached: true, env: { ...process.env, RIO_CONFIG_HOME: dir } });
  },
  // The window is found by its AppleScript id (its CGWindowID), not its title
  iterm: ({ cols, rows, work }, cmd) => {
    const script = join(work, 'iterm.sh');
    writeFileSync(script, `#!/bin/sh\nexec ${cmd.map(shq).join(' ')}\n`, { mode: 0o700 });
    return execFileSync('osascript', ['-e', `tell application "iTerm"
      set w to (create window with default profile command "${script}")
      tell current session of w
        set columns to ${cols}
        set rows to ${rows}
      end tell
      return id of w
    end tell`], { encoding: 'utf8' }).trim();
  },
  kitty: ({ title, cols, rows, fontSize, socket }, cmd) => {
    const env = { ...process.env };
    delete env.TERM_PROGRAM; // kitty does not set it; do not inherit ours
    return spawn(KITTY, ['--title', title, '--listen-on', `unix:${socket}`,
      '-o', `font_size=${fontSize}`, '-o', `initial_window_width=${cols}c`, '-o', `initial_window_height=${rows}c`,
      '-o', 'remember_window_size=no', '-o', 'confirm_os_window_close=0', '-o', 'macos_quit_when_last_window_closed=yes',
      '-o', 'allow_remote_control=socket-only', '-o', 'clipboard_control=write-clipboard write-primary read-clipboard read-primary', ...cmd],
      { stdio: 'ignore', env, detached: true });
  },
};

// Launch casty at url in a new window. env: extra variables for casty
// (a throwaway HOME unless given: never the user's profile or config).
// wrap: 'tmux' runs casty inside a private tmux server (own socket and config;
// tmuxConf adds lines to it); 'ssh' runs it on the SSH host, 'ssh-tmux' in tmux there
export async function launch({ terminal = 'ghostty', url, env = {}, cols = 110, rows = 32, fontSize = 14, outDir, wrap, tmuxConf = '' }) {
  const remote = wrap === 'ssh' || wrap === 'ssh-tmux';
  env = { HOME: env.HOME ?? isolatedHome({}, { remote }), ...env };
  const work = mkdtempSync(join(remote ? ssh.work : tmpdir(), 'casty-e2e-'));
  outDir ??= join(work, 'out');
  mkdirSync(outDir, { recursive: true });
  const fifo = join(work, 'control');
  const logFile = join(work, 'casty.log');
  const title = `casty-e2e-${process.pid}-${Date.now()}`;
  spawnSync('mkfifo', [fifo]);
  const python = execFileSync('which', ['python3'], { encoding: 'utf8' }).trim();
  const vars = Object.entries({ CASTY_TRACE_MOUSE: '1', CASTY_TRACE_DIR: work, ...env })
    .map(([k, v]) => `${k}=${shq(v)}`).join(' ');
  let inner = `exec env ${vars} '${process.execPath}' '${CASTY}' '${url}' 2>'${logFile}'`;
  if (remote) {
    // The share cannot hold symlinks (Parallels): HOME is a copy in the remote
    // /tmp, linked to the remote headless shell, removed when casty exits
    const r = ssh.remotePath, home = `/tmp/casty-e2e-home-${process.pid}-${Date.now()}`;
    const renv = Object.entries({ CASTY_TRACE_MOUSE: '1', ...env, CASTY_TRACE_DIR: r(work), HOME: home })
      .map(([k, v]) => `${k}=${shq(r(v))}`).join(' ');
    let casty = `env ${renv} node ${shq(r(CASTY))} ${shq(url)} 2>${shq(r(logFile))}`;
    // tmux refuses a TERM without terminfo (xterm-ghostty is often missing remotely)
    if (wrap === 'ssh-tmux') casty = `{ infocmp >/dev/null 2>&1 || export TERM=xterm-256color; } && tmux -L casty-e2e-${process.pid} -f ${shq(r(tmuxConfFile(work, tmuxConf)))} new-session ${shq(casty)}`;
    const cmd = `mkdir -p ${home} && cp -r ${shq(r(env.HOME))}/.casty ${home}/ && ln -s ~/.casty/browsers ${home}/.casty/browsers`
      + ` && ${casty}; rm -rf ${home}`;
    inner = `exec ssh ${ssh.args.map(shq).join(' ')} ${shq(ssh.target)} ${shq(cmd)}`;
  }
  if (wrap === 'tmux') {
    const cmd = inner.replace(/^exec /, '').replaceAll("'", `'\\''`);
    inner = `exec tmux -L casty-e2e-${process.pid} -f '${tmuxConfFile(work, tmuxConf)}' new-session '${cmd}'`;
  }
  const launchedAt = performance.now();
  const socket = join(work, 'kitty.sock');
  const launched = TERMINALS[terminal]({ title, cols, rows, fontSize, socket, work }, [python, join(HERE, 'relay.py'), fifo, '--', '/bin/sh', '-c', inner]);
  const findWindow = typeof launched === 'string' ? () => onScreen(launched) : () => windowId(title);

  const log = () => existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
  const traceName = () => readdirSync(work).find(f => f.startsWith('casty-mouse-'));
  const trace = () => {
    const name = traceName();
    return name ? traceEvents(readFileSync(join(work, name), 'utf8')) : [];
  };
  const frames = () => trace().filter(e => e.event === 'frame-sent').length;
  // Non-blocking: throws ENXIO instead of hanging when the relay is not running
  const send = (msg) => {
    const fd = openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
    try { writeFileSync(fd, JSON.stringify(msg) + '\n'); } finally { closeSync(fd); }
  };

  const id = await waitFor(findWindow, 20000, `${terminal} window`);
  const m = await waitFor(() => log().match(/cell=(\d+)x(\d+) .*zoom=([\d.]+) mouse=(\w+) .*transport=(\w+) format=(\w+)/), 20000, 'casty startup log');
  const info = { cellW: +m[1], cellH: +m[2], mouse: m[4], transport: m[5], format: m[6], macOption: / macOption=true/.test(log()) };
  await waitFor(() => frames() > 0, 20000, 'first frame');
  const reportsReleases = !!(Number(log().match(/keyboardFlags=(\d+)/)?.[1]) & 2);
  const firstFrameMs = Math.round(performance.now() - launchedAt);

  let shots = 0;
  return {
    terminal, info, firstFrameMs, outDir, cols, rows, log, trace, frames, send,
    // A CSI key without a release stays held across shortcuts and focus changes.
    tap(seq) {
      if (!reportsReleases) return seq;
      return seq.replace(/\x1b\[(\d*)(?:;(\d+))?([A-DFH~])/g,
        (press, key, mods, end) => press + '\x1b[' + (key || 1) + ';' + (mods || 1) + ':3' + end);
    },
    input: (str) => send({ input: str }),
    // Shrink/grow the child pty by (dcols, drows) from the real size; no args restores it
    resize: (dc, dr) => send({ resize: dc === undefined ? null : [dc, dr] }),
    // SGR mouse report at a fraction of the terminal grid
    mouse(cb, fx, fy, up = false) {
      const col = Math.round(cols * fx), row = Math.round(rows * fy);
      const [x, y] = info.mouse === 'pixels' ? [col * info.cellW, row * info.cellH] : [col, row];
      return `\x1b[<${cb};${x};${y}${up ? 'm' : 'M'}`;
    },
    // Time from injected input to the first frame casty writes afterwards
    async inputToFrame(str) {
      const before = frames(), t0 = performance.now();
      send({ input: str });
      await waitFor(() => frames() > before, 5000, 'frame after input');
      return Math.round(performance.now() - t0);
    },
    async screenshot(label) {
      const file = join(outDir, `${terminal}-${String(++shots).padStart(2, '0')}-${label}.png`);
      await promisify(execFile)('screencapture', ['-x', '-o', '-l', id, file]);
      return { file, img: decodePng(readFileSync(file)) };
    },
    // kitty remote control (font size, screen text)
    kitty: (...a) => promisify(execFile)(KITTY, ['@', '--to', `unix:${socket}`, ...a], { encoding: 'utf8' }).then(r => r.stdout),
    async quit() {
      try { send({ input: '\x11' }); } catch {}
      try { await waitFor(() => !findWindow(), 8000, 'window to close'); }
      finally { spawnSync('pkill', ['-f', work]); }
    },
  };
}
