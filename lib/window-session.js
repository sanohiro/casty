// Window commands travel over a private Unix socket. Frames and page input use
// the terminal's own CDP connection, so a slow terminal cannot stall its peers.
import { fork } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CDPClient } from './cdp.js';
import { diagnostic } from './terminal-text.js';

export const sessionFile = join(homedir(), '.casty', 'profile', '.casty-windows', 'endpoint');
// The host's settings snapshot and the window's form must have the same fields.
export const windowProtocol = 3;
// Older peers use readline, which also splits lines at U+2028 and U+2029.
function encode(message) {
  const line = JSON.stringify(message);
  if (!line.includes('\u2028') && !line.includes('\u2029')) return line + '\n';
  return line.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + '\n';
}
const disconnected = () => Object.assign(new Error('Window session closed'), { code: 'CASTY_DISCONNECTED' });

export class WindowConnection extends EventEmitter {
  constructor(socket, handle) {
    super();
    this.socket = socket;
    this.handle = handle;
    this.pending = new Map();
    this.nextId = 0;
    const receive = line => {
      let msg;
      try { msg = JSON.parse(line); } catch { socket.destroy(); return; }
      if (typeof msg !== 'object' || msg === null) { socket.destroy(); return; }
      if ('reply' in msg) {
        const call = this.pending.get(msg.reply);
        if (!call) return;
        this.pending.delete(msg.reply);
        if ('error' in msg) call.reject(Object.assign(new Error(msg.error || 'Error'), { code: msg.code, status: msg.status, field: msg.field }));
        else call.resolve(msg.value);
      } else if (msg.id) {
        Promise.resolve().then(() => this.handle(msg.method, msg.params)).then(
          value => this.write({ reply: msg.id, value }),
          err => this.write({ reply: msg.id, error: err?.message || String(err || 'Error'), code: err?.code, status: err?.status, field: err?.field }),
        );
      } else if (typeof msg.method === 'string' && msg.method !== 'error' && msg.method !== 'close') {
        // Reserved names would throw or fake a disconnect
        this.emit(msg.method, msg.params);
      }
    };
    // The wire delimiter is always LF. Search only the new chunk, even when
    // a large page script or data URL spans many socket reads.
    let tail = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      let start = 0;
      for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', start)) {
        receive(tail + chunk.slice(start, end));
        tail = '';
        start = end + 1;
      }
      tail += chunk.slice(start);
    });
    socket.on('end', () => { if (tail) receive(tail); });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      for (const call of this.pending.values()) call.reject(disconnected());
      this.pending.clear();
      this.emit('close');
    });
  }

  write(message) {
    if (!this.socket.destroyed && !this.socket.writableEnded) this.socket.write(encode(message));
  }

  request(method, params, timeoutMs = 0, progressEvent) {
    if (this.socket.destroyed || this.socket.writableEnded) return Promise.reject(disconnected());
    const id = ++this.nextId;
    let timer;
    const refresh = () => timer?.refresh();
    return new Promise((resolve, reject) => {
      if (timeoutMs) timer = setTimeout(() => {
        reject(new Error('Window request timed out: ' + method));
      }, timeoutMs);
      if (progressEvent) this.on(progressEvent, refresh);
      this.pending.set(id, { resolve, reject });
      this.write({ id, method, params });
    }).finally(() => {
      this.pending.delete(id);
      clearTimeout(timer);
      if (progressEvent) this.off(progressEvent, refresh);
    });
  }
}

async function dial(path, timeoutMs) {
  const socket = createConnection(path);
  const timer = setTimeout(() => socket.destroy(new Error('Window socket connection timed out')), timeoutMs);
  try { await once(socket, 'connect'); }
  finally { clearTimeout(timer); }
  return new WindowConnection(socket);
}

async function startHost(deadline) {
  const child = fork(new URL('./window-host.js', import.meta.url), [], {
    // Outlives this window: do not keep its directory (or a mount) in use.
    cwd: homedir(), detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [],
    env: { ...process.env, HOME: homedir() },
  });
  const controller = new AbortController();
  const stopped = () => controller.abort();
  const timer = setTimeout(stopped, Math.max(1, deadline - Date.now()));
  child.once('exit', stopped);
  try {
    const [endpoint] = await once(child, 'message', { signal: controller.signal });
    return await dial(endpoint, Math.max(1, deadline - Date.now()));
  } catch (err) {
    child.kill();
    if (controller.signal.aborted) throw new Error('Could not start casty window session', { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
    child.off('exit', stopped);
    if (child.connected) child.disconnect();
    child.unref();
  }
}

export async function connectWindow(options, onSettings) {
  let lastError, busySince;
  const deadline = Date.now() + 20000;
  do {
    let peer, endpoint;
    try { endpoint = JSON.parse(readFileSync(sessionFile, 'utf8')); } catch {}
    if (typeof endpoint === 'string') {
      try { peer = await dial(endpoint, Math.max(1, deadline - Date.now())); }
      catch (err) { if (!['ECONNREFUSED', 'ENOENT', 'ECONNRESET', 'EPIPE'].includes(err.code)) throw err; }
    }
    if (!peer && (!busySince || Date.now() - busySince > 500)) {
      peer = await startHost(deadline);
      busySince = 0;
    }
    if (peer) {
      peer.on('diagnostic', message => diagnostic(message));
      if (onSettings) peer.on('settings', onSettings);
      try {
        const browser = await peer.request('join', { ...options, protocol: windowProtocol }, 20000, 'starting');
        return { peer, browser };
      } catch (err) {
        peer.socket.destroy();
        if (!['CASTY_HOST_BUSY', 'CASTY_CLOSING', 'CASTY_DISCONNECTED'].includes(err.code)) throw err;
        lastError = err;
        busySince ||= Date.now();
      }
    }
    await delay(35);
  } while (Date.now() < deadline);
  throw lastError || new Error('Timed out waiting for the casty profile');
}

// Keep first-document setup and dialog handling on the session that paused
// the new target. Capture, input and page evaluation stay on the direct socket.
const hostCommands = new Set([
  'Page.enable', 'Security.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Page.handleJavaScriptDialog',
  'Page.setInterceptFileChooserDialog', 'DOM.setFileInputFiles',
  'Network.setUserAgentOverride', 'Runtime.runIfWaitingForDebugger',
  'Emulation.setDeviceMetricsOverride', 'Emulation.setVisibleSize',
]);

export class WindowPage extends CDPClient {
  constructor(peer, id) {
    super();
    this.peer = peer;
    this.targetId = id;
  }

  sendRaw(method, params, timeoutMs) {
    const linkRelease = method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased' &&
      (params.button === 'middle' || (params.button === 'left' && (params.modifiers & 6)));
    if (hostCommands.has(method) || linkRelease)
      return this.peer.request('pageCommand', { id: this.targetId, method, params, timeoutMs });
    return super.sendRaw(method, params, timeoutMs);
  }
}
