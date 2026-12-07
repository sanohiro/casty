#!/usr/bin/env node
// casty - TTY web browser using raw CDP and Kitty graphics protocol

// Handle stdout/stderr write errors (SSH disconnect, terminal close, etc.)
process.stdout.on('error', (err) => {
  if (err.code === 'EIO' || err.code === 'EPIPE') process.exit(0);
});
process.stderr.on('error', () => {});

import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs } from '../lib/cli.js';
import { findChrome } from '../lib/chrome.js';
import { toURL } from '../lib/urlbar.js';

let options;
try { options = parseArgs(process.argv.slice(2)); }
catch (err) { console.error(`casty: ${err.message}`); process.exit(1); }

// --version / -v
if (options.version) {
  const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));
  console.log(`casty ${pkg.version}`);
  process.exit(0);
}

// --help / -h
if (options.help) {
  console.log(`casty - A real Chrome browser in your terminal

Usage: casty [url] [options]

Options:
  --help, -h       Show this help
  --version, -v    Show version
  --headless-shell PATH  Use an external headless shell (overrides config)
  --mac-option     Treat Option as Alt over SSH from a Mac

Key bindings:
  Alt+L            Address bar
  Alt+F            Hint mode (Vimium-style link navigation)
  Alt+C            Copy selected text
  Ctrl+V           Paste from clipboard
  Alt+Left/Right   Back / Forward
  Ctrl+Q           Quit

Address bar:
  Type a URL or search query, then Enter
  /b [query]       Search bookmarks

Config: ~/.casty/config.json
Keys:   ~/.casty/keys.json

https://github.com/sanohiro/casty`);
  process.exit(0);
}

const config = loadConfig();
const headlessShellPath = options.headlessShellPath ?? config.headlessShellPath;
try {
  if (headlessShellPath !== '') findChrome(headlessShellPath);
} catch (err) { console.error(`casty: ${err.message}`); process.exit(1); }

// Explicit external shells do not need the managed installer or updater.
if (!headlessShellPath && !process.env.CASTY_ENSURE_CHROME) {
  const __bin = dirname(fileURLToPath(import.meta.url));
  const ensureEnv = { ...process.env, CASTY_ENSURE_CHROME: '1' };
  if (findChrome()) {
    // Already installed: only the daily update check remains, which never
    // blocks startup. Run it detached instead of waiting for bash.
    spawn('bash', [join(__bin, 'casty')], { stdio: 'ignore', detached: true, env: ensureEnv })
      .on('error', () => {}).unref();
  } else try {
    execFileSync('bash', [join(__bin, 'casty')], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: ensureEnv,
    });
  } catch (err) {
    console.error(`casty: headless shell installation failed: ${err.message}`);
    process.exit(err.status || 1);
  }
}

import { startBrowser, setupPage, startScreencast, stopScreencast } from '../lib/browser.js';
import { sendFrame, resetFrameCache, clearScreen, clearForResize, hideCursor, showCursor, cleanup as cleanupTmp, transport, selectCaptureFormat, fileProbeQuery, checkFileProbeReply, setDisplaySize, disableDedup, wrapKitty } from '../lib/kitty.js';
import { enableMouse, disableMouse, mouseMode, mouseFormat, startInputHandling } from '../lib/input.js';
import { loadKeyBindings } from '../lib/keys.js';
import { loadConfig } from '../lib/config.js';
import { startMedia } from '../lib/media.js';
import { mouseTraceFile, traceMouse } from '../lib/trace.js';

// Last-resort cleanup: whatever path exits the process, never leave Chrome
// running or the terminal in mouse-tracking / hidden-cursor state.
let chromeProc = null;
let mediaRef = null;
process.on('exit', () => {
  try { chromeProc?.kill(); } catch {}
  try { disableMouse(); showCursor(); } catch {}
  try { process.stdin.setRawMode(false); } catch {}
  cleanupTmp();
});
process.on('uncaughtException', (err) => {
  console.error('casty: fatal:', err?.stack || err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  console.error('casty: unhandled rejection:', err?.stack || err);
  process.exit(1);
});
// Signals before main() installs the graceful shutdown still clean up via 'exit'
let onSignal = () => process.exit(1);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => onSignal());

const bindings = loadKeyBindings();
const url = toURL(options.url || config.homeUrl) || config.homeUrl;

const TERM_QUERY_TIMEOUT = 1000;
const TERM_PIXEL_FALLBACK_DELAY = 100;
const TERM_SENTINEL_GRACE = 50; // Wait after DA1 when no cell size has arrived

// Delayed capture timings after page navigation (ms)
const DELAYED_CAPTURE_MS = [0, 300, 1000];

// Reference cell size (96 DPI, standard terminal font)
// Larger cells → zoom in, smaller cells → zoom out
const REF_CELL_WIDTH = 8;

// Auto-calculate zoom from cell size
function calcZoom(cellWidth) {
  return cellWidth / REF_CELL_WIDTH;
}

// Mac Option arrives as characters (¬ for Option+L) that casty maps to Alt
// only for a Mac keyboard: locally the platform, over SSH --mac-option
const macOption = options.macOption || process.platform === 'darwin';

// Query exact cell size via CSI 16t, with CSI 14t as a fallback.
// keepAlive: true when called during operation (SIGWINCH) — don't touch stdin state
function queryTermSize({ keepAlive = false } = {}) {
  if (!process.stdin.isTTY) return Promise.resolve(null);

  let resolve;
  const promise = new Promise(r => { resolve = r; });
  const wasRaw = process.stdin.isRaw;
  let fallbackTimer;
  let windowSize = null;
  let cellSize = null;
  function finish(size) {
    clearTimeout(timeout);
    clearTimeout(fallbackTimer);
    process.stdin.removeListener('data', onData);
    if (!keepAlive) {
      process.stdin.setRawMode(wasRaw);
      process.stdin.pause();
    }
    resolve(size);
  }
  const timeout = setTimeout(() => finish(cellSize || windowSize), TERM_QUERY_TIMEOUT);

  if (!keepAlive) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
  }

  // Terminals answer queries in order and practically all answer DA1, so its
  // reply means every size report has arrived: finish then instead of
  // waiting out timeouts, without leaving a late reply to leak into the shell.
  // A short grace covers terminals that answer out of order or skip DA1.
  // tmux answers DA1 itself, so in tmux the sentinel goes through passthrough
  // to the outer terminal, after the file probe it orders (startup only).
  const tmux = !!process.env.TMUX;
  const useSentinel = !tmux || !keepAlive;
  // The Kitty file transfer probe rides on the same sentinel (startup only)
  const probe = useSentinel && !keepAlive ? fileProbeQuery() : '';
  let buf = '';
  const grace = () => {
    fallbackTimer ??= setTimeout(() => finish(cellSize || windowSize), TERM_SENTINEL_GRACE);
  };
  const onData = (data) => {
    buf += data.toString();
    const cell = buf.match(/\x1b\[6;(\d+);(\d+)t/);
    if (cell && +cell[1] > 0 && +cell[2] > 0) cellSize ??= { cellHeight: +cell[1], cellWidth: +cell[2] };
    const window = buf.match(/\x1b\[4;(\d+);(\d+)t/);
    if (window && +window[1] > 0 && +window[2] > 0) windowSize ??= { height: +window[1], width: +window[2] };
    if (useSentinel) {
      if (probe) checkFileProbeReply(buf);
      const da1 = /\x1b\[\?[\d;]*c/.test(buf);
      if (da1 && cellSize) finish(cellSize);
      else if (da1 || cellSize) grace();
      // Window size only and no DA1: same fallback delay as without the sentinel
      else if (windowSize) fallbackTimer ??= setTimeout(() => finish(cellSize || windowSize), TERM_PIXEL_FALLBACK_DELAY);
      return;
    }
    if (cellSize) {
      finish(cellSize);
      return;
    }
    if (windowSize && !fallbackTimer) {
      fallbackTimer = setTimeout(() => finish(windowSize), TERM_PIXEL_FALLBACK_DELAY);
    }
  };
  process.stdin.on('data', onData);

  const sentinel = !useSentinel ? '' : tmux ? wrapKitty('\x1b[c') : '\x1b[c';
  process.stdout.write(`\x1b[16t\x1b[14t${probe}${sentinel}`);
  return promise;
}

// Get terminal info
// keepAlive: true during operation (SIGWINCH) to avoid killing stdin
async function getTermInfo({ keepAlive = false } = {}) {
  const reportedSize = await queryTermSize({ keepAlive });
  const cols = process.stdout.columns || 80;
  const rows = process.stdout.rows || 24;
  if (reportedSize) {
    // The window can contain padding; only CSI 16t reports the true cell size.
    const cellWidth = reportedSize.cellWidth || Math.floor(reportedSize.width / cols);
    const cellHeight = reportedSize.cellHeight || Math.floor(reportedSize.height / rows);
    const width = cellWidth * cols;
    const height = cellHeight * rows;
    const zoom = calcZoom(cellWidth);
    const sizeSource = reportedSize.cellWidth ? 'cell' : 'window';
    return { cols, rows, width, height, cellWidth, cellHeight, zoom, sizeSource };
  }

  const cellWidth = parseInt(process.env.CASTY_CELL_WIDTH) || 10;
  const cellHeight = parseInt(process.env.CASTY_CELL_HEIGHT) || 20;
  const zoom = calcZoom(cellWidth);
  return {
    cols, rows,
    width: cols * cellWidth,
    height: rows * cellHeight,
    cellWidth, cellHeight, zoom, sizeSource: 'fallback',
  };
}

async function main() {
  // Phase 1: Read the initial zoom before launching Chrome; media starts in parallel.
  // getTermInfo() must complete fully before input handling starts.
  const mediaP = config.media ? startMedia(config) : null;
  const term = await getTermInfo();
  const browser = await startBrowser(term.zoom, headlessShellPath);
  chromeProc = browser.proc;
  const media = mediaP ? await mediaP : null;
  mediaRef = media;

  // Reserve line 1 for URL bar, use the rest for browser display
  const barHeight = term.cellHeight;
  const viewHeight = term.height - barHeight;
  setDisplaySize(term.cols, term.rows - 1);

  // Phase 2: CDP connection + page setup
  const { client, cssWidth, cssHeight } = await setupPage(browser, { ...term, height: viewHeight, mediaPort: media?.port || 0, mediaToken: media?.token || '' });
  const chromeProcess = browser.proc;

  // Log WebSocket errors to stderr (prevent unhandled crash)
  client.on('error', (err) => { console.error('casty: CDP error:', err.message); });

  let renderPaused = false;
  const pauseRender = (p = true) => {
    renderPaused = p;
    if (p) resetFrameCache();
  };

  // input.js converts terminal device pixels to viewport CSS pixels.
  const cssCellW = term.cellWidth;
  const cssCellH = term.cellHeight;
  // Standard Kitty output uses PNG; bcon also supports adaptive JPEG files.
  const screenshotFormat = selectCaptureFormat(config.format);

  console.error(`casty: ${term.width}x${term.height} cell=${term.cellWidth.toFixed(0)}x${term.cellHeight.toFixed(0)} size=${term.sizeSource} zoom=${term.zoom.toFixed(2)} mouse=${mouseFormat} tracking=${mouseMode} transport=${transport} format=${screenshotFormat}${screenshotFormat === 'jpeg' ? ' (adaptive)' : ''} macOption=${macOption}`);
  if (mouseTraceFile) console.error(`casty: mouse trace ${mouseTraceFile}`);
  traceMouse('mouse-geometry', { cellWidth: term.cellWidth, cellHeight: term.cellHeight, zoom: term.zoom });
  traceMouse('viewport', { width: cssWidth, height: cssHeight, zoom: term.zoom, cols: term.cols, rows: term.rows, sizeSource: term.sizeSource });

  hideCursor();
  clearScreen();
  enableMouse();

  // Frame callback for screencast / captureScreenshot
  // sendFrame includes cursor positioning (single write)
  let urlBar = null;
  function onFrame(data) {
    if (renderPaused) { traceMouse('frame-paused'); return; }
    sendFrame(data);
    if (urlBar) urlBar.renderIfDirty();
  }

  // Phase 3: Start screencast
  let { forceCapture, noteMotion, cleanup: screencastCleanup } = await startScreencast(client, {
    width: cssWidth,
    height: cssHeight,
    format: screenshotFormat,
    onFrame,
  });

  urlBar = startInputHandling(client, cssCellW, cssCellH, term.zoom, bindings, pauseRender, () => forceCapture(), () => noteMotion(), { macOption });
  urlBar.render();

  // Force capture on page load events (debounced — multiple events fire close together)
  let delayedTimers = [];
  function delayedCapture() {
    for (const t of delayedTimers) clearTimeout(t);
    delayedTimers = [];
    for (const ms of DELAYED_CAPTURE_MS) {
      if (ms === 0) forceCapture();
      else delayedTimers.push(setTimeout(() => forceCapture(), ms));
    }
  }
  client.on('Page.domContentEventFired', delayedCapture);
  client.on('Page.loadEventFired', delayedCapture);
  client.on('Page.frameNavigated', ({ frame }) => {
    if (!frame.parentId) delayedCapture(); // Main frame only
  });
  client.on('Page.navigatedWithinDocument', delayedCapture);

  // Fast local pages can finish loading before capture and input listeners exist.
  client.send('Page.navigate', { url }).catch(e => console.error('casty: navigate error:', e.message));

  let shuttingDown = false;
  async function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`casty: ${reason || 'shutting down...'}`);
    renderPaused = true;           // Stop rendering first
    for (const timer of delayedTimers) clearTimeout(timer);
    // Never let an unresponsive Chrome delay restoring the terminal
    const graceful = (async () => {
      await stopScreencast(client, screencastCleanup);  // Stop screencast (disables pending captures)
      await client.send('Browser.close').catch(() => {});
    })().catch(() => {});
    await Promise.race([graceful, new Promise(r => setTimeout(r, 2000))]);
    client.close();
    chromeProcess.kill();
    await media?.cleanup();
    disableMouse();
    showCursor();
    try { process.stdin.setRawMode(false); } catch {}
    clearScreen();                 // Clear after everything is stopped — no re-render risk
    cleanupTmp();
    process.exit(0);
  }

  onSignal = () => shutdown();
  // Chrome crashed or was killed: exit instead of freezing on the last frame
  client.on('close', () => shutdown('browser connection closed'));
  chromeProcess.on('exit', () => shutdown('browser exited'));

  // SIGWINCH: Follow resize + font size changes. A lone change (font size)
  // is handled at once; a burst (dragging the window edge) is debounced
  // (150 ms), and a resize in progress picks up the latest size afterwards.
  let resizeTimer = null;
  let resizing = false;
  let pendingResize = false;
  let lastWinch = 0;
  process.on('SIGWINCH', () => {
    clearTimeout(resizeTimer);
    const now = Date.now(), burst = now - lastWinch < 300;
    lastWinch = now;
    traceMouse('winch', { burst, resizing });
    if (burst || resizing) resizeTimer = setTimeout(handleResize, 150);
    else handleResize();
  });

  let viewSize = { width: cssWidth, height: cssHeight };
  let appliedGeometry = `${term.cols}x${term.rows}/${term.cellWidth}x${term.cellHeight}`;
  async function handleResize() {
    if (resizing) { pendingResize = true; return; }
    resizing = true;
    let screencastStopped = false;
    try {
      const t = await getTermInfo({ keepAlive: true });
      // kitty signals a font size change twice: nothing to do the second time
      const geometry = `${t.cols}x${t.rows}/${t.cellWidth}x${t.cellHeight}`;
      if (geometry === appliedGeometry) return;
      // Stop old screencast before the viewport changes: no stale frames
      await stopScreencast(client, screencastCleanup);
      screencastStopped = true;

      const vh = t.height - t.cellHeight;
      const cw = Math.round(t.width / t.zoom);
      const ch = Math.round(vh / t.zoom);
      setDisplaySize(t.cols, t.rows - 1);
      console.error(`casty: resize ${cw}x${ch} (dev:${t.width}x${vh}) cell:${t.cellWidth}x${t.cellHeight} size:${t.sizeSource} zoom:${t.zoom.toFixed(2)}`);

      clearForResize();      // The old image stays until the new frame replaces it
      urlBar.render();
      disableDedup(3000); // Force re-send for 3s (bcon may not display first frame)

      const metricsUpdate = client.setViewport({ width: cw, height: ch, zoom: t.zoom, nativeScale: term.zoom });
      // Input after this point must use the new geometry and queue behind the metrics update.
      urlBar.updateCellSize(t.cellWidth, t.cellHeight, t.zoom);
      await metricsUpdate;
      viewSize = { width: cw, height: ch };
      traceMouse('viewport', { width: cw, height: ch, zoom: t.zoom, cols: t.cols, rows: t.rows, sizeSource: t.sizeSource });
      urlBar.render();

      // Restart in motion mode: the full-resolution stream's first frame shows
      // the re-rendered page, and the exact capture follows when it settles
      ({ forceCapture, noteMotion, cleanup: screencastCleanup } = await startScreencast(client, {
        width: cw,
        height: ch,
        format: screenshotFormat,
        onFrame,
        motion: true,
      }));
      screencastStopped = false;
      appliedGeometry = geometry;
    } catch (err) {
      console.error('casty: resize error:', err.message);
      // Keep change detection alive, or the display freezes until the next resize
      if (screencastStopped && !shuttingDown) {
        try {
          ({ forceCapture, noteMotion, cleanup: screencastCleanup } = await startScreencast(client, {
            ...viewSize, format: screenshotFormat, onFrame,
          }));
        } catch (e) { console.error('casty: screencast restart error:', e.message); }
      }
    } finally {
      resizing = false;
      if (pendingResize) {
        pendingResize = false;
        handleResize();
      }
    }
  }

  // A resize during startup fired before the SIGWINCH listener existed
  if ((process.stdout.columns || 80) !== term.cols || (process.stdout.rows || 24) !== term.rows) handleResize();
}

try {
  await main();
} catch (err) {
  // Restore stdin from raw mode (prevent CSI 14t response leak)
  try { process.stdin.setRawMode(false); process.stdin.pause(); } catch {}
  console.error('casty: error:', err.message);
  try { chromeProc?.kill(); } catch {}
  await mediaRef?.cleanup().catch(() => {});
  process.exit(1); // 'exit' handler restores the terminal
}
