#!/usr/bin/env node
// casty - TTY web browser using raw CDP and Kitty graphics protocol

// Handle stdout/stderr/stdin errors (SSH disconnect, terminal close, etc.)
process.stdout.on('error', (err) => {
  if (err.code === 'EIO' || err.code === 'EPIPE') process.exit(0);
});
process.stdin.on('error', (err) => {
  if (err.code === 'EIO' || err.code === 'EPIPE') process.exit(0);
});
process.stderr.on('error', () => {});

import { applyScheme, backgroundScheme, reportedScheme, themeQuery } from '../lib/appearance.js';
import { diagnostic } from '../lib/terminal-text.js';
import nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs } from '../lib/cli.js';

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
       casty doctor [options]  Check browser and terminal support without changing settings
       casty -- doctor         Search for the word doctor

Options:
  --help, -h       Show this help
  --version, -v    Show version
  --headless-shell PATH  Use an external headless shell (overrides config)
  --image-layer MODE     Page image layer for this window (auto, normal, background)
  --mac-option     Treat Option as Alt over SSH from a Mac
  --no-mac-option  Type Option characters directly on a Mac

Key bindings:
  Alt+L            Address bar
  Alt+F            Hint mode (Vimium-style link navigation)
  Alt+C            Copy selected text
  Ctrl+V           Paste from clipboard
  Alt+Left/Right   Back / Forward
  Ctrl+T / Ctrl+W  New tab / Close tab
  Alt+Up / Down    Previous / Next tab
  Ctrl+Q           Close this window and its tabs

Address bar:
  Type a URL or search query, then Enter. Right or Tab accepts a suggestion.
  /                List commands (Up/Down to select, Tab to complete)
  /b               Open casty://bookmarks
  /b query         Open the first matching bookmark
  /zoom 125        Set tab zoom (50–200%, +, -, reset)
  casty://settings  Open settings, clear cache or manage site data

Config: ~/.casty/config.json
Keys:   ~/.casty/keys.json

https://github.com/sanohiro/casty`);
  process.exit(0);
}

// Only the full browser loads the large module graph. Node <22.8 lacks
// this API and other runtimes may expose an unimplemented stub.
if (!options.doctor && !process.env.NODE_DISABLE_COMPILE_CACHE && !process.env.NODE_V8_COVERAGE &&
    !process.env.NODE_COMPILE_CACHE && typeof nodeModule.enableCompileCache === 'function') {
  try { nodeModule.enableCompileCache(); } catch {}
}

const [
  { loadConfig },
  { findChrome },
  kitty,
  { selectKeyboardFlags },
  { onThemeChange, imagesUseGridMargin, setImageShift },
] = await Promise.all([
  import('../lib/config.js'),
  import('../lib/chrome.js'),
  import('../lib/kitty.js'),
  import('../lib/kitty-keyboard.js'),
  import('../lib/terminal-input.js'),
]);
// Keep kitty as a module namespace so kitty.transport stays a live binding after probing.
const {
  sendFrame, endSync, clearPageFrame, resetFrameCache, clearScreen, clearForResize,
  hideCursor, showCursor, cleanup: cleanupTmp, selectCaptureFormat, fileProbeQuery,
  checkFileProbeReply, finishTransportProbe, setDisplaySize, refreshFrameOrigin, watchFrameOrigin,
  disableDedup, wrapKitty, finishFrames, holdFrames, setFrameAcks,
} = kitty;

const config = loadConfig();
if (options.imageLayer) kitty.configureImageLayer(options.imageLayer);
let headlessShellPath = options.headlessShellPath ?? config.headlessShellPath;
try {
  if (!options.doctor && headlessShellPath !== '') headlessShellPath = findChrome(headlessShellPath);
} catch (err) { diagnostic(`casty: ${err.message}`); process.exit(1); }

// Disconnect this window and restore its terminal even on an early exit.
let windowPeer, restoreDisplay, disableMouse;
const initialRaw = !!(options.doctor && process.stdin.isRaw);
function restoreInputMode() {
  if (!options.doctor || !!process.stdin.isRaw !== initialRaw) process.stdin.setRawMode(initialRaw);
}
let keyboardFlags = 0;
const followTheme = config.appearance === 'auto';
let scheme = followTheme ? null : config.appearance;
let terminalTitle = null;
process.on('exit', () => {
  windowPeer?.socket.destroy();
  try { restoreDisplay?.(); } catch {}
  // Reset to the terminal default, then pop the original title if the terminal saved it.
  try { if (terminalTitle !== null) process.stdout.write('\x1b]2;\x1b\\\x1b[23;2t'); } catch {}
  if (!options.doctor) { try { endSync(); disableMouse?.(); showCursor(); } catch {} }
  try { restoreInputMode(); } catch {}
  cleanupTmp();
});
// A pending frame reply is collected first, or it would reach the shell
let failing = false;
function fatal(err) {
  if (failing) return;
  failing = true;
  try { restoreDisplay?.(); } catch {}
  diagnostic('casty: fatal:', err?.stack || err);
  finishFrames().finally(() => process.exit(1));
}
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
// Signals before main() installs the graceful shutdown still clean up via 'exit'
let onSignal = () => process.exit(1);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => onSignal());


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
const macOption = options.macOption ?? (process.platform === 'darwin');


const VERSION_QUERY = '\x1b[>0q';
const XT_VERSION = /\x1bP>\|([^\x1b]{1,64})\x1b\\/;
const PARTIAL_VERSION = /\x1bP(?:>(?:\|[^\x1b]{0,64}\x1b?)?)?$/;
// A read can stop inside the ESC _ G introducer or the ESC \ terminator.
const PARTIAL_GRAPHICS = /\x1b(?:_(?:G[^\x1b]*)?)?$/;
let gridAligned = false;
let sideMargin = 0; // iTerm2 side margin in device px, see queryTermSize
const DA1 = /\x1b\[\?[\d;]*c/;

// Probe the terminal drawing the page, which can be outside tmux.
function graphicsProbe() {
  const layers = kitty.imageLayerProbe();
  let complete = false;
  return {
    query: (layers?.query ?? '') + wrapKitty(VERSION_QUERY),
    read(buf) {
      this.version ??= XT_VERSION.exec(buf)?.[1];
      if (!layers || complete) return;
      const end = buf.search(DA1);
      complete = end >= 0;
      layers.read(complete ? buf.slice(0, end) : buf);
    },
    apply() {
      kitty.setImageLayers(this.version, layers?.result());
    },
  };
}

// Read through DA1 so late replies do not reach the next probe or the shell.
function probeTerminal(query, onReply, sentinel = '\x1b[c') {
  return new Promise(resolve => {
    let buf = '';
    const finish = () => {
      clearTimeout(timeout);
      process.stdin.off('data', read);
      resolve();
    };
    const read = data => {
      buf += data;
      onReply(buf);
      if (DA1.test(buf)) finish();
      buf = buf.slice(-512);
    };
    const timeout = setTimeout(finish, TERM_QUERY_TIMEOUT);
    process.stdin.on('data', read);
    process.stdout.write(query + sentinel);
  });
}

// Probe on a temporary stack entry and restore it in the same write.
async function probeKeyboardFlags() {
  let reply;
  await probeTerminal('\x1b[>31u\x1b[?u\x1b[<u', buf => { reply ??= /\x1b\[\?(\d+)u/.exec(buf); });
  return selectKeyboardFlags(Number(reply?.[1] ?? 1));
}

let inlineConfirmed = false;
async function probeInline(outer) {
  // Query a single RGB pixel without placing an image. Remote tmux is
  // known only after XTVERSION, so wrap both requests after startup.
  const id = 0x7ca56;
  const query = wrapKitty(`\x1b_Ga=q,t=d,f=24,s=1,v=1,i=${id};AAAA\x1b\\`);
  const ok = new RegExp(`\x1b_Gi=${id};OK\x1b\\\\`);
  await probeTerminal(query + (outer?.query ?? ''), buf => {
    inlineConfirmed ||= ok.test(buf);
    outer?.read(buf);
  }, wrapKitty('\x1b[c'));
}

// Without access to tmux display, compare two known pane positions with the
// outer cursor. Let tmux redraw before requesting each position. An inactive
// pane cannot move the outer cursor, so reject replies that do not track both.
function queryRemoteOrigin(outer) {
  return new Promise(resolve => {
    let buf = '';
    const report = wrapKitty('\x1b[6n');
    // The first XTVERSION identified tmux. Ask the graphics terminal
    // through passthrough alongside the first cursor report.
    const finish = origin => {
      // A failed measurement after a pane move invalidates the old coordinates.
      kitty.setRemoteOrigin(origin);
      clearTimeout(first);
      clearTimeout(second);
      clearTimeout(timeout);
      process.stdin.off('data', read);
      process.stdout.write('\x1b8');
      resolve();
    };
    const read = data => {
      buf += data;
      outer?.read(buf);
      let a;
      for (const b of buf.matchAll(/\x1b\[(\d+);(\d+)R/g)) {
        if (a && +a[1] >= 2 && +a[2] >= 1 && +b[1] === +a[1] + 1 && +b[2] === +a[2] + 1)
          return finish({ top: +a[1] - 2, left: +a[2] - 1 });
        a = b;
      }
      buf = buf.slice(-512);
    };
    process.stdin.on('data', read);
    process.stdout.write('\x1b7\x1b[2;1H');
    const first = setTimeout(() => process.stdout.write((outer?.query ?? '') + report + '\x1b[3;2H'), 40);
    const second = setTimeout(() => process.stdout.write(report), 80);
    const timeout = setTimeout(finish, TERM_QUERY_TIMEOUT);
  });
}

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
  let reportedCell = null; // OSC 1337 ReportCellSize: points and backing scale
  async function finish(size) {
    // Frames wait for DA1 replies only if this terminal delivers them
    if (!keepAlive && useSentinel) setFrameAcks(sawDa1);
    clearTimeout(timeout);
    clearTimeout(fallbackTimer);
    process.stdin.removeListener('data', onData);
    // CSI 14t (points) covers the side margins too: half the rest is one margin
    const points = size?.points;
    if (!keepAlive && !kitty.tmux) gridAligned = imagesUseGridMargin(graphics.version);
    if (points && !gridAligned) {
      const cols = process.stdout.columns || 0;
      const shift = windowSize ? (windowSize.width - cols * points.width) / 2 : -1;
      // The margin is a fixed preference: a pty narrower than the window (not
      // snapped to cells, a relay) leaves more room, so keep the last real one
      if (shift >= 0 && shift <= 2 * points.width) sideMargin = Math.round(shift * points.scale);
      size.imageShiftX = sideMargin;
    }
    if (!keepAlive && keyboardFlags) keyboardFlags = await probeKeyboardFlags();
    const remoteTmux = kitty.tmux && !process.env.TMUX;
    const outer = remoteTmux && !keepAlive ? graphicsProbe() : null;
    if (options.doctor && !kitty.transportConfirmed) await probeInline(outer);
    else if (remoteTmux && !options.doctor) await queryRemoteOrigin(outer);
    (outer ?? graphics)?.apply();
    // Bind the replies to this tmux client before a slow browser launch.
    // The first paint checks again in case another client attached.
    if (!keepAlive && process.env.TMUX) refreshFrameOrigin();
    holdFrames(false);
    if (!keepAlive) {
      // Keep echo off until the input handler takes over. A late DA1 can
      // otherwise appear as literal text while Chrome starts.
      if (options.doctor) process.stdin.setRawMode(wasRaw);
      process.stdin.pause();
    }
    resolve(size);
  }

  if (!keepAlive) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
  }

  // Terminals answer queries in order and practically all answer DA1, so its
  // reply means every size report has arrived: finish then instead of
  // waiting out timeouts, without leaving a late reply to leak into the shell.
  // A short grace covers terminals that answer out of order or skip DA1.
  // tmux answers DA1 itself, so in tmux the sentinel goes through passthrough
  // to the outer terminal, after the transfer probes it orders (startup only).
  const tmux = kitty.tmux;
  const useSentinel = !tmux || !keepAlive;
  // WSL and SSH can lose TERM_PROGRAM. Query the terminal that draws
  // the images before the existing DA1, without another round trip.
  const graphics = keepAlive ? null : graphicsProbe();
  const probe = useSentinel && !keepAlive ? fileProbeQuery() : '';
  let buf = '', sawDa1 = false;
  let frameReplies = holdFrames(true, keepAlive && useSentinel);
  const grace = () => {
    fallbackTimer ??= setTimeout(() => finish(cellSize || windowSize), TERM_SENTINEL_GRACE);
  };
  const onData = (data) => {
    buf += data.toString();
    const cell = buf.match(/\x1b\[6;(\d+);(\d+)t/);
    // Precedes the CSI 16t reply, so it is seen first; require OSC terminator so split fractional scales are not truncated
    const scaled = buf.match(/\x1b\]1337;ReportCellSize=([\d.]+);([\d.]+);([\d.]+)(?:\x07|\x1b\\)/);
    if (scaled && +scaled[1] > 0 && +scaled[2] > 0 && +scaled[3] > 0) reportedCell ??= { height: +scaled[1], width: +scaled[2], scale: +scaled[3] };
    if (cell && +cell[1] > 0 && +cell[2] > 0) {
      // A CSI 16t reply equal to the reported points is in points (iTerm2), so it needs
      // the scale; WezTerm answers both, but CSI 16t there is already in pixels
      const r = reportedCell;
      cellSize ??= r && r.scale > 1 && Math.abs(cell[1] - r.height) < 1 && Math.abs(cell[2] - r.width) < 1
        ? { cellHeight: Math.round(r.height * r.scale), cellWidth: Math.round(r.width * r.scale), points: { width: r.width, scale: r.scale } }
        : { cellHeight: +cell[1], cellWidth: +cell[2] };
    }
    const window = buf.match(/\x1b\[4;(\d+);(\d+)t/);
    if (window && +window[1] > 0 && +window[2] > 0) windowSize ??= { height: +window[1], width: +window[2] };
    if (foregroundQuery) kitty.readForeground(buf);
    if (appearanceQuery) scheme = reportedScheme(buf) || scheme || backgroundScheme(buf);
    if (graphics) {
      if (!tmux) kitty.detectRemoteTmux(buf);
      graphics.read(buf);
    }
    if (probe) checkFileProbeReply(buf);
    if (!keepAlive && /\x1b\[\?\d+u/.test(buf)) keyboardFlags = 1;
    // Replies to frames sent before the query come first; they are not the sentinel
    for (let m; frameReplies && (m = DA1.exec(buf)); frameReplies--) buf = buf.slice(0, m.index) + buf.slice(m.index + m[0].length);
    const da1 = DA1.test(buf);
    sawDa1 ||= da1;
    buf = buf.slice(-256);
    if (useSentinel) {
      // A split reply can outlast the grace timer started by the cell
      // size. Point-based iTerm2 also needs the version for click alignment.
      if (graphics && !sawDa1 && (PARTIAL_GRAPHICS.test(buf) ||
          (!graphics.version && (PARTIAL_VERSION.test(buf) || (!tmux && cellSize?.points))))) {
        clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
        return;
      }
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
  const foregroundQuery = !keepAlive && !options.doctor && !tmux ? kitty.imeForegroundQuery : '';
  const appearanceQuery = !keepAlive && followTheme ? themeQuery : '';
  const timeout = setTimeout(() => finish(cellSize || windowSize), TERM_QUERY_TIMEOUT);
  process.stdin.on('data', onData);

  // Ask the immediate terminal, never the outer terminal through tmux.
  const keyboard = keepAlive ? '' : '\x1b[?u';
  const sentinel = !useSentinel ? '' : tmux ? wrapKitty('\x1b[c') : '\x1b[c';
  // Answered by iTerm2 and WezTerm, ignored elsewhere
  process.stdout.write(`${foregroundQuery}${appearanceQuery}\x1b]1337;ReportCellSize\x1b\\\x1b[16t\x1b[14t${probe}${graphics?.query ?? ''}${keyboard}${sentinel}`);
  return promise;
}

// Get terminal info
// keepAlive: true during operation (SIGWINCH) to avoid killing stdin
// previous: the current geometry during a resize. A reply that came too late
// (a slow link busy with frames) keeps its cell size rather than the default.
async function getTermInfo({ keepAlive = false, previous } = {}) {
  const reportedSize = await queryTermSize({ keepAlive });
  const cols = process.stdout.columns || 80;
  const rows = process.stdout.rows || 24;
  if (reportedSize?.cellWidth || (reportedSize?.width >= cols && reportedSize.height >= rows)) {
    // The window can contain padding; only CSI 16t reports the true cell size.
    const cellWidth = reportedSize.cellWidth || Math.floor(reportedSize.width / cols);
    const cellHeight = reportedSize.cellHeight || Math.floor(reportedSize.height / rows);
    const width = cellWidth * cols;
    const height = cellHeight * rows;
    const zoom = calcZoom(cellWidth);
    const sizeSource = reportedSize.cellWidth ? 'cell' : 'window';
    setImageShift(reportedSize.imageShiftX || 0);
    return { cols, rows, width, height, cellWidth, cellHeight, zoom, sizeSource };
  }

  const known = previous && previous.sizeSource !== 'fallback';
  const cellWidth = known ? previous.cellWidth : Math.max(1, parseInt(process.env.CASTY_CELL_WIDTH) || 10);
  const cellHeight = known ? previous.cellHeight : Math.max(1, parseInt(process.env.CASTY_CELL_HEIGHT) || 20);
  const zoom = calcZoom(cellWidth);
  return {
    cols, rows,
    width: cols * cellWidth,
    height: rows * cellHeight,
    cellWidth, cellHeight, zoom, sizeSource: known ? previous.sizeSource : 'fallback',
  };
}

async function main() {
  const [
    term,
    { toURL, ZOOM_LEVELS },
    { setupPage, startScreencast, stopScreencast },
    { enableMouse, disableMouse: resetMouse, deferResizeDuringPaste, downloadSaved, mouseMode, mouseFormat, startInputHandling },
    { internalAddress },
    { connectWindow, WindowPage },
    { watchCaret },
    { TabBar, nextTabMetadata, pageIcon, windowTitle },
    { loadKeyBindings },
    { mouseTraceFile, traceMouse },
  ] = await Promise.all([
    getTermInfo(),
    import('../lib/urlbar.js'),
    import('../lib/browser.js'),
    import('../lib/input.js'),
    import('../lib/pages/validation.js'),
    import('../lib/window-session.js'),
    import('../lib/ime.js'),
    import('../lib/tabbar.js'),
    import('../lib/keys.js'),
    import('../lib/trace.js'),
  ]);
  disableMouse = resetMouse;
  const bindings = loadKeyBindings();
  finishTransportProbe();
  const tabs = new Map();
  let settings;
  function applySettings(next) {
    if (settings && next.revision <= settings.revision) return;
    settings = next;
    Object.assign(config, next.preferences);
    // Keep settings data on the private management origin. A navigation can
    // replace the document between the URL check and the CDP command.
    for (const tab of tabs.values()) if (tab.url === 'casty://settings') {
      tab.client?.send('Runtime.evaluate', {
        expression: `if (location.origin + location.pathname === ${JSON.stringify(pages.settingsUrl)})
          window.dispatchEvent(new Event('casty-settings-changed'))`,
      }).catch(() => {});
    }
  }
  const { peer, browser } = await connectWindow({ zoom: term.zoom, headlessShellPath }, applySettings);
  windowPeer = peer;
  applySettings(browser.settings);
  const requestedUrl = toURL(options.url?.trim() || config.homeUrl);
  if (!requestedUrl) diagnostic('casty: Bookmark not found. Opening bookmarks.');
  const url = requestedUrl || 'casty://bookmarks';
  const strip = new TabBar();
  const releaseOwners = new Map();
  let mediaActivity = '';
  function setActivity(kinds) {
    mediaActivity = kinds.length ? '[' + kinds.map(k => k === 'audio' ? 'Mic' : 'Cam').join('+') + '] ' : '';
    for (const tab of tabs.values()) {
      if (tab.input) { tab.input.mediaActivity = mediaActivity; tab.input.render(); }
    }
  }
  setActivity(browser.activity);
  peer.on('activity', setActivity);
  peer.on('downloadSaved', result => {
    downloadSaved(result, [...tabs.values()].map(tab => tab.input).filter(Boolean));
  });
  peer.on('pageEvent', ({ id, method, params }) => {
    tabs.get(id)?.client?.receiveEvent(method, params);
  });
  peer.handle = (method, { id, origin, kinds }) =>
    method === 'permission' && active?.id === id && active.input?.requestMedia(origin, kinds);
  let geometry = term, active = null, stream = null, queryingSize = false;
  let stopWatchingPane, paneHidden = false;
  let shuttingDown = false, transition = Promise.resolve();
  let delayedTimers = [], openingTimer;
  const screenshotFormat = selectCaptureFormat(config.format);
  // Lazy-load internal-pages.js (and node:http) only when a casty:// URL is actually opened.
  let realPages = null, loadingPages = null;
  function settingsTab() {
    if (active?.url !== 'casty://settings' || shuttingDown) throw new Error('Settings closed');
    return active;
  }
  const internalPageHandlers = {
    getSettings: cached => cached ? settings : peer.request('readSettings'),
    save: (kind, edit) => peer.request('save', { kind, edit }),
    getSettingsClient: () => settingsTab().client,
    recentSites: () => settingsTab().input.history.origins(),
    clearCache: () => {
      if (!active?.client || shuttingDown) throw new Error('Window closed');
      return active.client.send('Network.clearBrowserCache');
    },
    async openBookmark(url, requestId) {
      const tab = active;
      if (tab?.url !== 'casty://bookmarks') return false;
      const { result } = await tab.client.send('Runtime.evaluate', {
        expression: 'document.documentElement.dataset.openBookmark', returnByValue: true,
      });
      if (result.value !== requestId || tab !== active) return false;
      await stream?.noteMotion();
      await tab.input.navigateTo(url);
      return true;
    },
  };
  const pages = {
    get settingsUrl() { return realPages?.settingsUrl; },
    async resolve(url) {
      if (!internalAddress(url)) return url;
      if (shuttingDown) throw new Error('Window closed');
      if (!realPages) {
        loadingPages ??= import('../lib/internal-pages.js').then(({ createInternalPages }) => {
          realPages = createInternalPages(internalPageHandlers);
          if (shuttingDown) realPages.close();
          return realPages;
        });
        await loadingPages;
      }
      if (shuttingDown) throw new Error('Window closed');
      return realPages.resolve(url);
    },
    display(url) { return realPages ? realPages.display(url) : url; },
    close() { realPages?.close(); },
  };

  // Target events, tab commands and resizes share one active screencast.
  function changeView(fn) {
    const result = transition.then(() => !shuttingDown && fn());
    transition = result.catch(err => {
      if (!shuttingDown) diagnostic('casty: view error:', err.message);
      return false;
    });
    return transition;
  }
  const tabRow = () => tabs.size > 1 && geometry.rows >= 3 ? geometry.rows : 0;
  function zoomTab(tab, value) {
    return changeView(async () => {
      if (tab !== active) return;
      const current = tab.percent ?? 100;
      const percent = value === '+' ? ZOOM_LEVELS.find(n => n > current) ?? current
        : value === '-' ? ZOOM_LEVELS.findLast(n => n < current) ?? current
        : value === 'reset' ? 100 : value ? Number(value.replace('%', '')) : current;
      if (percent !== current && percent >= 50 && percent <= 200) {
        const previous = tab.view;
        tab.percent = percent;
        try { await display(tab, 'zoom'); }
        catch (error) {
          tab.percent = current;
          tab.view = previous;
          tab.input.updateCellSize(geometry.cellWidth, geometry.cellHeight, previous.zoom);
          await tab.client.setViewport({ ...previous, nativeScale: browser.nativeScale });
          await startStream(tab, false);
          throw error;
        } finally { tab.input.ready(); }
      } else stream?.redraw();
      tab.input.flash(percent < 50 || percent > 200 ? 'Zoom range: 50–200%' : 'Zoom: ' + percent + '%', 1600);
    });
  }
  function viewport(tab = active) {
    const zoom = geometry.zoom * ((tab?.percent ?? 100) / 100);
    const rows = Math.max(1, geometry.rows - 1 - Number(!!tabRow()));
    const pixels = rows * geometry.cellHeight;
    return { rows, pixels, zoom, width: Math.max(1, Math.round(geometry.width / zoom)),
      height: Math.max(1, Math.round(pixels / zoom)) };
  }
  function drawTabs(force = false) {
    if (shuttingDown || !active) return;
    const title = active.windowTitle ??= windowTitle(active.title);
    if (title !== terminalTitle) {
      // Save the terminal's original window title once and restore it on exit.
      const save = terminalTitle === null ? '\x1b[22;2t' : '';
      process.stdout.write(save + '\x1b]2;' + title + '\x1b\\');
      terminalTitle = title;
    }
    strip.draw(tabs, active, geometry.cols, tabRow(), force, scheme);
  }
  function drawTabMetadata(tab) {
    // Only titles and icons are local to a tab. Hidden dialogs still update the arrows.
    const hits = strip.layout?.hits;
    if (tab !== active && hits && hits.length < tabs.size && !hits.some(hit => hit.id === tab.id)) return;
    drawTabs();
  }
  function loadIcon(tab) {
    if (!tab.client || !tabRow() || tab.iconUrl === undefined || tab.iconRequest) return;
    // Remember the attempt, including a missing icon, until this document or its icon changes.
    const request = tab.iconRequest = {};
    tab.client.send('Runtime.evaluate', {
      expression: `(${pageIcon})(${JSON.stringify(tab.iconUrl)})`, awaitPromise: true, returnByValue: true,
    }, 6000).then(({ result }) => {
      const rgba = result?.value;
      if (tabs.has(tab.id) && tab.iconRequest === request && typeof rgba === 'string' && /^[A-Za-z0-9+/]{1366}==$/.test(rgba)) {
        tab.icon = rgba;
        drawTabMetadata(tab);
      }
    }).catch(() => {});
  }
  async function watchMetadata(tab) {
    if (tab.metadataWatch) return;
    const watch = tab.metadataWatch = {};
    const current = () => tabs.has(tab.id) && tab.metadataWatch === watch && !shuttingDown;
    tab.input.setPageCaret(null);
    void watchCaret(tab.client, current, tab.input.setPageCaret);
    let previous, lastUpdate = 0;
    try {
      while (current()) {
        const { result } = await tab.client.send('Runtime.evaluate', {
          expression: `(${nextTabMetadata})(${JSON.stringify(previous)})`, awaitPromise: true, returnByValue: true,
        }, 0);
        const value = result?.value;
        // A title-only reply can omit an unchanged icon URL, including a large data URI.
        const href = value?.icon === undefined ? previous?.icon : value.icon;
        if (tab.metadataWatch !== watch || typeof value?.title !== 'string' || typeof href !== 'string') break;
        const icon = href.length <= 65536 ? href : '';
        const title = value.title.slice(0, 256);
        const iconChanged = tab.iconUrl !== icon;
        if (iconChanged) {
          tab.iconUrl = icon;
          tab.icon = null;
          tab.iconRequest = null;
          loadIcon(tab);
        }
        previous = { title, icon };
        if (tab.title !== title) {
          tab.title = title;
          tab.windowTitle = null;
          drawTabMetadata(tab);
        } else if (iconChanged) drawTabMetadata(tab);
        // Throttle tight-loop title/icon mutations so a hostile page cannot flood stdout.
        const now = Date.now();
        const gap = now - lastUpdate;
        lastUpdate = now;
        if (gap < 100) await new Promise(r => setTimeout(r, 100 - gap).unref());
      }
    } catch { /* Navigation or tab closure destroys the execution context. */ }
    finally { if (tab.metadataWatch === watch) tab.metadataWatch = null; }
  }
  function loaded(tab) {
    if (shuttingDown) return;
    closeDocumentReady(tab);
    if (!tab.opening) tab.input.waitForDocument(false);
    if (tab === active) delayedCapture();
    void watchMetadata(tab);
  }
  function delayedCapture() {
    if (shuttingDown) return;
    for (const t of delayedTimers) clearTimeout(t);
    delayedTimers = DELAYED_CAPTURE_MS.filter(Boolean).map(ms => setTimeout(() => stream?.forceCapture(), ms));
    stream?.forceCapture();
  }
  function update(tab, url) {
    url = pages.display(url);
    tab.url = url;
  }
  function cancelCloseHandoff(tab) {
    if (tab.closing?.selected) {
      tab.closing.selected(null);
      tab.closing.selected = null;
    }
  }
  function closeDocumentReady(tab) {
    const closing = tab.closing;
    if (!closing) return;
    closing.documentReady = true;
    if (closing.retry) requestPageClose(tab);
  }
  function requestPageClose(tab) {
    const closing = tab.closing;
    closing.documentReady = closing.retry = false;
    void tab.client.send('Page.close').catch(err => {
      // The host can still close a page whose own connection is gone.
      if (!/connection closed/i.test(err.message) || !tabs.has(tab.id)) throw err;
      return peer.request('closeTab', { id: tab.id });
    }).catch(err => {
      if (tab.closing !== closing || shuttingDown || !tabs.has(tab.id)) return;
      // During a renderer swap Chrome can reject Page.close before the new
      // document is active. Its commit or load may already have been reported.
      if (err.message === 'Not attached to an active page') {
        closing.retry = true;
        if (closing.documentReady) requestPageClose(tab);
        return;
      }
      cancelCloseHandoff(tab);
      tab.closing = null;
      diagnostic('casty: close error:', err.message);
    });
  }
  async function prepare(tab) {
    const { pixels } = viewport();
    const id = tab.id;
    const mediaTab = browser.mediaPort && { navigate: origin => peer.request('document', { id, origin }) };
    if (shuttingDown) throw new Error('Window closed');
    const client = new WindowPage(peer, id);
    tabs.set(id, tab);
    tab.windowTitle = null;
    tab.client = client;
    client.on('error', err => diagnostic('casty: page CDP error:', err.message));
    tab.input = startInputHandling(client, geometry.cellWidth, geometry.cellHeight, geometry.zoom, bindings,
      (paused = true) => { tab.paused = paused; if (paused && tab === active) resetFrameCache(); },
      ({ redraw = false } = {}) => {
        if (tab !== active || tab.paused) return;
        return redraw ? stream?.redraw() : stream?.forceCapture();
      },
      () => tab === active && stream?.noteMotion(),
      { keyboardFlags, macOption, lineScroll: config.scrollStep === 'line' || (config.scrollStep === 'auto' && macOption), pages, initiallyActive: tab === active, ready: false, queryingSize: () => queryingSize, streamingMotion: () => tab === active && stream?.motion, tabs: { row: tabRow, hit: (col, middle) => strip.action(col, middle), act, releaseOwners,
        zoom: value => zoomTab(tab, value),
        bookmark: async url => {
          // Snapshot the title before yielding. The tab can navigate while
          // loading the helper. Only the shared host writes the revision.
          const title = tab.title;
          const { bookmarkEdit } = await import('../lib/page-data.js');
          const edit = bookmarkEdit(url, title);
          if (!edit) return false;
          await internalPageHandlers.save('bookmarks', edit);
          return true;
        },
        dialogChanged: () => drawTabs(),
        hasDialog: () => [...tabs.values()].some(item => item.input?.hasDialog),
        beginLink: background => peer.request('beginLink', { id, background }),
        endLink: () => peer.request('endLink', { id }).catch(() => {}),
        forward: str => active?.input?.receive(str) } });
    tab.input.scheme = scheme;
    tab.input.mediaActivity = mediaActivity;
    tab.input.setFrame({ id, url: tab.url || 'about:blank' });
    client.on('Page.frameNavigated', ({ frame }) => {
      if (frame.parentId) return;
      if (tab === active) resetFrameCache();
      closeDocumentReady(tab);
      tab.input.cancelMedia();
      tab.metadataWatch = null;
      tab.title = '';
      tab.windowTitle = null;
      tab.iconUrl = undefined;
      tab.iconRequest = null;
      tab.icon = null;
      if (frame.url !== 'about:blank') tab.opening = false;
      update(tab, frame.unreachableUrl || frame.url + (frame.urlFragment || ''));
      void watchMetadata(tab);
      if (tab === active) delayedCapture();
      drawTabs();
    });
    client.on('Page.documentOpened', ({ frame }) => {
      if (frame.parentId) return;
      // document.open() keeps the execution context and its pending watches.
      void watchMetadata(tab);
      if (tab === active) {
        resetFrameCache();
        delayedCapture();
      }
    });
    client.on('Page.javascriptDialogOpening', () => {
      if (!tab.closing) return;
      cancelCloseHandoff(tab);
      const from = tab.closing.from;
      if (from !== tab.id) void changeView(() => active.id === from && tabs.has(id) && tab.input.hasDialog && display(tab));
    });
    client.on('Page.javascriptDialogClosed', ({ result }) => {
      if (!result) tab.closing = null;
    });
    client.on('Page.domContentEventFired', () => loaded(tab));
    client.on('Page.loadEventFired', () => loaded(tab));
    client.on('Page.frameStoppedLoading', ({ frameId }) => {
      if (frameId === id && !tab.opening) tab.input.waitForDocument(false);
    });
    client.on('Page.navigatedWithinDocument', () => { if (tab === active) delayedCapture(); });
    await client.connect(`ws://127.0.0.1:${browser.port}/devtools/page/${id}`);
    if (shuttingDown) throw new Error('Window closed');
    // A paused link target can delay the media reply until setupPage resumes it.
    const appearance = scheme && applyScheme(client, scheme).catch(() => {});
    // The host resumes new link targets on a different CDP session. Install
    // interception first so the initial document can already ask for Basic.
    await Promise.all([
      tab.input.enableAuth(),
      // Observe failures on the host's Page session. Older shells may lack
      // this domain. Leave all certificate decisions to Chrome.
      client.send('Security.enable').catch(() => {}),
    ]);
    const prepared = await setupPage(browser, {
      width: geometry.width, height: pixels, zoom: geometry.zoom,
      nativeScale: browser.nativeScale, targetId: id, mediaPort: browser.mediaPort, mediaTab,
      session: client,
    });
    if (appearance) await appearance;
    if (shuttingDown) throw new Error('Window closed');
    tab.view = { width: prepared.cssWidth, height: prepared.cssHeight, zoom: geometry.zoom };
    return prepared;
  }
  async function minimize(tab) {
    if (!config.minimizeBackgroundTabs || !tab || !tabs.has(tab.id) || tab.input?.hasDialog) return;
    await peer.request('background', { id: tab.id }).catch(() => {});
  }
  async function stopStream() {
    clearTimeout(openingTimer);
    for (const t of delayedTimers) clearTimeout(t);
    delayedTimers = [];
    if (!stream) return;
    const previous = stream;
    stream = null;
    await stopScreencast(previous.client, previous.cleanup);
  }
  async function startStream(tab, motion) {
    if (paneHidden) return;
    const next = await startScreencast(tab.client, { ...tab.view, format: screenshotFormat, motion,
      adaptiveResolution: config.adaptiveResolution, displayScale: geometry.zoom, nativeScale: browser.nativeScale,
      paused: () => !!tab.paused && !tab.repaintPaused,
      onFrame(data, moved) {
        if (shuttingDown || active !== tab || (tab.paused && !tab.repaintPaused) || tab.opening) return;
        tab.repaintPaused = false;
        const dropped = sendFrame(data, moved);
        tab.input.renderIfDirty();
        return dropped;
      },
    });
    if (shuttingDown) return stopScreencast(tab.client, next.cleanup);
    stream = next;
    stream.client = tab.client;
  }
  async function display(tab, resize = false, selected) {
    if (shuttingDown || !tab) return false;
    if (!resize && tab === active && stream) return;
    const { rows, width, height, zoom } = viewport(tab);
    const previous = active;
    const stopped = stopStream();
    tab.input?.ready(false);
    // A popup can open a dialog before its setup commands finish.
    if (previous !== tab) {
      if (previous && tabs.has(previous.id)) cancelCloseHandoff(previous);
      previous?.input?.setActive(false);
      active = tab;
      tab.input?.setActive(true);
      // A modal dialog can block Chrome activation until it is answered.
      if (tab.input?.hasDialog) { tab.input.render(); drawTabs(); }
    }
    try {
      const preparing = !tab.client && prepare(tab);
      selected?.(tab.input);
      if (preparing) await preparing;
      if (!tabs.has(tab.id) || shuttingDown) return;
      if (previous !== tab) await peer.request('activate', { id: tab.id });
      await stopped;
      if (shuttingDown) return;
      setDisplaySize(geometry.cols, rows, !previous || resize === 'terminal');
      if (!previous) clearScreen();
      else if (resize === 'terminal') clearForResize();
      else resetFrameCache();
      tab.input.updateCellSize(geometry.cellWidth, geometry.cellHeight, zoom);
      tab.input.render();
      drawTabs(resize === 'terminal');
      if (tab.opening) {
        openingTimer = setTimeout(() => {
          if (tab === active && tab.opening) clearPageFrame();
        }, Math.max(0, tab.opening + 400 - Date.now()));
      }
      if (tab.view.width !== width || tab.view.height !== height || tab.view.zoom !== zoom) {
        const view = { width, height, zoom };
        await tab.client.setViewport({ ...view, nativeScale: browser.nativeScale });
        tab.view = view;
      }
      traceMouse('viewport', { width, height, zoom, cols: geometry.cols, rows: geometry.rows, sizeSource: geometry.sizeSource });
      if (shuttingDown) return;
      tab.repaintPaused = !!resize && tab.paused;
      // A paused editor needs a screenshot of the committed viewport.
      // Opening a new URL starts in motion mode to skip a wasted about:blank screenshot.
      await startStream(tab, (!!resize || !!tab.opening) && !tab.paused);
      // Leave the previous page visible until the new stream succeeds.
      if (previous !== tab) await minimize(previous);
    } catch (err) {
      await stopped;
      if (previous !== tab && previous?.view && tabs.has(previous.id) && !shuttingDown) {
        tab.input?.setActive(false);
        active = previous;
        previous.input.ready(false);
        previous.input.setActive(true);
        tab.input?.ready();
        await peer.request('activate', { id: previous.id }).catch(() => {});
        previous.input.render();
        drawTabs(true);
        await startStream(previous, false);
      } else if (resize !== 'terminal' && resize !== 'zoom' && tab.view && !shuttingDown) {
        await startStream(tab, false);
      }
      throw err;
    } finally {
      // Terminal resizes release their input after any geometry rollback.
      if (!shuttingDown && resize !== 'terminal' && resize !== 'zoom') active?.input?.ready();
    }
    for (const item of tabs.values()) loadIcon(item);
  }
  async function remove(id) {
    if (shuttingDown) return;
    const ids = [...tabs.keys()], index = ids.indexOf(id);
    if (index < 0) return;
    const tab = tabs.get(id);
    const before = tabRow();
    tabs.delete(id);
    tab.input?.cancelMedia();
    tab.input?.releaseOwnership();
    tab.input?.setActive(false);
    tab.client?.close();
    try {
      if (!tabs.size) return shutdown();
      if (active === tab) {
        const next = tabs.get(tab.openerId) || tabs.get(ids[index + 1] || ids[index - 1]);
        await display(next, false, tab.closing?.selected);
      } else if (before !== tabRow()) await display(active, 'layout');
      else drawTabs();
    } finally { cancelCloseHandoff(tab); }
  }
  async function openPage(tab, url, selected) {
    tab.opening = url !== 'about:blank' && Date.now();
    if (tab.opening) {
      // An address editor opened by typeahead should start at the requested URL.
      tab.input.setUrl(pages.display(url), true);
      tab.input.waitForDocument(true);
    }
    await display(tab, false, selected);
    if (shuttingDown || !tabs.has(tab.id)) return;
    const finishOpening = () => {
      tab.input.waitForDocument(false);
      if (!tab.opening) return;
      tab.opening = false;
      if (tab === active) {
        // Exit motion mode immediately so a failed/download navigation repaints without waiting for MOTION_HOLD.
        stream?.redraw();
        delayedCapture();
      }
    };
    // The view queue must be free while Chrome waits for response headers.
    tab.input.navigateTo(url).then(({ errorText, loaderId, isDownload }) => {
      if (errorText || !loaderId || isDownload) finishOpening();
    }, err => {
      finishOpening();
      if (!shuttingDown && tabs.has(tab.id)) diagnostic('casty: navigate error:', err.message);
    });
  }
  function act(name, id, selected) {
    return changeView(async () => {
      const ids = [...tabs.keys()];
      if (name === 'tab_new') {
        const url = id || toURL(config.homeUrl) || 'about:blank';
        const targetId = await peer.request('create');
        const tab = tabs.get(targetId) || { id: targetId, url: 'about:blank' };
        tabs.set(targetId, tab);
        try {
          await prepare(tab);
          await openPage(tab, url, selected);
        } catch (err) {
          await peer.request('closeTab', { id: targetId }).catch(() => {});
          await remove(targetId);
          throw err;
        }
      } else if (name === 'tab_close') {
        const tab = tabs.get(id || active.id);
        if (tab?.closing?.retry) return requestPageClose(tab);
        if (!tab || tab.closing) return;
        // Only target destruction commits a close. Neither a busy renderer
        // nor its confirmation should hold up other window commands.
        tab.closing = { from: active?.id, selected: tab === active && !tab.input.hasDialog ? selected : null };
        requestPageClose(tab);
        if (tab.closing.selected) return 'closing';
        if (tab === active && tab.input.hasDialog) selected?.(null);
      } else if (name === 'tab_select') return display(tabs.get(id), false, selected);
      else if (name === 'tab_previous' || name === 'tab_next') {
        const delta = name === 'tab_previous' ? -1 : 1;
        await display(tabs.get(ids[(ids.indexOf(active.id) + delta + ids.length) % ids.length]), false, selected);
      }
    });
  }

  onSignal = () => shutdown();
  peer.on('opened', ({ info, background }) => {
    void changeView(async () => {
      const row = tabRow();
      const tab = { id: info.targetId, openerId: info.openerId, title: info.title, url: pages.display(info.url) };
      tabs.set(tab.id, tab);
      try {
        if (!background) await display(tab);
        else {
          await prepare(tab);
          await minimize(tab);
          if (row !== tabRow()) await display(active, 'layout');
          else drawTabs();
        }
      } catch (err) {
        await peer.request('closeTab', { id: tab.id }).catch(() => {});
        await remove(tab.id);
        throw err;
      }
    });
  });
  peer.on('changed', info => {
    const tab = tabs.get(info.targetId);
    if (!tab) return;
    const before = tab.url;
    update(tab, info.url);
    if (tab.url !== before) drawTabs();
  });
  peer.on('destroyed', id => { void changeView(() => remove(id)); });
  peer.on('close', () => { void shutdown('browser connection closed'); });
  let firstTab;
  try {
    firstTab = { id: await peer.request('create'), url: 'about:blank' };
    await prepare(firstTab);
  } catch (err) { if (shuttingDown) return; throw err; }
  if (shuttingDown) return;

  diagnostic(`casty: ${term.width}x${term.height} cell=${term.cellWidth}x${term.cellHeight} size=${term.sizeSource} zoom=${term.zoom.toFixed(2)} mouse=${mouseFormat()} tracking=${mouseMode} transport=${kitty.transport} format=${screenshotFormat} macOption=${macOption} keyboardFlags=${keyboardFlags}`);
  if (mouseTraceFile) diagnostic(`casty: mouse trace ${mouseTraceFile}`);
  // tmux can report extended keys per pane when enabled by the user.
  const tmuxKeys = !keyboardFlags && kitty.tmux;
  restoreDisplay = () => {
    restoreDisplay = null;
    if (followTheme) {
      onThemeChange(null);
      process.stdout.write('\x1b[?2031l');
    }
    process.stdout.write(kitty.setImeCursor(0, 0) + '\x1b[?1004l');
    if (keyboardFlags) process.stdout.write('\x1b[<u');
    else if (tmuxKeys) process.stdout.write('\x1b[>4m');
    strip.draw(tabs, active, geometry.cols, 0);
    clearScreen();
  };
  if (keyboardFlags) process.stdout.write(`\x1b[>${keyboardFlags}u`);
  else if (tmuxKeys) process.stdout.write('\x1b[>4;1m');
  process.stdout.write('\x1b[?1004h');
  if (followTheme) {
    onThemeChange(value => {
      if (value === scheme || shuttingDown) return;
      scheme = value;
      kitty.refreshForeground();
      drawTabs();
      for (const tab of tabs.values()) {
        if (!tab.client) continue;
        if (tab.input) {
          tab.input.scheme = value;
          if (tab === active) tab.input.render();
        }
        applyScheme(tab.client, value).then(() => {
          if (tab === active && !shuttingDown) {
            resetFrameCache();
            stream?.redraw();
          }
        }).catch(() => {});
      }
    });
    process.stdout.write('\x1b[?2031h');
  }
  hideCursor();
  enableMouse();
  await changeView(() => openPage(firstTab, url));
  firstTab = null; // Window callbacks would otherwise retain the initial tab after it closes.
  if (shuttingDown) return;

  function refreshPane(returned = false) {
    if (shuttingDown || !active || (!refreshFrameOrigin() && !returned)) return;
    resetFrameCache();
    drawTabs(true);
    active.repaintPaused = active.paused;
    void stream?.redraw();
  }
  stopWatchingPane = watchFrameOrigin((hidden, returned) => void changeView(async () => {
    paneHidden = hidden;
    if (hidden) {
      resetFrameCache();
      await stopStream();
      return;
    }
    refreshPane(returned);
    if (returned && active && !stream) await startStream(active, false);
  }));

  async function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    stopWatchingPane?.();
    onSignal = () => process.exit(0);
    for (const tab of tabs.values()) tab.input?.cancelAuth();
    pages.close();
    void stopStream().catch(() => {});
    await finishFrames();
    active?.input?.setActive(false);
    restoreDisplay?.();
    disableMouse();
    showCursor();
    try { restoreInputMode(); process.stdin.pause(); } catch {}
    diagnostic(`casty: ${reason || 'shutting down...'}`);
    await peer.request('leave', {}, 6500).catch(() => {});
    for (const tab of tabs.values()) tab.client?.close();
    peer.socket.end();
    process.exit(0);
  }
  let resizeTimer, lastWinch = 0, resizeQueued = false;
  function resize() {
    if (shuttingDown || resizeQueued) return;
    resizeQueued = true;
    return changeView(async () => {
      resizeQueued = false; // Read the latest geometry when this resize reaches the queue.
      if (deferResizeDuringPaste(resize)) return;
      queryingSize = true;
      let t;
      try { t = await getTermInfo({ keepAlive: true, previous: geometry }); }
      finally { queryingSize = false; }
      if (shuttingDown) return;
      if (['cols', 'rows', 'cellHeight', 'cellWidth'].every(k => t[k] === geometry[k])) {
        refreshPane();
        return;
      }
      const previous = geometry, previousView = active?.view;
      geometry = t;
      const v = viewport();
      diagnostic(`casty: resize ${v.width}x${v.height} (dev:${t.width}x${v.pixels}) cell:${t.cellWidth}x${t.cellHeight} size:${t.sizeSource} zoom:${t.zoom.toFixed(2)}`);
      disableDedup(3000);
      try { await display(active, 'terminal'); }
      catch (error) {
        if (shuttingDown) return;
        geometry = previous;
        setDisplaySize(previous.cols, viewport().rows);
        active?.input?.updateCellSize(previous.cellWidth, previous.cellHeight, previousView?.zoom ?? previous.zoom);
        active?.input?.render();
        drawTabs(true);
        if (previousView && active && !stream && !shuttingDown) {
          await active.client.setViewport({ ...previousView, nativeScale: browser.nativeScale }).catch(() => {});
          active.view = previousView;
          active.repaintPaused = active.paused;
          await startStream(active, false);
        }
        throw error;
      } finally {
        if (!shuttingDown) active?.input?.ready();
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
  if (options.doctor) {
    const { doctor } = await import('../lib/doctor.js');
    const term = process.stdin.isTTY && process.stdout.isTTY ? await getTermInfo() : null;
    process.exitCode = doctor({ term, keyboardFlags, scheme, headlessShellPath, inlineConfirmed });
  } else await main();
} catch (err) {
  // Collect a pending frame reply, then restore stdin from raw mode (prevent reply leaks)
  await finishFrames();
  try { restoreInputMode(); process.stdin.pause(); } catch {}
  try { restoreDisplay?.(); } catch {}
  diagnostic('casty: error:', err.message);
  windowPeer?.socket.destroy();
  process.exit(1); // 'exit' handler restores the terminal
}
