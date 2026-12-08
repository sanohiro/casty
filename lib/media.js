// Real camera/mic capture via ffmpeg → WebSocket relay
// Two ffmpeg processes (video MJPEG, audio PCM) piped to a local WS server

import { diagnostic } from './terminal-text.js';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';

const IS_MAC = process.platform === 'darwin';

// Detect available devices via ffmpeg
function listDevices() {
  const video = detectVideoDevice();
  const audio = detectAudioDevice();
  return { video, audio };
}

function detectVideoDevice() {
  if (IS_MAC) {
    const out = ffmpegProbe(['-f', 'avfoundation', '-list_devices', 'true', '-i', '']);
    // Parse first video device from "AVFoundation video devices:" section (language-independent)
    const videoSection = out.split(/audio devices/i)[0];
    const m = videoSection.match(/\[(\d+)\]/);
    if (!m) return null;
    const idx = m[1];
    // Probe supported framerate by attempting to open with invalid fps
    const probe = ffmpegProbe(['-f', 'avfoundation', '-framerate', '1', '-video_size', '640x480', '-i', idx]);
    const fpsMatch = probe.match(/640x480@\[(\d+)/);
    const fps = fpsMatch ? parseInt(fpsMatch[1]) : 30;
    return { idx, fps };
  }
  return existsSync('/dev/video0') ? '/dev/video0' : null;
}

function detectAudioDevice() {
  if (IS_MAC) {
    const out = ffmpegProbe(['-f', 'avfoundation', '-list_devices', 'true', '-i', '']);
    // The first enumerated device can be an unavailable Continuity microphone.
    // Let AVFoundation select the system default when audio devices exist.
    const audioSection = out.split(/audio devices/i)[1];
    const m = audioSection && audioSection.match(/\[(\d+)\]/);
    return m ? ':default' : null;
  }
  // Linux: find first PulseAudio input source (not monitor)
  try {
    const out = execFileSync('pactl', ['list', 'sources', 'short'], { encoding: 'utf8' });
    for (const line of out.trim().split('\n')) {
      const parts = line.split('\t');
      if (parts[1] && !parts[1].includes('.monitor')) return parts[1];
    }
  } catch {}
  return 'default';
}

function ffmpegProbe(args) {
  try {
    execFileSync('ffmpeg', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    return (e.stderr || '') + (e.stdout || '');
  }
  return '';
}

// Parse MJPEG stream: extract individual JPEG frames from continuous byte stream
function createMjpegParser(onFrame) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      // Find SOI marker (0xFF 0xD8)
      const soi = buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (soi < 0) { buf = Buffer.alloc(0); return; }
      if (soi > 0) buf = buf.subarray(soi);
      // Find EOI marker (0xFF 0xD9) after SOI
      const eoi = buf.indexOf(Buffer.from([0xff, 0xd9]), 2);
      if (eoi < 0) return; // Incomplete frame
      const frame = buf.subarray(0, eoi + 2);
      onFrame(frame);
      buf = buf.subarray(eoi + 2);
    }
  };
}

// Start media capture and WebSocket relay
export async function startMedia(config = {}) {
  // Check ffmpeg availability
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'pipe' });
  } catch {
    diagnostic('casty: ffmpeg is required for media capture.');
    if (IS_MAC) diagnostic('casty: Install with: brew install ffmpeg');
    else diagnostic('casty: Install with: sudo apt install ffmpeg');
    return { port: 0, cleanup: () => {} };
  }

  const devices = listDevices();
  const videoRaw = config.videoDevice || devices.video;
  const audioDevice = config.audioDevice || devices.audio;

  // Normalize video device: { idx, fps } on macOS, string on Linux
  const videoDevice = videoRaw && typeof videoRaw === 'object' ? videoRaw.idx : videoRaw;
  const videoFps = videoRaw && typeof videoRaw === 'object' ? videoRaw.fps : 15;

  if (!videoDevice && !audioDevice) {
    diagnostic('casty: no media devices found');
    return { port: 0, cleanup: () => {} };
  }

  // Start WebSocket server on random port, guarded by a per-session token so
  // arbitrary pages/origins on the machine can't hijack the media stream (CWE-346).
  const token = randomBytes(16).toString('hex');
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    verifyClient: (info) => info.req.url === `/${token}`,
  });
  const port = await new Promise(resolve => {
    wss.on('listening', () => resolve(wss.address().port));
  });

  const clients = new Set();
  const procs = [];
  const pendingStops = new Set();
  let capturing = false;
  let closing = false;

  function broadcast(prefix, data) {
    const msg = Buffer.concat([Buffer.from([prefix]), data]);
    for (const ws of clients) {
      if (ws.readyState === 1) ws.send(msg);
    }
  }

  // Start ffmpeg capture on demand (first WebSocket connection = getUserMedia called)
  // Bumped on every start/stop so a stale deferred start never spawns
  let captureGen = 0;
  async function startCapture() {
    if (capturing || closing) return;
    capturing = true;
    const gen = ++captureGen;
    // The previous ffmpeg may still hold the device; wait until it exits
    if (pendingStops.size) await Promise.all([...pendingStops]);
    if (gen !== captureGen || closing) return;
    diagnostic('casty: media requested, starting capture');
    restarts = {};
    if (videoDevice) spawnVideo(gen);
    if (audioDevice) spawnAudio(gen);
  }

  // ffmpeg can die mid-session (device unplugged/busy, driver error).
  // Restart with backoff; if it keeps failing, end the page's streams so it
  // sees ended tracks (and can call getUserMedia again) instead of a frozen feed.
  const MAX_RESTARTS = 3;
  let restarts = {};
  function supervise(proc, kind, gen, respawn) {
    let ended = false;
    // Producing output means the device works: forgive earlier failures
    proc.stdout.once('data', () => { restarts[kind] = 0; });
    const onEnd = () => {
      if (ended) return;
      ended = true;
      const i = procs.indexOf(proc);
      if (i >= 0) procs.splice(i, 1);
      if (gen !== captureGen || closing) return; // Intentional stop
      const n = restarts[kind] = (restarts[kind] || 0) + 1;
      if (n > MAX_RESTARTS) {
        diagnostic(`casty: ${kind} capture keeps failing, ending media session`);
        stopCapture();
        for (const ws of clients) ws.terminate();
        return;
      }
      diagnostic(`casty: ${kind} capture exited, restarting (${n}/${MAX_RESTARTS})`);
      setTimeout(() => {
        if (gen === captureGen && !closing) respawn(gen);
      }, 500 * n);
    };
    proc.once('exit', onEnd);
    proc.once('error', onEnd);
  }

  function spawnVideo(gen) {
    const vargs = IS_MAC
      ? ['-f', 'avfoundation', '-framerate', String(videoFps), '-video_size', '640x480', '-i', videoDevice]
      : ['-f', 'v4l2', '-framerate', '15', '-video_size', '640x480', '-i', videoDevice];
    vargs.push('-f', 'mjpeg', '-q:v', '5', '-r', '15', 'pipe:1');

    const vproc = spawn('ffmpeg', vargs, { stdio: ['pipe', 'pipe', 'pipe'] });
    const parse = createMjpegParser((frame) => broadcast(0x01, frame));
    vproc.stdout.on('data', parse);
    vproc.stderr.on('data', () => {}); // Suppress
    vproc.on('error', (e) => diagnostic('casty: video capture error:', e.message));
    procs.push(vproc);
    supervise(vproc, 'video', gen, spawnVideo);
    diagnostic(`casty: video capture started (${videoDevice})`);
  }

  function spawnAudio(gen) {
    const aargs = IS_MAC
      ? ['-f', 'avfoundation', '-i', audioDevice]
      : ['-f', 'pulse', '-i', audioDevice];
    aargs.push('-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1');

    const env = { ...process.env };
    if (!env.XDG_RUNTIME_DIR) env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;
    const aproc = spawn('ffmpeg', aargs, { stdio: ['pipe', 'pipe', 'pipe'], env });
    let pcmBuf = Buffer.alloc(0);
    const PCM_CHUNK = 9600;
    aproc.stdout.on('data', (chunk) => {
      pcmBuf = Buffer.concat([pcmBuf, chunk]);
      while (pcmBuf.length >= PCM_CHUNK) {
        broadcast(0x02, pcmBuf.subarray(0, PCM_CHUNK));
        pcmBuf = pcmBuf.subarray(PCM_CHUNK);
      }
    });
    aproc.stderr.on('data', () => {}); // Suppress
    aproc.on('error', (e) => diagnostic('casty: audio capture error:', e.message));
    procs.push(aproc);
    supervise(aproc, 'audio', gen, spawnAudio);
    diagnostic(`casty: audio capture started (${audioDevice})`);
  }

  function stopCapture() {
    if (!capturing) return;
    captureGen++;
    for (const p of procs) {
      if (!p.pid || p.exitCode !== null || p.signalCode !== null) continue;
      const stopped = new Promise(resolve => {
        // AVFoundation can remain blocked waiting for an unavailable device.
        const timer = setTimeout(() => p.kill('SIGKILL'), 1000);
        p.once('exit', () => { clearTimeout(timer); resolve(); });
        p.kill();
      });
      pendingStops.add(stopped);
      stopped.then(() => pendingStops.delete(stopped));
    }
    procs.length = 0;
    capturing = false;
    diagnostic('casty: media stopped (no active sessions)');
  }

  // Start capture when first client connects, stop when all disconnect
  wss.on('connection', (ws) => {
    if (closing) { ws.terminate(); return; }
    clients.add(ws);
    startCapture();
    ws.on('close', () => {
      clients.delete(ws);
      if (clients.size === 0) stopCapture();
    });
  });

  diagnostic('casty: media ready (capture starts on demand)');

  function cleanup() {
    if (!closing) {
      closing = true;
      stopCapture();
      for (const ws of clients) ws.terminate();
      wss.close();
    }
    // Also wait for captures already stopping when the last client disconnected.
    return Promise.all([...pendingStops]);
  }

  return { port, token, cleanup };
}
