// One detached host owns the profile, Chrome and tab discovery for all terminals.
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CDPClient } from './cdp.js';
import { startBrowser } from './browser.js';
import { claimDirectory, findChrome } from './chrome.js';
import { configPath, DEFAULTS, loadConfig } from './config.js';
import { startMedia } from './media.js';
import { readPage, savePage } from './page-data.js';
import { settingError } from './pages/validation.js';
import { sessionFile, windowProtocol, WindowConnection } from './window-session.js';

const windows = new Set(), targets = new Map(), sessions = new Map();
const control = new CDPClient();
const dir = mkdtempSync('/tmp/casty-host-');
const endpoint = join(dir, 'windows.sock');
let releaseHost, browser, starting, closing, media, activity = [], nativeScale, shell;
let windowHistory = [];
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
  for (const key of ['homeUrl', 'searchUrl']) {
    const value = next.settings?.[key];
    if (!settingError(key, value)) preferences[key] = value;
    else preferences[key] ??= DEFAULTS[key];
  }
  settingsState = { ...next, preferences, revision: (settingsState?.revision || 0) + 1 };
  broadcast('settings', settingsState);
  return settingsState;
}
const configChanged = () => refreshSettings();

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
  for (const [id, tab] of sessions) {
    if (targets.has(id)) continue;
    const parent = targets.get(tab.info.openerId);
    if (tab.info.openerId && !parent) {
      // A popup whose opener has just closed must not appear in another terminal.
      if (!sessions.has(tab.info.openerId)) void control.send('Target.closeTarget', { targetId: id }).catch(() => {});
      continue;
    }
    if (!parent && link && !link.finished) continue;
    const fromClick = !parent && link?.url && (!tab.info.url || tab.info.url === link.url);
    const owner = parent?.peer || (fromClick && link.peer) || windowHistory[0];
    if (!owner) continue;
    if (!windows.has(owner)) {
      void control.send('Target.closeTarget', { targetId: id }).catch(() => {});
      continue;
    }
    own(id, owner);
    send(owner, 'opened', { info: tab.info, background: !!(fromClick && link.background) });
    if (fromClick) link.url = null;
  }
}

async function ensureChrome() {
  const installer = fileURLToPath(new URL('../bin/casty', import.meta.url));
  const env = { ...process.env, CASTY_ENSURE_CHROME: '1' };
  if (findChrome()) {
    spawn('bash', [installer], { stdio: 'ignore', detached: true, env }).on('error', () => {}).unref();
    return;
  }
  const proc = spawn('bash', [installer], { stdio: ['ignore', 'ignore', 'pipe'], env });
  proc.stderr.on('data', chunk => broadcast('diagnostic', chunk.toString().trimEnd()));
  const [code] = await once(proc, 'exit');
  if (code !== 0) throw new Error('Headless shell installation failed');
}

async function start({ zoom, headlessShellPath }) {
  releaseHost = await claimDirectory(dirname(sessionFile), process.pid,
    () => Object.assign(new Error('Another casty window session is starting'), { code: 'CASTY_HOST_BUSY' }));
  const temp = sessionFile + '.' + process.pid;
  writeFileSync(temp, JSON.stringify(endpoint), { mode: 0o600 });
  renameSync(temp, sessionFile);
  // Stat the path once per profile, including after an atomic replacement or
  // a change to the target of a config symlink. Only changes reread the file.
  watchFile(configPath, { persistent: false, interval: 500 }, configChanged);
  refreshSettings();
  if (!headlessShellPath && !process.env.CASTY_ENSURE_CHROME) await ensureChrome();
  nativeScale = zoom;
  const selectedShell = findChrome(headlessShellPath)?.bin;
  if (selectedShell) shell = realpathSync(selectedShell);
  browser = await startBrowser(zoom, selectedShell);
  browser.proc.once('exit', () => { if (!closing) void stop(); });
  await control.connect(browser.wsUrl);
  control.on('close', () => { if (!closing) void stop(); });
  control.on('Target.attachedToTarget', ({ targetInfo: info, sessionId, waitingForDebugger }) => {
    if (!waitingForDebugger || info.subtype) {
      void control.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      return;
    }
    const session = control.session(sessionId);
    session.onProtocolEvent = (method, params) => {
      if (method === 'Page.frameRequestedNavigation' && link?.id === info.targetId &&
          params.reason === 'anchorClick' && params.disposition === 'newTab') link.url = params.url;
      if (method.startsWith('Page.')) send(targets.get(info.targetId)?.peer, 'pageEvent', { id: info.targetId, method, params });
    };
    sessions.set(info.targetId, { info, session });
    route();
  });
  control.on('Target.targetInfoChanged', ({ targetInfo }) =>
    send(targets.get(targetInfo.targetId)?.peer, 'changed', targetInfo));
  control.on('Target.targetDestroyed', ({ targetId }) => {
    const tab = targets.get(targetId);
    tab?.device?.close();
    targets.delete(targetId);
    sessions.delete(targetId);
    if (link?.id === targetId) finishLink(link.peer);
    send(tab?.peer, 'destroyed', targetId);
  });
  await control.send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] });
  await control.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
    flatten: true, filter: [{ type: 'page' }, { exclude: true }] });
  if (loadConfig().media) media = await startMedia(loadConfig(), kinds => {
    activity = kinds;
    broadcast('activity', kinds);
  }, message => broadcast('diagnostic', message));
}

async function createTab(peer) {
  creating++;
  try {
    const { targetId } = await control.send('Target.createTarget', { url: 'about:blank' });
    if (!windows.has(peer)) {
      await control.send('Target.closeTarget', { targetId });
      throw new Error('Window closed');
    }
    own(targetId, peer);
    markActive(peer);
    return targetId;
  } finally { creating--; route(); }
}

function finishLink(peer) {
  if (link?.peer !== peer) return;
  link.finished = true;
  route();
  link.release();
  link = null;
}

async function command(peer, method, p) {
  if (method === 'join') {
    if (p.protocol !== windowProtocol) throw new Error('Close the existing casty windows before switching versions.');
    if (closing) throw Object.assign(new Error('Chrome is closing'), { code: 'CASTY_CLOSING' });
    windows.add(peer);
    starting ??= start(p);
    await starting;
    if (p.headlessShellPath && realpathSync(p.headlessShellPath) !== shell)
      throw new Error('This profile is running a different headless shell. Close its windows before switching.');
    return { port: browser.port, nativeScale, mediaPort: media?.port || 0, activity, settings: refreshSettings() };
  }
  if (method === 'leave') return leave(peer);
  if (!windows.has(peer) || closing) throw new Error('Window closed');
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
    case 'activate':
      markActive(peer);
      return control.send('Target.activateTarget', { targetId: p.id });
    case 'closeTab': return control.send('Target.closeTarget', { targetId: p.id });
    case 'document': return tab.device?.navigate(p.origin);
    case 'beginLink': {
      const previous = linkQueue;
      let release;
      linkQueue = new Promise(resolve => { release = resolve; });
      await previous;
      if (targets.get(p.id)?.peer !== peer || !windows.has(peer)) { release(); throw new Error('Tab closed'); }
      link = { peer, release, id: p.id, background: p.background };
      return;
    }
    case 'endLink':
      // Drain the target notifications from the completed native mouse release.
      try { await control.send('Target.getTargets', { filter: [] }); }
      finally { finishLink(peer); }
      return;
    default: throw new Error('Unknown window command');
  }
}

async function leave(peer) {
  if (!windows.delete(peer)) return;
  windowHistory = windowHistory.filter(win => win !== peer);
  if (!windows.size) return stop();
  finishLink(peer);
  const closingTabs = [];
  for (const [id, tab] of targets) if (tab.peer === peer) {
    tab.device?.close();
    closingTabs.push(control.send('Target.closeTarget', { targetId: id }).catch(() => {}));
  }
  await Promise.all(closingTabs);
}

function stop() {
  if (closing) return closing;
  closing = Promise.resolve().then(async () => {
    server.close();
    unwatchFile(configPath, configChanged);
    try { if (JSON.parse(readFileSync(sessionFile, 'utf8')) === endpoint) rmSync(sessionFile); } catch {}
    const proc = browser?.proc;
    if (!proc) process.exit(0); // launchChrome's exit hook covers an interrupted startup.
    if (proc.exitCode === null && proc.signalCode === null) {
      const end = once(proc, 'exit');
      const timer = setTimeout(() => proc.kill('SIGKILL'), 5000);
      try { void control.send('Browser.close').catch(() => proc.kill()); await end; }
      finally { clearTimeout(timer); }
    }
    control.close();
    await media?.cleanup();
    // Allow the last leave response to flush before the peer closes its socket.
    for (const peer of windows) peer.socket.end();
  });
  return closing;
}

const server = createServer(socket => {
  const peer = new WindowConnection(socket, (method, params) => command(peer, method, params));
  peer.on('close', () => { void leave(peer); });
});
process.once('exit', () => {
  try { browser?.proc.kill(); } catch {}
  try { releaseHost?.(); } catch {}
  rmSync(dir, { recursive: true, force: true });
});
server.listen(endpoint, () => process.send(endpoint));
process.on('disconnect', () => {
  // The launcher disconnects IPC after connecting its Unix socket.
  setTimeout(() => server.getConnections((err, count) => {
    if (!err && !count && !windows.size) void stop();
  }), 100).unref();
});
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { void stop(); });
