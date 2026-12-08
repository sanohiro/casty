#!/usr/bin/env node
// casty - TTY web browser using raw CDP and Kitty graphics protocol

// Handle stdout/stderr write errors (SSH disconnect, terminal close, etc.)
process.stdout.on('error', (err) => {
  if (err.code === 'EIO' || err.code === 'EPIPE') process.exit(0);
});
process.stderr.on('error', () => {});

import { diagnostic } from '../lib/terminal-text.js';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs } from '../lib/cli.js';
import { findChrome } from '../lib/chrome.js';
import { toURL } from '../lib/urlbar.js';

let options;
try { options = parseArgs(process.argv.slice(2)); }
catch (err) { diagnostic(`casty: ${err.message}`); process.exit(1); }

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
  Ctrl+T / Ctrl+W  New tab / Close tab
  Alt+Up / Down    Previous / Next tab
  Ctrl+Q           Quit

Address bar:
  Type a URL or search query, then Enter
  /b               Open casty://bookmarks
  /b query         Open the first matching bookmark
  casty://settings  Open settings and clear the browser cache

Config: ~/.casty/config.json
Keys:   ~/.casty/keys.json

https://github.com/sanohiro/casty`);
  process.exit(0);
}

const config = loadConfig();
const headlessShellPath = options.headlessShellPath ?? config.headlessShellPath;
try {
  if (headlessShellPath !== '') findChrome(headlessShellPath);
} catch (err) { diagnostic(`casty: ${err.message}`); process.exit(1); }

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
    diagnostic(`casty: headless shell installation failed: ${err.message}`);
    process.exit(err.status || 1);
  }
}

import { startBrowser, setupPage, startScreencast, stopScreencast } from '../lib/browser.js';
import { sendFrame, resetFrameCache, clearScreen, clearForResize, hideCursor, showCursor, cleanup as cleanupTmp, transport, selectCaptureFormat, fileProbeQuery, checkFileProbeReply, setDisplaySize, disableDedup, wrapKitty } from '../lib/kitty.js';
import { enableMouse, disableMouse, mouseMode, mouseFormat, startInputHandling } from '../lib/input.js';
import { createInternalPages } from '../lib/internal-pages.js';
import { CDPClient } from '../lib/cdp.js';
import { TabBar, nextPageTitle, pageIcon, windowTitle } from '../lib/tabbar.js';
import { loadKeyBindings } from '../lib/keys.js';
import { loadConfig } from '../lib/config.js';
import { startMedia } from '../lib/media.js';
import { mouseTraceFile, traceMouse } from '../lib/trace.js';

// Last-resort cleanup: whatever path exits the process, never leave Chrome
// running or the terminal in mouse-tracking / hidden-cursor state.
let chromeProc = null;
let mediaRef = null;
let terminalTitle = null;
process.on('exit', () => {
  try { chromeProc?.kill(); } catch {}
  // Reset to the terminal default, then pop the original title if the terminal saved it.
  try { if (terminalTitle !== null) process.stdout.write('\x1b]2;\x1b\\\x1b[23;2t'); } catch {}
  try { disableMouse(); showCursor(); } catch {}
  try { process.stdin.setRawMode(false); } catch {}
  cleanupTmp();
});
process.on('uncaughtException', (err) => {
  diagnostic('casty: fatal:', err?.stack || err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  diagnostic('casty: unhandled rejection:', err?.stack || err);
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
  const tabs = new Map();
  let mediaActivity = '';
  const mediaP = config.media ? startMedia(config, kinds => {
    mediaActivity = kinds.length ? '[' + kinds.map(k => k === 'audio' ? 'Mic' : 'Cam').join('+') + '] ' : '';
    for (const tab of tabs.values()) {
      if (tab.input) { tab.input.mediaActivity = mediaActivity; tab.input.render(); }
    }
  }) : null;
  const term = await getTermInfo();
  const browser = await startBrowser(term.zoom, headlessShellPath);
  chromeProc = browser.proc;
  const media = mediaP ? await mediaP : null;
  mediaRef = media;

  const strip = new TabBar();
  const sessions = new Map();
  const releaseOwners = new Map();
  let backgroundLink = null;
  const control = new CDPClient();
  await control.connect(browser.wsUrl);
  let geometry = term, active = null, stream = null;
  let shuttingDown = false, transition = Promise.resolve();
  let delayedTimers = [];
  const screenshotFormat = selectCaptureFormat(config.format);
  const pages = createInternalPages({
    clearCache: () => active.client.send('Network.clearBrowserCache'),
    async openBookmark(url, requestId) {
      const tab = active;
      if (tab?.url !== 'casty://bookmarks') return false;
      const { result } = await tab.client.send('Runtime.evaluate', {
        expression: 'document.documentElement.dataset.openBookmark', returnByValue: true,
      });
      if (result.value !== requestId || tab !== active) return false;
      await stream?.noteMotion();
      await tab.client.send('Page.navigate', { url });
      return true;
    },
  });

  // Target events, tab commands and resizes share one active screencast.
  function changeView(fn) {
    const result = transition.then(() => !shuttingDown && fn());
    transition = result.catch(err => diagnostic('casty: view error:', err.message));
    return transition;
  }
  const tabRow = () => tabs.size > 1 && geometry.rows >= 3 ? geometry.rows : 0;
  function viewport() {
    const rows = Math.max(1, geometry.rows - 1 - Number(!!tabRow()));
    const pixels = rows * geometry.cellHeight;
    return { rows, pixels, width: Math.max(1, Math.round(geometry.width / geometry.zoom)),
      height: Math.max(1, Math.round(pixels / geometry.zoom)) };
  }
  function drawTabs(force = false) {
    if (shuttingDown || !active) return;
    const title = windowTitle(active.title);
    if (title !== terminalTitle) {
      // Save the terminal's original window title once and restore it on exit.
      const save = terminalTitle === null ? '\x1b[22;2t' : '';
      process.stdout.write(save + '\x1b]2;' + title + '\x1b\\');
      terminalTitle = title;
    }
    strip.draw(tabs, active, geometry.cols, tabRow(), force);
  }
  function loadIcon(tab) {
    if (!tab.client || !tabRow() || tab.iconRequest) return;
    const request = tab.iconRequest = {};
    tab.client.send('Runtime.evaluate', {
      expression: `(${pageIcon})()`, awaitPromise: true, returnByValue: true,
    }, 0).then(({ result }) => {
      const rgba = result?.value;
      if (tabs.has(tab.id) && tab.iconRequest === request && typeof rgba === 'string' && /^[A-Za-z0-9+/]{1366}==$/.test(rgba)) {
        tab.icon = rgba;
        drawTabs();
      }
    }).catch(() => {});
  }
  async function watchTitle(tab) {
    if (tab.titleWatch) return;
    const watch = tab.titleWatch = {};
    let previous;
    try {
      while (tabs.has(tab.id) && tab.titleWatch === watch && !shuttingDown) {
        const { result } = await tab.client.send('Runtime.evaluate', {
          expression: `(${nextPageTitle})(${JSON.stringify(previous)})`, awaitPromise: true, returnByValue: true,
        }, 0);
        if (tab.titleWatch !== watch || typeof result?.value !== 'string') break;
        previous = result.value;
        if (tab.title !== previous) { tab.title = previous; drawTabs(); }
      }
    } catch { /* Navigation or tab closure destroys the execution context. */ }
    finally { if (tab.titleWatch === watch) tab.titleWatch = null; }
  }
  function loaded(tab) {
    if (tab === active) delayedCapture();
    void watchTitle(tab);
    loadIcon(tab);
  }
  function delayedCapture() {
    for (const t of delayedTimers) clearTimeout(t);
    delayedTimers = DELAYED_CAPTURE_MS.filter(Boolean).map(ms => setTimeout(() => stream?.forceCapture(), ms));
    stream?.forceCapture();
  }
  function update(tab, url) {
    url = pages.display(url);
    if (tab.url !== url) {
      tab.icon = null;
      tab.iconRequest = null;
    }
    tab.url = url;
  }
  async function prepare(tab) {
    const { pixels } = viewport();
    const existingTarget = tab?.id;
    const mediaTab = media?.createTab?.((origin, kinds) =>
      active === tab && tab.input.requestMedia(origin, kinds));
    const prepared = await setupPage(browser, {
      width: geometry.width, height: pixels, zoom: geometry.zoom,
      nativeScale: term.zoom, targetId: existingTarget, session: sessions.get(existingTarget),
      mediaPort: media?.port || 0, mediaTab,
      onConnect(client, id) {
        tab ??= { id, url: 'about:blank' };
        tabs.set(id, tab);
        tab.client = client;
        tab.mediaTab = mediaTab;
        client.on('error', err => diagnostic('casty: page CDP error:', err.message));
        tab.input = startInputHandling(client, geometry.cellWidth, geometry.cellHeight, geometry.zoom, bindings,
          (paused = true) => { tab.paused = paused; if (paused && tab === active) resetFrameCache(); },
          () => { if (tab === active) stream?.forceCapture(); },
          () => tab === active && stream?.noteMotion(),
          { macOption, pages, tabs: { row: tabRow, hit: (col, middle) => strip.action(col, middle), act, releaseOwners,
            hasDialog: () => [...tabs.values()].some(item => item.input?.hasDialog),
            backgroundLink(url) {
              const request = backgroundLink = { url, opener: id };
              // Drain target notifications caused by this click before forgetting its disposition.
              return () => {
                if (backgroundLink === request) control.send('Target.getTargets', { filter: [] })
                  .catch(() => {}).finally(() => { if (backgroundLink === request) backgroundLink = null; });
              };
            },
            forward: str => active?.input.receive(str) } });
        tab.input.mediaActivity = mediaActivity;
        tab.input.setActive(false);
        tab.input.setFrame({ id, url: tab.url || 'about:blank' });
        client.on('Page.frameNavigated', ({ frame }) => {
          if (frame.parentId) return;
          tab.input.cancelMedia();
          tab.titleWatch = null;
          tab.title = '';
          tab.iconRequest = null;
          tab.icon = null;
          if (frame.url !== 'about:blank') tab.opening = false;
          update(tab, frame.url + (frame.urlFragment || ''));
          void watchTitle(tab);
          if (tab === active) delayedCapture();
          drawTabs();
        });
        client.on('Page.domContentEventFired', () => loaded(tab));
        client.on('Page.loadEventFired', () => loaded(tab));
        client.on('Page.navigatedWithinDocument', () => { if (tab === active) delayedCapture(); });
      },
    });

    tab.view = { width: prepared.cssWidth, height: prepared.cssHeight, zoom: geometry.zoom };
    return prepared;
  }
  async function stopStream() {
    for (const t of delayedTimers) clearTimeout(t);
    delayedTimers = [];
    if (!stream) return;
    const previous = stream;
    stream = null;
    await stopScreencast(active.client, previous.cleanup);
  }
  async function startStream(tab, motion) {
    stream = await startScreencast(tab.client, { ...tab.view, format: screenshotFormat, motion,
      onFrame(data) {
        if (shuttingDown || active !== tab || tab.paused || tab.opening) return;
        sendFrame(data);
        tab.input.renderIfDirty();
      },
    });
    stream.forceCapture();
  }
  async function display(tab, resize = false) {
    if (!tab || (!resize && tab === active)) return;
    const { rows, width, height } = viewport();
    const previous = active;
    if (!tab.client) await prepare(tab);
    if (!tabs.has(tab.id) || shuttingDown) return;
    if (previous !== tab) await control.send('Target.activateTarget', { targetId: tab.id });
    await stopStream();
    if (previous !== tab) previous?.input.setActive(false);
    active = tab;
    setDisplaySize(geometry.cols, rows);
    if (!previous) clearScreen();
    else if (resize === 'terminal') clearForResize();
    else resetFrameCache(); // Keep the visible Kitty image until its replacement arrives.
    tab.input.updateCellSize(geometry.cellWidth, geometry.cellHeight, geometry.zoom);
    tab.input.setActive(true);
    tab.input.render();
    drawTabs(resize === 'terminal');
    if (tab.view.width !== width || tab.view.height !== height || tab.view.zoom !== geometry.zoom) {
      const view = { width, height, zoom: geometry.zoom };
      try {
        await tab.client.setViewport({ ...view, nativeScale: term.zoom });
        tab.view = view;
      } catch (error) {
        // A rejected resize must not leave the page without a live stream.
        await startStream(tab, false);
        throw error;
      }
    }
    traceMouse('viewport', { width, height, zoom: geometry.zoom, cols: geometry.cols, rows: geometry.rows, sizeSource: geometry.sizeSource });
    await startStream(tab, !!resize);
    for (const item of tabs.values()) loadIcon(item);
  }
  async function remove(id) {
    const ids = [...tabs.keys()], index = ids.indexOf(id);
    if (index < 0) return;
    const tab = tabs.get(id);
    const before = tabRow();
    tabs.delete(id);
    sessions.delete(id);
    tab.input?.cancelMedia();
    tab.mediaTab?.close();
    tab.input?.releaseOwnership();
    if (!tabs.size) return shutdown();
    if (active === tab) await display(tabs.get(ids[index + 1] || ids[index - 1]));
    else if (before !== tabRow()) await display(active, 'layout');
    else drawTabs();
    tab.input?.setActive(false);
    tab.client?.close();
  }
  function act(name, id) {
    return changeView(async () => {
      const ids = [...tabs.keys()];
      if (name === 'tab_new') {
        const url = id || toURL(config.homeUrl) || 'about:blank';
        const targetUrl = await pages.resolve(url);
        const { targetId } = await control.send('Target.createTarget', { url: 'about:blank' });
        const tab = tabs.get(targetId) || { id: targetId, url: 'about:blank' };
        tabs.set(targetId, tab);
        try {
          await prepare(tab);
        } catch (err) {
          await control.send('Target.closeTarget', { targetId }).catch(() => {});
          await remove(targetId);
          throw err;
        }
        tab.opening = url !== 'about:blank';
        if (tab.opening) { tab.input.loading = true; tab.input.setUrl(pages.display(url)); }
        await display(tab);
        // Waiting for response headers must never hold up a tab switch or close.
        const finishOpening = () => {
          if (!tab.opening) return;
          tab.opening = false;
          tab.input.loading = false;
          if (tab === active) delayedCapture();
        };
        tab.client.send('Page.navigate', { url: targetUrl }, 0).then(({ errorText, loaderId, isDownload }) => {
          if (errorText || !loaderId || isDownload) finishOpening();
        }, finishOpening);
      } else if (name === 'tab_close') {
        const targetId = id || active.id;
        if (!tabs.has(targetId)) return;
        if (tabs.size === 1) return shutdown();
        await control.send('Target.closeTarget', { targetId });
        await remove(targetId);
      } else if (name === 'tab_select') await display(tabs.get(id));
      else if (name === 'tab_previous' || name === 'tab_next') {
        const delta = name === 'tab_previous' ? -1 : 1;
        await display(tabs.get(ids[(ids.indexOf(active.id) + delta + ids.length) % ids.length]));
      }
    });
  }

  onSignal = () => shutdown();
  const first = await prepare();
  const firstTab = tabs.get(first.targetId);
  control.on('Target.attachedToTarget', ({ targetInfo: info, sessionId, waitingForDebugger }) => {
    if (!waitingForDebugger || info.subtype) {
      void control.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      return;
    }
    const session = control.session(sessionId);
    sessions.set(info.targetId, session);
    const background = backgroundLink && (!info.openerId || info.openerId === backgroundLink.opener)
      && (!info.url || info.url === backgroundLink.url);
    if (background) backgroundLink = null;
    void changeView(async () => {
      // A casty-created target is prepared by the tab command already in the queue.
      if (tabs.has(info.targetId)) return;
      const row = tabRow();
      const tab = { id: info.targetId, title: info.title, url: pages.display(info.url) };
      tabs.set(tab.id, tab);
      try {
        if (!background) await display(tab);
        else {
          await prepare(tab);
          if (row !== tabRow()) await display(active, 'layout');
          else drawTabs();
        }
      } catch (err) {
        await session.send('Runtime.runIfWaitingForDebugger').catch(() => {});
        await remove(tab.id);
        throw err;
      }
    });
  });
  control.on('Target.targetInfoChanged', ({ targetInfo: info }) => {
    const tab = tabs.get(info.targetId);
    if (tab) { update(tab, info.url); drawTabs(); }
  });
  control.on('Target.targetDestroyed', ({ targetId }) => { void changeView(() => remove(targetId)); });
  control.on('close', () => shutdown('browser connection closed'));
  browser.proc.on('exit', () => shutdown('browser exited'));
  await control.send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] });
  await control.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
    flatten: true, filter: [{ type: 'page' }, { exclude: true }] });

  diagnostic(`casty: ${term.width}x${term.height} cell=${term.cellWidth}x${term.cellHeight} size=${term.sizeSource} zoom=${term.zoom.toFixed(2)} mouse=${mouseFormat} tracking=${mouseMode} transport=${transport} format=${screenshotFormat} macOption=${macOption}`);
  if (mouseTraceFile) diagnostic(`casty: mouse trace ${mouseTraceFile}`);
  hideCursor();
  enableMouse();
  await changeView(() => display(firstTab));
  firstTab.client.send('Page.navigate', { url: await pages.resolve(url) }).catch(e => diagnostic('casty: navigate error:', e.message));

  async function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    pages.close();
    diagnostic(`casty: ${reason || 'shutting down...'}`);
    void stopStream().catch(() => {});
    const proc = browser.proc;
    if (proc.exitCode === null && proc.signalCode === null) {
      // Browser.close can acknowledge before Chrome flushes the profile.
      await new Promise(resolve => {
        const timer = setTimeout(() => proc.kill('SIGKILL'), 5000);
        proc.once('exit', () => { clearTimeout(timer); resolve(); });
        void control.send('Browser.close').catch(() => {});
      });
    }
    for (const tab of tabs.values()) tab.client?.close();
    control.close();
    await media?.cleanup();
    disableMouse();
    showCursor();
    try { process.stdin.setRawMode(false); } catch {}
    clearScreen();
    cleanupTmp();
    process.exit(0);
  }
  let resizeTimer, lastWinch = 0, resizeQueued = false;
  function resize() {
    if (resizeQueued) return;
    resizeQueued = true;
    return changeView(async () => {
      resizeQueued = false; // Read the latest geometry when this resize reaches the queue.
      const t = await getTermInfo({ keepAlive: true });
      if (['cols', 'rows', 'cellHeight', 'cellWidth'].every(k => t[k] === geometry[k])) return;
      const previous = geometry;
      geometry = t;
      const v = viewport();
      diagnostic(`casty: resize ${v.width}x${v.height} (dev:${t.width}x${v.pixels}) cell:${t.cellWidth}x${t.cellHeight} size:${t.sizeSource} zoom:${t.zoom.toFixed(2)}`);
      disableDedup(3000);
      try { await display(active, 'terminal'); }
      catch (error) {
        geometry = previous;
        active.input.updateCellSize(previous.cellWidth, previous.cellHeight, previous.zoom);
        throw error;
      }
    });
  }
  process.on('SIGWINCH', () => {
    clearTimeout(resizeTimer);
    const now = Date.now(), burst = now - lastWinch < 300;
    lastWinch = now;
    traceMouse('winch', { burst });
    if (burst) resizeTimer = setTimeout(resize, 150);
    else void resize();
  });
  if ((process.stdout.columns || 80) !== term.cols || (process.stdout.rows || 24) !== term.rows) void resize();

}

try {
  await main();
} catch (err) {
  // Restore stdin from raw mode (prevent CSI 14t response leak)
  try { process.stdin.setRawMode(false); process.stdin.pause(); } catch {}
  diagnostic('casty: error:', err.message);
  try { chromeProc?.kill(); } catch {}
  try { await mediaRef?.cleanup(); } catch {}
  process.exit(1); // 'exit' handler restores the terminal
}
