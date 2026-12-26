// One detached host owns the profile, Chrome and tab discovery for all terminals.
import { createServer } from 'node:net';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CDPClient } from './cdp.js';
import { startBrowser } from './browser.js';
import { claimDirectory, findChrome } from './chrome.js';
import { configPath, DEFAULTS, loadConfig } from './config.js';
import { trackDownloads } from './downloads.js';
import { startMedia } from './media.js';
import { readPage, savePage } from './page-data.js';
import { watchConfig } from './watch-config.js';
import { settingError } from './pages/validation.js';
import { sessionFile, windowProtocol, WindowConnection } from './window-session.js';

const connections = new Set(), windows = new Set(), targets = new Map(), sessions = new Map();
const control = new CDPClient();
const startup = new AbortController();
const dir = mkdtempSync('/tmp/casty-host-');
const endpoint = join(dir, 'windows.sock');
let releaseHost, browser, starting, closing, media, mediaCleanup, downloads, activity = [], nativeScale, shell;
let windowHistory = [];
const parkedLinks = new Map();
const terminalPageEvents = new Set([
  'Page.frameNavigated', 'Page.documentOpened', 'Page.navigatedWithinDocument', 'Page.domContentEventFired',
  'Page.loadEventFired', 'Page.frameStoppedLoading', 'Page.javascriptDialogOpening', 'Page.javascriptDialogClosed',
  'Page.fileChooserOpened',
]);
let cancelInstaller = null;
const pruneAbort = new AbortController();
let creating = 0, link, linkQueue = Promise.resolve();
const send = (peer, method, params) => peer?.write({ method, params });
const broadcast = (method, params) => { for (const peer of windows) send(peer, method, params); };

let settingsState;
function refreshSettings(saved) {
  let next;
  try { next = saved ?? readPage('settings'); }
  catch (err) {
    const error = err.status === 422 ? 'Fix the invalid config.json to continue editing.' :
      err.status === 409 ? err.message : 'Cannot read config.json. Check file permissions.';
    next = { error, status: err.status || 500 };
  }
  if (settingsState && next.version === settingsState.version && next.error === settingsState.error) return settingsState;
  const preferences = { ...settingsState?.preferences };
  for (const key of ['homeUrl', 'searchUrl', 'pdfPaper']) {
    const value = next.settings?.[key];
    if (!settingError(key, value)) preferences[key] = value;
    else preferences[key] ??= DEFAULTS[key];
  }
  settingsState = { ...next, preferences, revision: (settingsState?.revision || 0) + 1 };
  broadcast('settings', settingsState);
  return settingsState;
}
let stopWatchingConfig;

function markActive(peer) {
  windowHistory = [peer, ...windowHistory.filter(win => win !== peer)];
}

function own(id, peer) {
  const device = media?.createTab?.((origin, kinds) =>
    peer.request('permission', { id, origin, kinds }).catch(() => false));
  targets.set(id, { peer, device });
}

// Chrome supplies openerId for site-created windows. A native modified click
// has no openerId, so match its navigation event during the mouse release.
function route() {
  if (creating || closing) return;
  let waiting = false;
  for (const [id, tab] of sessions) {
    if (tab.closing || targets.get(id)) continue;
    const parent = targets.get(tab.info.openerId);
    // A null owner marks a Chrome target outliving its terminal window.
    if (targets.get(id) === null || parent === null) {
      closeOrphan(id);
      continue;
    }
    if (tab.info.openerId && !parent) {
      // A popup whose opener has just closed must not appear in another terminal.
      if (!sessions.has(tab.info.openerId)) closeOrphan(id);
      continue;
    }
    let click;
    if (!parent) {
      const matches = entry => entry.url && (!tab.info.url || tab.info.url === entry.url);
      if (parkedLinks.size) click = [...parkedLinks.values()].find(matches);
      if (!click && link) {
        if (!link.ended) continue;
        if (link.url === undefined) { waiting = true; continue; }
        if (matches(link)) click = link;
      }
    }
    const owner = parent?.peer || click?.peer || windowHistory[0];
    if (!owner) continue;
    if (!windows.has(owner)) {
      closeOrphan(id);
      continue;
    }
    own(id, owner);
    send(owner, 'opened', { info: tab.info, background: !!click?.background });
    if (click) click.url = null;
  }
  // A concurrent create can defer this pass past the end of a mouse release.
  for (const [id, parked] of parkedLinks) if (parked.settled) parkedLinks.delete(id);
  if (!link?.ended) return;
  // Chrome can attach a tab before reporting the navigation. Wait only for
  // an unclaimed target: a middle click on empty space has no navigation.
  if (waiting) link.timer ??= setTimeout(cancelLink, 500, link.peer).unref();
  else releaseLink();
}

function closeOrphan(id) {
  const tab = sessions.get(id);
  targets.get(id)?.device?.close();
  targets.set(id, null);
  if (tab) tab.closing = true;
  const close = async () => {
    const res = await control.send('Target.closeTarget', { targetId: id });
    if (res?.success === false) throw new Error('Target.closeTarget failed');
  };
  return close().catch(async () => {
    // Retry once if Chrome still owns the target. A later discovery can retry
    // a surviving orphan without ever assigning it to another window.
    const snapshot = await control.send('Target.getTargets').catch(() => null);
    if (snapshot) {
      if (!snapshot.targetInfos.some(info => info.targetId === id)) { targets.delete(id); return; }
      try { await close(); return; } catch {}
    }
    if (tab) tab.closing = false;
  });
}

async function runInstaller(mode) {
  const installer = fileURLToPath(new URL('../bin/casty', import.meta.url));
  const env = { ...process.env, CASTY_ENSURE_CHROME: mode };
  if (mode !== 'prune' && findChrome()) {
    spawn('bash', [installer], { stdio: 'ignore', detached: true, env }).on('error', () => {}).unref();
    return;
  }
  const proc = spawn('bash', [installer], { stdio: ['ignore', 'ignore', 'pipe'], detached: true, env });
  // Stop the foreground installer together with its curl, unzip or npx children.
  let killTimer = null;
  const cancel = () => {
    if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
      try { process.kill(-proc.pid, 'SIGTERM'); } catch {}
      killTimer ??= setTimeout(() => {
        if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
          try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
        }
      }, 5000).unref();
    }
  };
  cancelInstaller = cancel;
  const signal = mode === 'prune' ? pruneAbort.signal : startup.signal;
  const timer = setTimeout(cancel, (mode === 'prune' ? 60 : 15 * 60) * 1000).unref();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  proc.stderr.on('data', chunk => broadcast('diagnostic', chunk.toString().trimEnd()));
  try {
    const [code] = await once(proc, 'exit');
    if (code !== 0) throw new Error(mode === 'prune' ? 'Headless shell cleanup failed' : 'Headless shell installation failed');
  } finally {
    clearTimeout(timer);
    clearTimeout(killTimer);
    if (cancelInstaller === cancel) cancelInstaller = null;
    signal.removeEventListener('abort', cancel);
  }
}

async function start({ zoom, headlessShellPath }) {
  releaseHost = await claimDirectory(dirname(sessionFile), process.pid,
    () => Object.assign(new Error('Another casty window session is starting'), { code: 'CASTY_HOST_BUSY' }));
  startup.signal.throwIfAborted();
  const temp = sessionFile + '.' + process.pid;
  try {
    writeFileSync(temp, JSON.stringify(endpoint), { mode: 0o600 });
    renameSync(temp, sessionFile);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
  stopWatchingConfig = watchConfig(configPath, () => refreshSettings(),
    err => broadcast('diagnostic', 'Cannot watch config.json: ' + err.message));
  refreshSettings();
  if (!headlessShellPath && !process.env.CASTY_ENSURE_CHROME) await runInstaller('1');
  nativeScale = zoom;
  const selectedShell = findChrome(headlessShellPath) ?? '';
  if (selectedShell) shell = realpathSync(selectedShell);
  browser = await startBrowser(zoom, selectedShell, startup.signal);
  browser.proc.once('exit', () => { if (!closing) void stop(); });
  const cfg = loadConfig();
  const mediaAbort = new AbortController();
  const abortMedia = () => mediaAbort.abort();
  startup.signal.addEventListener('abort', abortMedia, { once: true });
  if (startup.signal.aborted) mediaAbort.abort();
  const mediaPromise = cfg.media ? startMedia(cfg, kinds => {
    activity = kinds;
    broadcast('activity', kinds);
  }, message => broadcast('diagnostic', message), mediaAbort.signal) : null;
  mediaPromise?.catch(() => {});
  try {
    await control.connect(browser.wsUrl);
    control.on('close', () => { if (!closing) void stop(); });
    control.on('Target.attachedToTarget', ({ targetInfo: info, sessionId, waitingForDebugger }) => {
      if (!waitingForDebugger || info.subtype) {
        void control.send('Target.detachFromTarget', { sessionId }).catch(() => {});
        return;
      }
      sessions.get(info.targetId)?.session.close();
      const session = control.session(sessionId);
      let loader, failure;
      session.onProtocolEvent = (method, params) => {
        // certificateError has no frame or request ID and can also come from
        // subresources. Only annotate a matching top-level error document.
        if (method === 'Page.frameStartedNavigating' && params.frameId === info.targetId) {
          loader = params.loaderId;
          failure = null;
        } else if (method === 'Security.certificateError' && loader) {
          failure = params;
        } else if (method === 'Page.frameNavigated' && !params.frame.parentId) {
          const { frame } = params;
          if (failure && frame.loaderId === loader && frame.unreachableUrl &&
              frame.unreachableUrl.split('#', 1)[0] === failure.requestURL.split('#', 1)[0])
            params = { ...params, certificateError: failure.errorType };
          loader = failure = null;
        } else if (method === 'Page.frameStoppedLoading' && params.frameId === info.targetId) {
          loader = failure = null;
        }
        const click = link?.id === info.targetId ? link : parkedLinks.get(info.targetId);
        if (method === 'Page.javascriptDialogOpening' && click) {
          click.dialogOpen = true;
          click.settled = false;
          click.dialogGeneration++;
          if (click === link) {
            parkedLinks.set(info.targetId, click);
            cancelLink(click.peer);
          }
        }
        if (method === 'Page.javascriptDialogClosed' && click?.dialogOpen) {
          click.dialogOpen = false;
          // A long dialog can outlive the mouse command's timeout. The default
          // link action still runs in the renderer after the dialog returns.
          if (click.ended) void settleParkedLink(click, session);
        }
        if (method === 'Page.frameRequestedNavigation' && click &&
            params.reason === 'anchorClick' && params.disposition === 'newTab') {
          click.url = params.url;
          if (click === link && click.ended) route();
        }
        if (terminalPageEvents.has(method)) send(targets.get(info.targetId)?.peer, 'pageEvent', { id: info.targetId, method, params });
      };
      sessions.set(info.targetId, { info, session, sessionId });
      route();
    });
    control.on('Target.targetInfoChanged', ({ targetInfo }) => {
      const tab = sessions.get(targetInfo.targetId);
      if (tab) tab.info = targetInfo;
      send(targets.get(targetInfo.targetId)?.peer, 'changed', targetInfo);
    });
    control.on('Target.detachedFromTarget', ({ sessionId, targetId }) => {
      const id = targetId || [...sessions].find(([, tab]) => tab.sessionId === sessionId)?.[0];
      if (sessions.get(id)?.sessionId === sessionId) sessions.delete(id);
    });
    control.on('Target.targetDestroyed', ({ targetId }) => {
      const tab = targets.get(targetId);
      tab?.device?.close();
      targets.delete(targetId);
      sessions.get(targetId)?.session.close();
      sessions.delete(targetId);
      parkedLinks.delete(targetId);
      if (link?.id === targetId) cancelLink(link.peer);
      send(tab?.peer, 'destroyed', targetId);
    });
    if (mediaPromise) media = await mediaPromise;
    const [version, dl] = await Promise.all([
      control.send('Browser.getVersion'),
      trackDownloads(control, {
        saved: result => broadcast('downloadSaved', result),
        reportError: err => { if (!closing) broadcast('diagnostic', 'Cannot restore downloads: ' + err.message); },
      }),
      control.send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] }),
      control.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
        flatten: true, filter: [{ type: 'page' }, { exclude: true }] }),
    ]);
    browser.version = version.product;
    downloads = dl;
  } catch (err) {
    mediaAbort.abort();
    if (mediaPromise) mediaCleanup = mediaPromise.then(m => m.cleanup().catch(() => {}), () => {});
    throw err;
  } finally {
    startup.signal.removeEventListener('abort', abortMedia);
  }
}

async function createTab(peer) {
  creating++;
  try {
    const { targetId } = await control.send('Target.createTarget', { url: 'about:blank' });
    if (!windows.has(peer)) {
      await closeOrphan(targetId);
      throw new Error('Window closed');
    }
    own(targetId, peer);
    markActive(peer);
    return targetId;
  } finally { creating--; route(); }
}

function releaseLink() {
  clearTimeout(link.timer);
  link.release();
  link = null;
}

function cancelLink(peer) {
  if (link?.peer !== peer) return;
  releaseLink();
  route();
}

async function settleParkedLink(click, session) {
  const generation = click.dialogGeneration;
  try {
    await session?.send('Page.getLayoutMetrics');
    await control.send('Target.getTargets', { filter: [] });
  } catch {}
  if (click.dialogOpen || generation !== click.dialogGeneration || parkedLinks.get(click.id) !== click) return;
  click.settled = true;
  route();
}

// A CDP window can contain multiple targets. Never minimize a shared
// window, even when the other page belongs to another terminal.
async function minimizeTab(id, tab) {
  if (tab.minimized || tab.peer.activeId === id) return;
  const [{ windowId, bounds }, { targetInfos }] = await Promise.all([
    control.send('Browser.getWindowForTarget', { targetId: id }),
    control.send('Target.getTargets', { filter: [{ type: 'page' }] }),
  ]);
  if (bounds.windowState !== 'normal') return;
  const others = await Promise.all(targetInfos.filter(t => t.targetId !== id).map(
    t => control.send('Browser.getWindowForTarget', { targetId: t.targetId })));
  if (others.some(w => w.windowId === windowId) || targets.get(id) !== tab || tab.peer.activeId === id) return;
  await control.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
  tab.minimized = true;
}

async function activateTab(id, tab) {
  if (tab.minimized) {
    const { windowId } = await control.send('Browser.getWindowForTarget', { targetId: id });
    await control.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    tab.minimized = false;
  }
  await control.send('Target.activateTarget', { targetId: id });
  tab.peer.activeId = id;
  // The terminal can disconnect while Chrome is busy. A departed window at the
  // head of the history would claim, and so close, tabs that have no opener.
  if (windows.has(tab.peer)) markActive(tab.peer);
}

async function command(peer, method, p) {
  if (method === 'join') {
    if (p.protocol !== windowProtocol) throw new Error('Close the existing casty windows before switching versions.');
    if (closing) throw Object.assign(new Error('Chrome is closing'), { code: 'CASTY_CLOSING' });
    windows.add(peer);
    starting ??= start(p);
    // A first installation can take longer than the connection's idle timeout.
    const heartbeat = setInterval(() => send(peer, 'starting'), 5000);
    try {
      try { await starting; }
      finally { clearInterval(heartbeat); }
      if (closing) throw Object.assign(new Error('Chrome is closing'), { code: 'CASTY_CLOSING' });
      if (!windows.has(peer)) throw new Error('Window closed');
      if (p.headlessShellPath && realpathSync(p.headlessShellPath) !== shell)
        throw new Error('This profile is running a different headless shell. Close its windows before switching.');
    } catch (err) {
      // Keep the last peer until its socket closes so the error reply flushes before stop().
      if (windows.size > 1) windows.delete(peer);
      throw err;
    }
    peer.joined = true;
    return { port: browser.port, version: browser.version, nativeScale, mediaPort: media?.port || 0, activity, settings: refreshSettings() };
  }
  if (method === 'leave') {
    await leave(peer);
    setImmediate(() => peer.socket.end()); // Flush the leave reply first.
    return;
  }
  if (!peer.joined || !windows.has(peer) || closing) throw new Error('Window closed');
  if (method === 'create') return createTab(peer);
  if (method === 'readSettings') return refreshSettings();
  if (method === 'save') {
    if (p.kind !== 'settings') return savePage(p.kind, p.edit);
    try { return refreshSettings(savePage('settings', p.edit)); }
    catch (err) { refreshSettings(); throw err; }
  }
  const tab = targets.get(p.id);
  if (!tab || tab.peer !== peer) throw new Error('Tab closed');
  switch (method) {
    case 'pageCommand': {
      const page = sessions.get(p.id);
      if (!page) throw new Error('Page is no longer attached');
      return page.session.sendRaw(p.method, p.params, p.timeoutMs);
    }
    case 'background':
      if (tab.activating) return;
      return tab.minimizing ??= minimizeTab(p.id, tab).finally(() => { tab.minimizing = null; });
    case 'activate':
      tab.activating = true;
      try {
        await tab.minimizing?.catch(() => {});
        await activateTab(p.id, tab);
      } finally { tab.activating = false; }
      return;
    case 'closeTab': return control.send('Target.closeTarget', { targetId: p.id });
    case 'document': return tab.device?.navigate(p.origin);
    case 'beginLink': {
      const previous = linkQueue;
      let release;
      linkQueue = new Promise(resolve => { release = resolve; });
      await previous;
      if (targets.get(p.id)?.peer !== peer || !windows.has(peer)) { release(); throw new Error('Tab closed'); }
      link = { peer, release, id: p.id, background: p.background, dialogGeneration: 0 };
      return;
    }
    case 'endLink':
      // Drain the target notifications from the completed native mouse release.
      try { await control.send('Target.getTargets', { filter: [] }); }
      finally {
        if (link?.id === p.id) {
          link.ended = true;
          route();
        } else {
          const parked = parkedLinks.get(p.id);
          if (parked) {
            parked.ended = true;
            if (!parked.dialogOpen) void settleParkedLink(parked, sessions.get(p.id)?.session);
          }
        }
      }
      return;
    default: throw new Error('Unknown window command');
  }
}

async function leave(peer) {
  if (!windows.delete(peer)) return;
  windowHistory = windowHistory.filter(win => win !== peer);
  if (!windows.size) return stop(peer);
  for (const [id, click] of parkedLinks) if (click.peer === peer) parkedLinks.delete(id);
  cancelLink(peer);
  const closingTabs = [];
  for (const [id, tab] of targets) if (tab?.peer === peer) closingTabs.push(closeOrphan(id));
  await Promise.all(closingTabs);
}

function stop(lastPeer) {
  if (closing) return closing;
  closing = Promise.resolve().then(async () => {
    startup.abort();
    server.close();
    stopWatchingConfig?.();
    try { if (JSON.parse(readFileSync(sessionFile, 'utf8')) === endpoint) rmSync(sessionFile); } catch {}
    // Let the launcher's child exit handler reap Chrome and release its claim.
    if (!browser) await starting?.catch(() => {});
    const proc = browser?.proc;
    if (!proc) {
      for (const peer of connections) peer.socket.destroy();
      return;
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      const end = new Promise(resolve => proc.once('exit', resolve)); // Chrome may exit while renames settle
      // Bounded: a stalled Downloads mount must not keep the host alive
      await Promise.race([downloads?.settle(), new Promise(resolve => setTimeout(resolve, 2000).unref())]);
      const timer = setTimeout(() => proc.kill('SIGKILL'), 5000);
      try { void control.send('Browser.close').catch(() => proc.kill()); await end; }
      finally { clearTimeout(timer); }
    }
    downloads?.dispose();
    control.close();
    await starting?.catch(() => {});
    await media?.cleanup();
    await mediaCleanup;
    releaseHost?.();
    releaseHost = null;
    if (existsSync(join(dirname(configPath), 'browsers', '.prune-pending')))
      await runInstaller('prune').catch(err => broadcast('diagnostic', err.message));
    // Allow the last leave response to flush before the peer closes its socket.
    for (const peer of connections) if (peer !== lastPeer) peer.socket.destroy();
  });
  return closing;
}

const server = createServer(socket => {
  const peer = new WindowConnection(socket, (method, params) => command(peer, method, params));
  connections.add(peer);
  peer.on('close', () => {
    connections.delete(peer);
    // A launcher that dies before its join leaves no window to stop the host
    if (!starting && !connections.size) void stop();
    else void leave(peer);
  });
});
process.once('exit', () => {
  try { cancelInstaller?.(); } catch {}
  try { media?.kill?.(); } catch {}
  try { browser?.proc.kill(); } catch {}
  try { if (JSON.parse(readFileSync(sessionFile, 'utf8')) === endpoint) rmSync(sessionFile); } catch {}
  try { releaseHost?.(); } catch {}
  rmSync(dir, { recursive: true, force: true });
});
server.listen(endpoint, () => {
  if (!process.connected) return void stop();
  process.send(endpoint, err => { if (err) void stop(); });
});
process.on('disconnect', () => {
  // The launcher disconnects IPC after connecting its Unix socket.
  setTimeout(() => server.getConnections((err, count) => {
    if (!err && !count && !windows.size) void stop();
  }), 100).unref();
});
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {
  if (closing) pruneAbort.abort();
  else void stop();
});
