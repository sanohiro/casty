// Real camera/mic capture via ffmpeg → WebSocket relay
// Two ffmpeg processes (video MJPEG, audio PCM) piped to a local WS server

import { diagnostic } from './terminal-text.js';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';

const run = promisify(execFile);
const probeOptions = { timeout: 5000, killSignal: 'SIGKILL' };
const IS_MAC = process.platform === 'darwin';

async function detectVideoDevice(listDevices, signal) {
  if (IS_MAC) {
    const out = await listDevices();
    // Parse first video device from "AVFoundation video devices:" section (language-independent)
    const videoSection = out.split(/audio devices/i)[0];
    const m = videoSection.match(/\[(\d+)\]/);
    if (!m) return null;
    const idx = m[1];
    return probeVideo(idx, signal);
  }
  return existsSync('/dev/video0') ? '/dev/video0' : null;
}

async function probeVideo(idx, signal) {
  const probe = await ffmpegProbe(['-f', 'avfoundation', '-framerate', '1', '-video_size', '640x480', '-i', String(idx)], signal);
  const fps = Number(probe.match(/640x480@\[(\d+(?:\.\d+)?)/)?.[1]) || 30;
  return { idx, fps };
}

async function detectAudioDevice(listDevices, signal) {
  if (IS_MAC) {
    const out = await listDevices();
    // The first enumerated device can be an unavailable Continuity microphone.
    // Let AVFoundation select the system default when audio devices exist.
    const audioSection = out.split(/audio devices/i)[1];
    const m = audioSection && audioSection.match(/\[(\d+)\]/);
    return m ? ':default' : null;
  }
  // Linux: find first PulseAudio input source (not monitor)
  try {
    const { stdout: out } = await run('pactl', ['list', 'sources', 'short'], { ...probeOptions, signal });
    for (const line of out.trim().split('\n')) {
      const parts = line.split('\t');
      if (parts[1] && !parts[1].includes('.monitor')) return parts[1];
    }
  } catch {}
  return 'default';
}

async function ffmpegProbe(args, signal) {
  try {
    const { stderr, stdout } = await run('ffmpeg', args, { ...probeOptions, signal });
    return stderr + stdout;
  } catch (e) {
    if (signal?.aborted) throw e;
    return (e.stderr || '') + (e.stdout || '');
  }
}

// Parse MJPEG stream: extract individual JPEG frames from continuous byte stream.
// Optional header replaces the leading SOI bytes so callers can prepend a frame type in one copy.
const JPEG_START = Buffer.from([0xff, 0xd8]), JPEG_END = Buffer.from([0xff, 0xd9]);
const MAX_FRAME_BYTES = 4 * 1024 * 1024; // ffmpeg emits 640x480 frames.
export function createMjpegParser(onFrame, header = JPEG_START) {
  let parts = [], size = 0, trailingFF = false;
  return chunk => {
    if (!chunk.length) return;
    let offset = 0;
    while (offset < chunk.length) {
      const marker = size ? JPEG_END : JPEG_START;
      const split = offset === 0 && trailingFF && chunk[0] === marker[1];
      const found = split ? -1 : chunk.indexOf(marker, offset);
      const complete = split || found >= 0;
      const end = split ? 1 : complete ? found + 2 : chunk.length;
      if (size) {
        size += end - offset;
        if (size <= MAX_FRAME_BYTES) {
          parts.push(chunk.subarray(offset, end));
          if (complete) onFrame(Buffer.concat(parts, size));
        }
        if (complete || size > MAX_FRAME_BYTES) { parts = []; size = 0; }
      } else if (complete) {
        parts = [header];
        size = header.length;
      }
      offset = end;
    }
    trailingFF = chunk.at(-1) === 0xff;
  };
}

// Start media capture and WebSocket relay
export async function startMedia(config = {}, onActivity = () => {}, report = diagnostic, signal) {
  try { await run('ffmpeg', ['-version'], { ...probeOptions, signal }); }
  catch (err) {
    if (signal?.aborted) throw err;
    report('casty: ffmpeg is required for media capture.');
    return { port: 0, cleanup: async () => {}, kill: () => {} };
  }
  if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });

  const documents = new Map();
  const grants = new Map();
  const sources = new Map(['audio', 'video'].map(kind => [kind, {
    clients: new Set(), proc: null, timer: null, restarts: 0, stopping: Promise.resolve(),
  }]));
  let closing = false;
  async function discover(kind, doc) {
    const source = sources.get(kind);
    const signal = doc.controller.signal;
    while (!signal.aborted && !closing && source.device === undefined) {
      if (!source.probe) {
        // Simultaneous callers share the probe. If its initiating document leaves,
        // another authorized document can retry with its own live signal.
        const list = () => doc.listing ??= ffmpegProbe(['-f', 'avfoundation', '-list_devices', 'true', '-i', ''], signal)
          .finally(() => { doc.listing = null; });
        const detect = async () => {
          const configured = kind === 'video' ? config.videoDevice : config.audioDevice;
          let device = configured || configured === 0 ? configured
            : await (kind === 'video' ? detectVideoDevice(list, signal) : detectAudioDevice(list, signal));
          if (IS_MAC && (typeof device === 'string' || typeof device === 'number')) {
            if (kind === 'video') device = await probeVideo(device, signal);
            else if (!String(device).includes(':')) device = ':' + device;
          }
          const input = typeof device === 'object' ? device?.idx : device;
          if (!signal.aborted && (input || input === 0)) source.device = device;
        };
        source.probe = { signal, done: detect().finally(() => { source.probe = null; }) };
      }
      const probe = source.probe;
      try { await probe.done; }
      catch (err) { if (!probe.signal.aborted) throw err; }
      if (!probe.signal.aborted) break;
    }
    return !signal.aborted && !closing && source.device !== undefined;
  }

  function activity() {
    onActivity([...sources].filter(([, source]) => source.clients.size).map(([kind]) => kind));
  }

  function createTab(requestPermission) {
    let current;
    let closed = false;
    function revoke() {
      if (!current) return;
      documents.delete(current.token);
      current.controller.abort();
      for (const ws of current.sockets) ws.terminate();
      current = null;
    }
    return {
      navigate(origin) {
        revoke();
        if (closing || closed || !origin || origin === 'null') return;
        let url;
        try { url = new URL(origin); } catch { return; }
        const loopback = url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
          || url.hostname === '[::1]' || /^127(?:\.\d+){3}$/.test(url.hostname);
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return;
        const token = randomBytes(16).toString('hex');
        current = { token, origin, requestPermission, controller: new AbortController(), sockets: new Set(), requests: new Map(), queue: Promise.resolve(), pendingUpgrades: 0 };
        documents.set(token, current);
        return token;
      },
      close() { closed = true; revoke(); },
    };
  }

  // Pending upgrades are not yet in wss.clients, so revocation must also
  // settle the permission wait before the terminal responds.
  async function askPermission(doc, kinds) {
    const { signal } = doc.controller;
    let cancel;
    const revoked = new Promise(resolve => { cancel = () => resolve(false); });
    signal.addEventListener('abort', cancel);
    try { return await Promise.race([revoked, doc.requestPermission(doc.origin, kinds)]); }
    finally { signal.removeEventListener('abort', cancel); }
  }

  const MAX_DOC_SOCKETS = 16;
  const MAX_TOTAL_SOCKETS = 64;
  let pendingUpgrades = 0;

  async function authorize({ origin, req }) {
    const match = req.url.match(/^\/([0-9a-f]{32})\/(audio|video|audio-video)$/);
    const doc = match && documents.get(match[1]);
    if (!doc || origin !== doc.origin) return false;
    if (wss.clients.size + pendingUpgrades >= MAX_TOTAL_SOCKETS) return false;
    if (doc.sockets.size + doc.pendingUpgrades >= MAX_DOC_SOCKETS) return false;
    pendingUpgrades++;
    doc.pendingUpgrades++;
    try {
      const kinds = match[2].split('-');
      // Meeting apps can request audio and video concurrently. Share duplicate
      // decisions and ask for new devices one at a time in the terminal.
      const key = match[2];
      if (!doc.requests.has(key)) {
        const request = doc.queue.then(async () => {
          if (closing || !documents.has(doc.token)) return false;
          const missing = kinds.filter(kind => !grants.get(origin)?.has(kind));
          if (missing.length) {
            if (!await askPermission(doc, missing) || closing || !documents.has(doc.token)) return false;
            const granted = grants.get(origin) || new Set();
            for (const kind of missing) granted.add(kind);
            grants.set(origin, granted);
          }
          return (await Promise.all(kinds.map(kind => discover(kind, doc)))).every(Boolean);
        }).finally(() => doc.requests.delete(key));
        doc.requests.set(key, request);
        doc.queue = request.catch(() => false);
      }
      if (!await doc.requests.get(key) || closing || req.socket.destroyed || !documents.has(doc.token)) return false;
      if (wss.clients.size >= MAX_TOTAL_SOCKETS || doc.sockets.size >= MAX_DOC_SOCKETS) return false;
      req.capture = { doc, kinds };
      return true;
    } finally {
      pendingUpgrades--;
      doc.pendingUpgrades--;
    }
  }

  const wss = new WebSocketServer({
    host: '127.0.0.1', port: 0, maxPayload: 1024,
    verifyClient(info, done) {
      authorize(info).then(ok => done(ok, 403), () => done(false, 403));
    },
  });
  await new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => { wss.off('error', reject); resolve(); });
  });
  wss.on('error', err => report('casty: media relay: ' + err.message));

  const VIDEO_HEADER = Buffer.from([1, 0xff, 0xd8]);
  function broadcastPacket(kind, packet) {
    for (const ws of sources.get(kind).clients) {
      if (ws.readyState === 1 && ws.bufferedAmount < 1024 * 1024) ws.send(packet);
    }
  }

  async function start(kind) {
    const source = sources.get(kind);
    await source.stopping;
    if (closing || !source.clients.size || source.proc || source.timer) return;
    const input = String(source.device.idx ?? source.device);
    // Frame threading can hold a finished JPEG until the next camera frame.
    const args = kind === 'video'
      ? [...(IS_MAC ? ['-f', 'avfoundation', '-framerate', String(source.device.fps || 15)] : ['-f', 'v4l2', '-framerate', '15']),
        '-video_size', '640x480', '-i', input, '-f', 'mjpeg', '-threads:v', '1', '-q:v', '5', '-r', '15', 'pipe:1']
      : ['-f', IS_MAC ? 'avfoundation' : 'pulse', '-i', input, '-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1'];
    const env = { ...process.env };
    if (!IS_MAC && !env.XDG_RUNTIME_DIR) env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;
    const proc = source.proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    let diagnostic = '';
    proc.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-2048); });
    if (kind === 'video') proc.stdout.on('data', createMjpegParser(packet => broadcastPacket(kind, packet), VIDEO_HEADER));
    else {
      const PCM_BYTES = 3840; // 40 ms at 48 kHz, mono s16le
      let packet = Buffer.allocUnsafe(PCM_BYTES + 1);
      packet[0] = 2;
      let filled = 0;
      proc.stdout.on('data', chunk => {
        let offset = 0;
        while (offset < chunk.length) {
          const take = Math.min(PCM_BYTES - filled, chunk.length - offset);
          chunk.copy(packet, 1 + filled, offset, offset + take);
          filled += take;
          offset += take;
          if (filled === PCM_BYTES) {
            broadcastPacket(kind, packet);
            packet = Buffer.allocUnsafe(PCM_BYTES + 1);
            packet[0] = 2;
            filled = 0;
          }
        }
      });
    }
    proc.stdout.once('data', () => { source.restarts = 0; });
    function ended() {
      if (source.proc !== proc) return;
      source.proc = null;
      if (++source.restarts > 3) {
        source.restarts = 0;
        if (diagnostic.trim()) report('casty: ffmpeg: ' + diagnostic.trim().split(/\r?\n/).at(-1));
        for (const ws of source.clients) ws.terminate();
      } else {
        source.timer = setTimeout(() => { source.timer = null; void start(kind); }, 500 * source.restarts);
      }
    }
    proc.once('exit', ended);
    proc.once('error', ended);
  }

  function stop(source) {
    clearTimeout(source.timer);
    source.timer = null;
    source.restarts = 0;
    const proc = source.proc;
    source.proc = null;
    if (proc?.pid && proc.exitCode === null && proc.signalCode === null) {
      source.stopping = new Promise(resolve => {
        const finish = () => { clearTimeout(timer); resolve(); };
        const kill = signal => {
          try { if (!proc.kill(signal)) finish(); } catch { finish(); }
        };
        let timer = setTimeout(() => {
          timer = setTimeout(finish, 1000).unref();
          kill('SIGKILL');
        }, 1000).unref();
        proc.once('exit', finish);
        kill('SIGTERM');
      });
    }
  }

  wss.on('connection', (ws, req) => {
    const { doc, kinds } = req.capture;
    if (closing || !documents.has(doc.token) || wss.clients.size > MAX_TOTAL_SOCKETS || doc.sockets.size >= MAX_DOC_SOCKETS) {
      ws.terminate();
      return;
    }
    doc.sockets.add(ws);
    ws.on('error', () => ws.terminate());
    function release(kind) {
      const source = sources.get(kind);
      if (!source.clients.delete(ws)) return;
      if (!source.clients.size) stop(source);
    }
    // A combined stream can outlive its last track of one kind.
    ws.on('message', (data, binary) => {
      if (binary) return;
      const message = data.toString();
      if (message === 'stop-audio') release('audio');
      else if (message === 'stop-video') release('video');
      else return;
      activity();
    });
    ws.on('close', () => {
      doc.sockets.delete(ws);
      for (const kind of kinds) release(kind);
      activity();
    });
    for (const kind of kinds) {
      sources.get(kind).clients.add(ws);
      void start(kind);
    }
    activity();
  });

  function cleanup() {
    if (!closing) {
      closing = true;
      grants.clear();
      for (const doc of documents.values()) doc.controller.abort();
      documents.clear();
      for (const source of sources.values()) stop(source);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    }
    return Promise.all([...sources.values()].map(source => source.stopping));
  }
  function kill() {
    for (const source of sources.values()) {
      const proc = source.proc;
      if (proc?.pid && proc.exitCode === null && proc.signalCode === null) {
        try { proc.kill(); } catch {}
      }
    }
  }

  return { port: wss.address().port, createTab, cleanup, kill };
}
