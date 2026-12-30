// CDP WebSocket client
// Lightweight CDP client that never sends Runtime.enable

import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';
import { traceMouse } from './trace.js';

const CDP_TIMEOUT = 10000; // ms — reject pending commands after this
const VIEWPORT_COMMANDS = new Set([
  'Page.captureScreenshot', 'Input.dispatchMouseEvent', 'Input.dispatchTouchEvent',
  'Emulation.setDeviceMetricsOverride', 'Emulation.setVisibleSize',
]);
// A full-page screenshot can far exceed the 100 MiB default of ws, which
// would close the page connection. Keep below V8's string length limit.
const MAX_MESSAGE_BYTES = 511 * 1024 * 1024;
const FAST_DATA_SIZE = 8192;
const DATA_MARKER = Buffer.from('"data":"');

function remaining(deadline, method) {
  if (!deadline) return 0;
  const ms = deadline - performance.now();
  if (ms <= 0) throw new Error('CDP timeout: ' + method);
  return Math.ceil(ms);
}

// ws joins the socket chunks of each message in a new allocation. Messages
// are parsed synchronously, so large frames can share one buffer instead:
// fresh pages for every frame cost CPU time, and frames of varying sizes
// leave hundreds of megabytes in the allocator. Uses the internals of the
// pinned ws release and falls back to its own method for everything else.
const SHARE_MIN = 256 * 1024, SHARE_MAX = 32 * 1024 * 1024;
let shared, sharedTimer, lastLargeUse = 0;
function shareReceiveBuffer(receiver) {
  const consume = receiver?.consume;
  if (typeof consume !== 'function' || !Array.isArray(receiver._buffers)) return;
  receiver.consume = function(size) {
    const chunks = this._buffers;
    // A fragmented message outlives this call.
    if (size < SHARE_MIN || size > SHARE_MAX || chunks[0].length >= size || !this._fin || this._fragments.length)
      return consume.call(this, size);
    // A single full-page export should not size the buffer for a whole video.
    const now = Date.now();
    if (!(shared?.length >= size) || (size * 2 < shared.length && now - lastLargeUse >= 5000))
      shared = Buffer.allocUnsafeSlow(Math.min(SHARE_MAX, Math.ceil(size * 1.25)));
    if (size * 2 >= shared.length) lastLargeUse = now;
    if (sharedTimer) sharedTimer.refresh();
    else sharedTimer = setTimeout(() => { shared = sharedTimer = null; }, 5000).unref();
    let at = 0, used = 0;
    for (; at < size; used++) {
      const chunk = chunks[used], rest = size - at;
      if (chunk.length > rest) {
        shared.set(chunk.subarray(0, rest), at);
        chunks[used] = chunk.subarray(rest);
        break;
      }
      shared.set(chunk, at);
      at += chunk.length;
    }
    chunks.splice(0, used);
    this._bufferedBytes -= size;
    return shared.subarray(0, size);
  };
}

// Fast-path large base64 CDP frames (screencast / screenshot / base64 IO.read)
// without UTF-8-decoding and JSON-scanning multi-megabyte image payloads.
function parseCdpMessage(data, root) {
  if (Buffer.isBuffer(data) && data.length >= FAST_DATA_SIZE) {
    const marker = data.indexOf(DATA_MARKER);
    if (marker !== -1) {
      const start = marker + DATA_MARKER.length;
      const end = data.indexOf(0x22, start); // '"'
      if (end !== -1 && end - start >= FAST_DATA_SIZE && data.subarray(start, end).indexOf(0x5c) === -1) {
        const msg = JSON.parse(data.toString('utf8', 0, start) + data.toString('utf8', end));
        if (msg && typeof msg === 'object') {
          if (msg.method === 'Page.screencastFrame' && msg.params?.data === '') {
            msg.params.data = data.toString('latin1', start, end);
            return msg;
          }
          if (msg.id !== undefined && msg.result?.data === '') {
            const client = msg.sessionId ? root._sessions.get(msg.sessionId) : root;
            const method = client?._pending.get(msg.id)?.method;
            if (method === 'Page.captureScreenshot' || msg.result.base64Encoded === true) {
              msg.result.data = data.toString('latin1', start, end);
              return msg;
            }
          }
        }
      }
    }
  }
  return JSON.parse(data);
}

export class CDPClient extends EventEmitter {
  constructor() {
    super();
    this._ws = null;
    this._id = 0;
    this._pending = new Map();
    this._sessions = new Map();
    this._viewportQueue = Promise.resolve();
    this._viewportReset = Promise.resolve();
    this._deviceMetrics = null;
    this._captureEpoch = 0;
  }

  // Connect via WebSocket
  async connect(wsUrl) {
    this._ws = new WebSocket(wsUrl, {
      perMessageDeflate: false, handshakeTimeout: CDP_TIMEOUT, maxPayload: MAX_MESSAGE_BYTES,
    });
    this._ws.once('open', () => shareReceiveBuffer(this._ws?._receiver));
    this._ws.on('message', (data) => {
      let msg;
      try { msg = parseCdpMessage(data, this); }
      catch { return; } // Ignore non-JSON frames
      const client = msg.sessionId ? this._sessions.get(msg.sessionId) : this;
      if (!client) return;
      if (msg.id !== undefined) {
        // Command response
        const p = client._pending.get(msg.id);
        if (p) {
          clearTimeout(p.timer);
          client._pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg.result || {});
        }
      } else if (msg.method) {
        // CDP event
        if (msg.method === 'Target.detachedFromTarget') this._sessions.get(msg.params.sessionId)?.close();
        client.receiveEvent(msg.method, msg.params || {});
      }
    });
    this._ws.on('close', () => {
      for (const client of this._sessions.values()) client.close();
      this._rejectPending(new Error('Connection closed'));
      this.emit('close');
    });
    // Re-emit only when observed: an unhandled 'error' event would throw
    // inside ws before the connect() rejection below can be caught.
    this._ws.on('error', (err) => { if (this.listenerCount('error')) this.emit('error', err); });
    // once() rejects on 'error' if it fires before 'open'
    await once(this._ws, 'open');
  }

  receiveEvent(method, params) {
    if ((method === 'Page.frameNavigated' || method === 'Page.documentOpened') && !params.frame.parentId) this._interruptCaptures();
    this.onProtocolEvent?.(method, params);
    this.emit(method, params);
  }

  // Send CDP command (with timeout to prevent forever-pending)
  send(method, params = {}, timeoutMs = CDP_TIMEOUT) {
    // Captures, pointer input, and viewport changes share committed geometry.
    if (!VIEWPORT_COMMANDS.has(method)) return this._send(method, params, timeoutMs);
    return this._sendViewport(method, params, timeoutMs);
  }

  sendWheelPair(first, second) {
    return this._sendViewport('Input.dispatchMouseEvent', first, CDP_TIMEOUT, second);
  }

  _sendViewport(method, params, timeoutMs, second) {
    const deadline = timeoutMs && performance.now() + timeoutMs;
    let timer, expired = false;
    const epoch = this._captureEpoch;
    const size = this.visibleSize;
    const result = this._viewportQueue.then(async () => {
      await this._viewportReset;
      clearTimeout(timer);
      if (expired) throw new Error('CDP timeout: ' + method);
      const budget = remaining(deadline, method);
      // A resize ahead of a fullscreen repair supersedes its old dimensions.
      if (method === 'Emulation.setVisibleSize' && size !== this.visibleSize) return {};
      if (method === 'Page.captureScreenshot' && epoch !== this._captureEpoch) {
        throw new Error('Navigation interrupted screenshot');
      }
      if (second) {
        // Keep both wheel commands on the same viewport, even if one fails.
        const replies = await Promise.allSettled([
          this._send(method, params, budget), this._send(method, second, budget),
        ]);
        for (const reply of replies) if (reply.status === 'rejected') throw reply.reason;
        return;
      }
      return method === 'Emulation.setDeviceMetricsOverride'
        ? this._applyDeviceMetrics(params, deadline)
        : this._send(method, params, budget);
    });
    // Do not keep the last screenshot alive through the queue.
    this._viewportQueue = result.then(() => {}, () => {});
    if (!timeoutMs) return result;
    // Expire the caller even if an earlier command is still blocking the queue.
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new Error('CDP timeout: ' + method));
      }, timeoutMs);
      result.then(resolve, reject);
    });
  }

  // Only reduce the view during sustained motion. Restore it before idle screenshots.
  setViewport({ width, height, zoom, nativeScale = zoom, renderScale = 1 }, timeoutMs) {
    // The screen is the view: fullscreen players (YouTube) size themselves
    // from it, and a screen smaller than the window looks like headless
    return this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: zoom, mobile: false,
      scale: zoom * renderScale / nativeScale, dontSetVisibleSize: true,
      screenWidth: width, screenHeight: height,
    }, timeoutMs);
  }

  async _applyDeviceMetrics(params, deadline) {
    const result = await this._send('Emulation.setDeviceMetricsOverride', params, remaining(deadline, 'Emulation.setDeviceMetricsOverride'));
    this._deviceMetrics = { ...params };
    this.visibleSize = undefined;
    let visibleSize;
    if (params.dontSetVisibleSize && params.scale) {
      // Match captureScreenshot's floored widget size. Apply both commands
      // before releasing queued input or captures.
      const width = Math.max(1, Math.floor(params.width * params.scale));
      const height = Math.max(1, Math.floor(params.height * params.scale));
      visibleSize = { width, height };
      await this._send('Emulation.setVisibleSize', visibleSize, remaining(deadline, 'Emulation.setVisibleSize'));
      traceMouse('viewport-scale', { scale: params.scale, width, height });
    }
    this.visibleSize = visibleSize;
    return result;
  }

  _interruptCaptures() {
    this._captureEpoch++;
    // Chrome can abandon a screenshot callback when navigation replaces its
    // renderer. Restore the viewport before releasing queued pointer input.
    const captures = [...this._pending].filter(([, pending]) => pending.method === 'Page.captureScreenshot');
    if (captures.length && this._deviceMetrics) {
      this._viewportReset = this._applyDeviceMetrics(this._deviceMetrics, performance.now() + CDP_TIMEOUT)
        .catch(() => {});
    }
    for (const [id, pending] of captures) {
      clearTimeout(pending.timer);
      this._pending.delete(id);
      pending.reject(new Error('Navigation interrupted screenshot'));
    }
  }

  session(sessionId) {
    const client = new CDPClient();
    client._ws = this._ws;
    client._parent = this;
    client._sessionId = sessionId;
    this._sessions.set(sessionId, client);
    return client;
  }

  _send(method, params, timeoutMs) {
    if (method === 'Input.dispatchTouchEvent' && this._deviceMetrics?.dontSetVisibleSize) {
      const scale = this._deviceMetrics.scale || 1;
      params = { ...params, touchPoints: params.touchPoints.map(p => ({ ...p, x: p.x * scale, y: p.y * scale })) };
    }
    if (method === 'Input.dispatchMouseEvent' && this._deviceMetrics?.dontSetVisibleSize) {
      // CDP injects widget DIPs; callers use viewport CSS coordinates.
      // Wheel distances stay in CSS pixels; only the hit point scales.
      const scale = this._deviceMetrics.scale || 1;
      params = { ...params, x: params.x * scale, y: params.y * scale };
      traceMouse('pointer-wire', { type: params.type, x: params.x, y: params.y, scale });
    }
    return this.sendRaw(method, params, timeoutMs);
  }

  sendRaw(method, params, timeoutMs = CDP_TIMEOUT) {
    const connection = this._parent || this;
    const id = ++connection._id;
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const timer = timeoutMs && setTimeout(() => {
      this._pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }, timeoutMs);
    this._pending.set(id, { resolve, reject, timer, method });
    const fail = (err) => {
      clearTimeout(timer);
      this._pending.delete(id);
      reject(err);
    };
    // ws silently drops sends on a closing/closed socket: fail fast instead
    if (!this._ws || this._ws.readyState > WebSocket.OPEN) {
      fail(new Error(`CDP connection closed: ${method}`));
      return promise;
    }
    try {
      // Throws while CONNECTING; later failures arrive via the callback
      this._ws.send(JSON.stringify({ id, method, params, sessionId: this._sessionId }), (err) => { if (err) fail(err); });
    } catch (err) { fail(err); }
    return promise;
  }

  // Disconnect
  close() {
    if (this._parent) {
      this._parent._sessions.delete(this._sessionId);
      this._ws = null;
    } else if (this._ws) {
      this._ws.close();
      this._ws = null;
      for (const client of this._sessions.values()) client.close();
    }
    this._rejectPending(new Error('Connection closed'));
  }

  _rejectPending(err) {
    for (const p of this._pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this._pending.clear();
  }
}
