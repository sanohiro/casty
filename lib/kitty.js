// Kitty graphics protocol output
//
// Protocol parameters:
//   a=T  : transmit and display
//   a=d  : delete image(s)
//   f=100: PNG format
//   t=f  : file transfer (send file path as base64)
//   t=d  : inline transfer (send image data as base64)
//   q=2  : suppress response (no OK/ERR from terminal)
//   C=1  : no cursor movement (keep cursor position after display)
//   i=N  : image ID (replace existing image with same ID)
//   m=0/1: chunk continuation (1=more chunks follow, 0=final chunk)
//   d=A  : delete all images (used with a=d)
//
// Transfer modes:
//   Shared memory (t=s): POSIX shm, enabled after a successful probe
//   File transfer (t=f): fast, sends only the path (bcon, etc.)
//   Inline (t=d): sends base64 data directly in 4096B chunks (Ghostty, others)
//
// ~/.casty/config.json transport setting:
//   "auto"   → choose shm, file or inline once at startup
//   "file"   → force file transfer
//   "shm"    → require shared memory
//   "inline" → force inline

import { Worker } from 'node:worker_threads';
import { randomBytes } from 'node:crypto';
import { existsSync, writeSync, statfsSync, openSync, closeSync, unlinkSync, writeFileSync, renameSync, mkdtempSync, rmSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadConfig, transferContext } from './config.js';
import { sameFrameData } from './frame-data.js';
import { loadMacShm } from './mac-shm.js';
import { mouseTraceFile, traceMouse } from './trace.js';
import { diagnostic } from './terminal-text.js';

// File transfer frames live in a private (0700) directory, one file per
// image ID, so the terminal never reads a frame that is being overwritten.
function frameStore(root) {
  let dir;
  const paths = new Map();
  function write(id, bytes) {
    dir ??= mkdtempSync(join(root, 'casty-'));
    const file = join(dir, `frame-${id}.png`);
    storeFrame(file, bytes);
    if (!paths.has(id)) paths.set(id, Buffer.from(file).toString('base64'));
    return paths.get(id);
  }
  function remove(id) {
    if (!dir) return;
    try { unlinkSync(join(dir, `frame-${id}.png`)); } catch {}
    paths.delete(id);
  }
  function cleanup() {
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
      dir = undefined;
      paths.clear();
    }
  }
  return {
    write(id, bytes) {
      try { return write(id, bytes); }
      catch (err) {
        if (err.code !== 'ENOENT' || !dir) throw err;
        // A temporary file cleaner may remove the directory between frames.
        cleanup();
        return write(id, bytes);
      }
    },
    remove,
    cleanup,
  };
}

const systemFiles = frameStore(tmpdir());
let tmpfsFiles;
let activeFiles;

function preferredFiles() {
  if (activeFiles) return activeFiles;
  if (process.platform === 'linux' && tmpdir() !== '/dev/shm') {
    try {
      if (statfsSync('/dev/shm').type === 0x01021994) tmpfsFiles = frameStore('/dev/shm'); // TMPFS_MAGIC
    } catch {} // No accessible /dev/shm mount.
  }
  activeFiles = tmpfsFiles ?? systemFiles;
  return activeFiles;
}

// Publish atomically because the terminal reads the path asynchronously.
function storeFrame(file, bytes) {
  try {
    writeFileSync(file + '.tmp', bytes, { mode: 0o600 });
    renameSync(file + '.tmp', file);
  } catch (err) {
    // Both a short write and a failed rename can leave a large file behind.
    if (err.code !== 'ENOENT') {
      try { rmSync(file + '.tmp', { force: true }); } catch {}
    }
    throw err;
  }
}

// Linux exposes shm_open names under /dev/shm.
function writeLinuxShm(name, bytes) {
  const path = '/dev/shm' + name;
  const fd = openSync(path, 'wx', 0o600);
  try {
    try { writeFileSync(fd, bytes); }
    finally { closeSync(fd); }
  } catch (err) {
    try { unlinkSync(path); } catch {}
    throw err;
  }
}

// Kitty unlinks each object after reading. Keep a bounded fallback for
// failed queries and terminals that skip the unlink.
let macShm;
const shmNames = [];
let previousBatch = 0;
function releaseShm(name = shmNames.shift()) {
  try {
    if (macShm) macShm.unlink(name);
    else {
      const path = '/dev/shm' + name;
      // A normal read already removed it. Avoid an ENOENT exception per frame.
      if (existsSync(path)) unlinkSync(path);
    }
  } catch {}
}

// Amortize the Linux RNG call. Consume a fresh 16-byte slice even if
// creating the object fails. Never retry a name.
let shmRandom, remainingBytes = 0;
function shmSuffix(probe) {
  // The probe may be the only write. Darwin limits names to 31 bytes.
  if (probe || macShm) return randomBytes(macShm ? 12 : 16).toString('hex');
  if (!remainingBytes) {
    shmRandom = randomBytes(32 * 16);
    remainingBytes = shmRandom.length;
  }
  remainingBytes -= 16;
  return shmRandom.toString('hex', remainingBytes, remainingBytes + 16);
}

function storeShm(bytes, probe = false) {
  const name = '/casty-' + shmSuffix(probe);
  if (macShm) macShm.write(name, bytes);
  else writeLinuxShm(name, bytes);
  shmNames.push(name);
  return Buffer.from(name).toString('base64');
}

// Display size in cells (set by caller, used for c=/r= parameters)
let _cols = 0;
let _rows = 0;

// Set display size (cols = terminal columns, rows = display rows excluding URL bar)
export function setDisplaySize(cols, rows, refreshOrigin = true) {
  _cols = cols;
  _rows = rows;
  if (tmux && refreshOrigin) return refreshFrameOrigin();
  return false;
}

// In tmux, the cursor move that places a frame goes inside the passthrough,
// in outer terminal coordinates: tmux syncs the outer cursor only when it
// redraws, so a small passthrough (file transfer) would land wherever the
// outer cursor happens to be. Refreshed on every resize (panes move too).
export let tmux = !!process.env.TMUX;
let frameOrigin = '';
let remoteOrigin;
let probedClient;

// SSH carries TERM but not the tmux socket. Only trust an explicit XTVERSION
// reply from the immediate terminal, never infer passthrough from TERM.
export function detectRemoteTmux(buf) {
  if (tmux || terminalContext !== 'ssh' || !/\x1bP>\|tmux [^\x1b]{1,64}\x1b\\/.test(buf)) return;
  tmux = true;
  initFrameDelimiters();
}

export function setRemoteOrigin(origin) {
  remoteOrigin = origin;
}

export function refreshFrameOrigin() {
  if (!tmux) return false;
  const origin = process.env.TMUX ? tmuxFrameOrigin() : remoteOrigin;
  const changed = originChanged(origin);
  frameOrigin = origin;
  // Only the first client can own the startup replies. If its PID was
  // missing, a later poll may already refer to a different terminal.
  if (probedClient === undefined) probedClient = identified ? origin?.client || null : null;
  if (origin?.client && origin.client !== probedClient) {
    probedClient = null;
    setImageLayers(origin.terminal);
  }
  return changed;
}

function originChanged(origin) {
  return origin?.top !== frameOrigin?.top || origin?.left !== frameOrigin?.left ||
    origin?.client !== frameOrigin?.client || origin?.terminal !== frameOrigin?.terminal;
}

function paneArgs() {
  return ['display', '-p', ...(process.env.TMUX_PANE ? ['-t', process.env.TMUX_PANE] : []),
    '#{pane_top} #{pane_left} #{status} #{status-position} #{window_active_clients} #{window_zoomed_flag} #{pane_active} #{client_pid} #{client_termtype}'];
}

function tmuxFrameOrigin() {
  const r = spawnSync('tmux', paneArgs(), { encoding: 'utf8', timeout: 1000 });
  return parseOrigin(r.stdout || '');
}

// Equal-sized pane swaps and client replacements can skip SIGWINCH. A new
// client needs a full repaint even when it uses the same terminal program.
export function watchFrameOrigin(onChange) {
  if (!process.env.TMUX || !process.env.TMUX_PANE) return;
  let hidden = false, stopped = false, timer;
  function poll() {
    execFile('tmux', paneArgs(), { timeout: 1000 }, (error, stdout) => {
      if (stopped) return;
      const origin = !error && parseOrigin(stdout);
      // An unavailable probe must not strand a suspended browser.
      const next = !!origin?.hidden;
      if (next !== hidden || (origin && !next && originChanged(origin))) {
        onChange(next, hidden);
      }
      hidden = next;
      timer = setTimeout(poll, hidden ? 200 : 500).unref();
    });
  }
  timer = setTimeout(poll, 500).unref();
  return () => { stopped = true; clearTimeout(timer); };
}

export function parseOrigin(output) {
  const [top, left, status, position, clients, zoomed, active, client, ...terminal] = output.trim().split(' ');
  if (!/^\d+$/.test(top) || !/^\d+$/.test(left)) return '';
  const statusLines = status === 'off' ? 0 : status === 'on' ? 1 : +status || 0;
  return {
    top: +top + (position === 'top' ? statusLines : 0), left: +left,
    hidden: clients === '0' || (zoomed === '1' && active === '0'),
    client, terminal: terminal.join(' '),
  };
}

// Position graphics in the outer terminal when tmux handles the text grid.
export function kittyAt(row, col, seq) {
  const move = (r, c) => `\x1b[${r};${c}H`;
  if (frameOrigin) return wrapKitty(move(frameOrigin.top + row, frameOrigin.left + col) + seq);
  return move(row, col) + wrapKitty(seq);
}

export const terminalContext = transferContext();

// A remote image reader needs inline data even when a local mode was requested.
const requested = terminalContext === 'ssh' ? 'inline'
  : process.env.CASTY_TRANSPORT || loadConfig().transport || 'auto';
const bcon = /bcon/i.test(process.env.TERM_PROGRAM || '');
export let transport = requested === 'auto' ? (bcon ? 'file' : 'inline') : requested;
let shmConfirmed = false;
export let transportConfirmed = false;
let selected = false;
let probeError;

// tmux panes share the outer terminal's image namespace. Reserve one PID
// range per frame, probe, and visible tab decoration (Linux pid_max <= 2^22).
export function windowImageId(id) {
  if (!tmux) return id;
  // Frames and overlays use slots 1–8, probes 9–15 and tab decorations 16 onward.
  const slot = id >= 0x7ca57 && id <= 0x7ca5d ? id - 0x7ca57 + 9
    : id >= 2997 ? id - 2997 + 16 : id;
  return (Math.imul(slot, 0x400001) + process.pid) >>> 0;
}

const FILE_PROBE_ID = windowImageId(0x7ca57);
const SHM_PROBE_ID = windowImageId(0x7ca58);
const TMPFS_PROBE_ID = windowImageId(0x7ca59);
let tmpfsConfirmed = false;
const PROBE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function probeFile(store, id, png) {
  try {
    const path = store.write('probe', png);
    return wrapKitty(`\x1b_Ga=q,t=f,f=100,i=${id};${path}\x1b\\`);
  } catch { return ''; }
}

// Probe both file locations before the same DA1. A sandboxed terminal
// may see the system temp directory but have a different /dev/shm.
export function fileProbeQuery() {
  if (selected || requested === 'inline') return '';
  const png = Buffer.from(PROBE_PNG, 'base64');
  let query = '';
  if (requested === 'auto' || requested === 'shm') {
    try {
      if (terminalContext === 'mac-shm') macShm = loadMacShm();
      else if (terminalContext !== 'linux') throw new Error('unsupported platform');
      const name = storeShm(png, true);
      query = wrapKitty(`\x1b_Ga=q,t=s,f=100,i=${SHM_PROBE_ID};${name}\x1b\\`);
    } catch (err) { probeError = err; }
  }
  if (requested === 'shm' || bcon) return query;
  const preferred = preferredFiles();
  if (preferred === systemFiles && requested === 'file') return '';
  if (preferred !== systemFiles) query += probeFile(preferred, TMPFS_PROBE_ID, png);
  return query + probeFile(systemFiles, FILE_PROBE_ID, png);
}

export function checkFileProbeReply(buf) {
  if (selected || requested === 'inline' || shmConfirmed) return;
  const ok = id => buf.includes(`\x1b_Gi=${id};OK\x1b\\`);
  if (requested !== 'file' && !probeError && ok(SHM_PROBE_ID)) {
    shmConfirmed = true;
    transportConfirmed = true;
    transport = 'shm';
  } else if (requested !== 'shm') {
    if (tmpfsFiles && ok(TMPFS_PROBE_ID)) {
      tmpfsConfirmed = true;
      activeFiles = tmpfsFiles;
    } else if (!tmpfsConfirmed && ok(FILE_PROBE_ID)) {
      activeFiles = systemFiles;
    } else return;
    transportConfirmed = true;
    transport = 'file';
  }
}

export function finishTransportProbe() {
  if (requested === 'shm' && !shmConfirmed) {
    const reason = probeError?.message || 'the terminal did not confirm shared memory access';
    throw new Error(`transport=shm unavailable: ${reason}. Try CASTY_TRANSPORT=auto.`);
  }
  if (!['auto', 'shm', 'file', 'inline'].includes(requested)) {
    throw new Error(`Unknown transport: ${requested}`);
  }
  selected = true;
  // Release probe artifacts from transports and directories that were not chosen.
  if (transport !== 'shm') {
    while (shmNames.length) releaseShm();
  }
  if (transport !== 'file') {
    systemFiles.cleanup();
    tmpfsFiles?.cleanup();
  } else {
    if (tmpfsFiles && activeFiles === tmpfsFiles) {
      systemFiles.cleanup();
      tmpfsFiles.remove('probe');
    } else {
      tmpfsFiles?.cleanup();
      systemFiles.remove('probe');
    }
  }
}

export function selectCaptureFormat(requested = 'auto', mode = transport, terminal = process.env.TERM_PROGRAM || '') {
  // JPEG file decoding is a bcon extension. Standard Kitty transfers require PNG.
  return requested !== 'png' && (mode === 'file' || mode === 'shm') && /bcon/i.test(terminal) ? 'jpeg' : 'png';
}

// Retransmitting an image ID removes its existing image and placements.
// Keep the current frame visible while the next frame loads under another ID.
let displayedImage = 0;
// A caret or hover often returns to the previous full frame. Lowercase d=i
// retires its placement but the terminal may still hold the pixels.
// Keep one previous encoded frame and two small sets of crops. A crop
// can only be replayed while its full-frame base remains on screen.
const MAX_RETURN_FRAME = 512 * 1024, MAX_CROP_BYTES = 64 * 1024;
let returnFrame, lastCrops, lastCropCount;
let placementReply = '', reuseFailed = false;
let placementSerial = 0;

export function awaitingPlacement() { return !!placementReply; }

export function placementAcknowledged(reply) {
  if (reply === placementReply) placementReply = '';
}

// A DA1 without the preceding OK (including an eviction error) is a miss.
// Repaint once, preferring any newer pending frame, and stop trying here.
function recoverPlacement() {
  if (!placementReply) return;
  placementReply = '';
  if (!lastFrameData) return; // A cache reset canceled this placement.
  returnFrame = lastCrops = null;
  reuseFailed = true;
  if (!closing && pendingFrame === null) deferFrame(lastFrameData);
  lastFrameData = '';
  traceMouse('placement-miss');
}

let waitingForDrain = false;
let finishInline;
let pendingFrame = null, pendingScroll = false;
let pendingSince = 0, queueMs = 0;
function deferFrame(data) {
  if (mouseTraceFile && !sameFrameData(data, pendingFrame)) pendingSince = Date.now();
  pendingFrame = data;
}

// Flow control: a DA1 query follows each frame, and terminals answer in
// order, so its reply means the frame has been parsed. A file transfer never
// fills the pipe, yet WezTerm decodes and hashes each PNG on its parser thread
// (~70 ms for a Retina frame): without this, frames queue there for seconds.
// WezTerm sends no OK for an a=T with i=, so DA1 is the acknowledgement.
// Inline frames already have pipe backpressure; two in flight keep a slow
// link (SSH) from being limited to one frame per round trip.
// A terminal that never answers is waited for ACK_TIMEOUT, then only probed
// now and then; any reply resumes waiting.
const ACK_TIMEOUT = 1000;
const ACK_GIVE_UP = 3;
const ACK_PROBE_INTERVAL = 2000;
// Send times of DA1 queries not yet answered, including timed-out ones: their
// late replies still precede a size query's sentinel. One older than
// REPLY_EXPECTED is taken as lost.
const REPLY_EXPECTED = 5000;
const outstanding = [];
const expireReplies = now => { while (outstanding[0] < now - REPLY_EXPECTED) outstanding.shift(); };
let inFlight = 0, ackTimer = null, unanswered = 0, ackSentAt = 0, secondSentAt = 0, lastProbe = 0;
let held = false, closing = false, settled = null;
const blocked = () => !!finishInline || !!comparing || waitingForDrain || held || inFlight >= (transport === 'inline' ? 2 : 1);

export function frameAcknowledged() {
  unanswered = 0;
  outstanding.shift();
  const frameReply = inFlight > 0;
  if (frameReply) {
    if (placementReply) recoverPlacement();
    inFlight--;
    if (fullSentAt) {
      fullLatency = Math.max(1, Date.now() - fullSentAt);
      fullSentAt = 0;
    }
    traceMouse('frame-ack', { wait: Date.now() - ackSentAt, inFlight });
    if (inFlight) ackSentAt = secondSentAt;
    if (!inFlight) clearTimeout(ackTimer);
  }
  // Quit waits for every expected reply, a size query's sentinel included
  if (!inFlight && !outstanding.length) settled?.();
  if (frameReply) sendPendingFrame();
}

// Startup learned whether DA1 replies reach casty at all (not, e.g., behind a
// multiplexer that answers them itself): if not, frames do not wait for them
export function setFrameAcks(answered) {
  if (!answered) unanswered = ACK_GIVE_UP;
}

// A size query uses DA1 as its own sentinel: hold frames meanwhile, and
// return how many frame replies come before the query's. With sentinel, its
// reply also reaches frameAcknowledged (input is decoded meanwhile): count it.
export function holdFrames(on = true, sentinel = false) {
  if (on) finishInline?.();
  held = on;
  if (!on) sendPendingFrame();
  if (unanswered >= ACK_GIVE_UP) return 0;
  const now = Date.now();
  expireReplies(now);
  const before = outstanding.length;
  if (on && sentinel) outstanding.push(now);
  return before;
}

// On quit: send no more frames, and collect the last reply while stdin is
// still raw, or it would reach the shell as typed text.
export function finishFrames(timeout = 300) {
  closing = true;
  finishInline?.();
  stopComparison();
  pendingFrame = null;
  // Also a size query's sentinel: its replies come before it
  expireReplies(Date.now());
  if (!inFlight && !outstanding.length) return Promise.resolve();
  return new Promise(resolve => {
    settled = resolve;
    setTimeout(resolve, timeout).unref();
  });
}

function ackTimedOut() {
  recoverPlacement();
  returnFrame = lastCrops = null;
  fullSentAt = 0;
  if (worker) {
    if (pendingFrame === null && comparing) deferFrame(comparing);
    stopComparison();
    lastFrameData = '';
  }
  inFlight = 0;
  // Given up: the lost replies are not expected any more
  if (++unanswered >= ACK_GIVE_UP) outstanding.length = 0;
  traceMouse('frame-ack-timeout', { unanswered });
  sendPendingFrame();
}

function flushPendingFrame() {
  waitingForDrain = false;
  sendPendingFrame();
}

function sendPendingFrame() {
  if (blocked()) return;
  const frame = pendingFrame;
  pendingFrame = null;
  const scrolled = pendingScroll;
  pendingScroll = false;
  if (frame !== null) prepareFrame(frame, scrolled, true);
}

function discardPendingFrame() {
  finishInline?.();
  pendingFrame = null;
  waitingForDrain = false;
  process.stdout.removeListener('drain', flushPendingFrame);
}

function nextImageId() {
  return displayedImage === windowImageId(1) ? windowImageId(2) : windowImageId(1);
}

// Frame payloads are base64. Escape the command delimiters as we build them
// so tmux passthrough never scans the full image for control characters.
let frameEsc, midDelim, lastDelim, frameQuery;
function initFrameDelimiters() {
  frameQuery = wrapKitty('\x1b[c');
  frameEsc = tmux ? '\x1b\x1b' : '\x1b';
  midDelim = Buffer.from(`${frameEsc}\\${frameEsc}_Gm=1;`, 'latin1');
  lastDelim = Buffer.from(`${frameEsc}\\${frameEsc}_Gm=0;`, 'latin1');
}
initFrameDelimiters();
const INLINE_CHUNK = 4096;
// tmux drops a single DCS passthrough larger than its 1 MiB INPUT_BUF_LIMIT.
const TMUX_CHUNKS_PER_DCS = 128; // 128 * 4096 = 524,288 B (< 1 MiB)
const TMUX_SPLIT_MID_BUF = Buffer.from('\x1b\x1b\\\x1b\\\x1bPtmux;\x1b\x1b_Gm=1;', 'latin1');
const TMUX_SPLIT_LAST_BUF = Buffer.from('\x1b\x1b\\\x1b\\\x1bPtmux;\x1b\x1b_Gm=0;', 'latin1');

function beginFrameOutput() {
  cancelImeMove();
  const now = Date.now();
  const ack = unanswered < ACK_GIVE_UP;
  const probe = !ack && now - lastProbe >= ACK_PROBE_INTERVAL;
  if (probe) lastProbe = now;
  if (ack) {
    // Inline permits two writes. Replies always retire the older one first.
    if (inFlight) secondSentAt = now;
    else ackSentAt = now;
    inFlight++;
    expireReplies(now);
    outstanding.push(now);
    if (ackTimer) clearTimeout(ackTimer);
    ackTimer = setTimeout(ackTimedOut, ACK_TIMEOUT).unref();
  }
  return (cursorVisible ? '' : imeCursor) + endSyncSequence() + (ack || probe ? frameQuery : '');
}

// POSIX TTY writes block the event loop. Yield on slow transfers while
// holding other terminal writes behind the complete graphics command.
function writeInline(payload) {
  const stdout = process.stdout;
  const stderr = process.stderr.isTTY ? process.stderr : null;
  let offset = 0, scheduled, retryTimer;
  function pump(finish = false) {
    const deadline = performance.now() + (finish ? 1000 : 2);
    let sleeper;
    try {
      while (offset < payload.length) {
        const length = Math.min(finish ? Infinity : 16 * 1024, payload.length - offset);
        let written;
        try { written = writeSync(stdout.fd, payload, offset, length); }
        catch (err) {
          if (err.code === 'EINTR') continue;
          if (!['EAGAIN', 'EWOULDBLOCK'].includes(err.code)) throw err;
          if (finish) {
            if (performance.now() >= deadline) {
              resume();
              return;
            }
            Atomics.wait(sleeper ??= new Int32Array(1), 0, 0, 1);
            continue;
          }
          written = 0;
        }
        if (finish && !written) throw new Error('No progress writing terminal frame');
        offset += written;
        if (!finish && offset < payload.length && (!written || performance.now() >= deadline)) {
          if (!finishInline) {
            clearTimeout(ackTimer);
            stdout.cork();
            stderr?.cork();
            finishInline = () => {
              clearImmediate(scheduled);
              clearTimeout(retryTimer);
              pump(true);
            };
          }
          if (written) scheduled = setImmediate(pump);
          else retryTimer = setTimeout(pump, 2);
          return;
        }
      }
    } catch (err) {
      if (finishInline) resume();
      if (err.code === 'EPIPE' || err.code === 'EIO') return;
      throw err;
    }
    if (finishInline) {
      resume();
      if (!finish) sendPendingFrame();
    }
  }
  function resume() {
    finishInline = null;
    if (inFlight) {
      // The query at the end of the frame has only just been written.
      outstanding[outstanding.length - 1] = Date.now();
      ackTimer = setTimeout(ackTimedOut, ACK_TIMEOUT).unref();
    }
    stdout.uncork();
    stderr?.uncork();
  }
  pump();
}

function commitFrameOutput(payload, id, size = 0) {
  // Only the sliced writer can borrow scratch space. It uses writeSync and
  // blocks the next frame while paused. stdout.write may keep its buffer.
  const sliced = size >= 64 * 1024 && selected && process.stdout.isTTY &&
    !process.stdout.writableLength && !process.stdout.writableCorked;
  if (size) payload = packCommands(payload, size, sliced);
  if (sliced) {
    writeInline(payload);
  } else if (!process.stdout.write(payload)) {
    waitingForDrain = true;
    process.stdout.once('drain', flushPendingFrame);
  }
  displayedImage = id;
}

// Cursor to line 2 (line 1 is reserved for URL bar)
const CURSOR_HOME = '\x1b[2;1H';

let cursorVisible = false;
let imeCursor = '';
let imeTimer, imeRow;
let pageCursor = '';
const BAR_CURSOR = '\x1b[1;4H'; // First URL cell, after the spinner and padding.

// Keep crops above the base but below cell backgrounds in background mode.
const BASE_Z = '-1073741826', PATCH_Z = '-1073741825';
export let configuredLayer;
export function configureImageLayer(layer) {
  configuredLayer = layer;
  setImageLayers();
}

// Kitty 0.50+ echoes supported keys in any order. Older terminals may
// reply OK to every query without understanding either the action or z.
export function imageLayerProbe() {
  if (configuredLayer !== 'auto') return;
  const probes = [];
  const actions = !tmux && (requested === 'shm' || requested === 'auto') ? ['T', 'p'] : ['T'];
  let query = '';
  for (const action of actions) {
    for (const z of [BASE_Z, PATCH_Z]) {
      const id = String(windowImageId(0x7ca5a + probes.length));
      probes.push({ id, action, z });
      query += wrapKitty(`\x1b_Ga=q,i=${id},e=${action},z=${z}\x1b\\`);
    }
  }
  return {
    query,
    read(buf) {
      for (const match of buf.matchAll(/\x1b_G([^;\x1b]{1,128});OK\x1b\\/g)) {
        const { i, e, z } = Object.fromEntries(match[1].split(',').map(pair => pair.split('=')));
        const probe = probes.find(p => p.id === i && p.action === e);
        if (probe) probe.supported = z === probe.z;
      }
    },
    result() {
      // Only confirmed shm outside tmux can reuse a cached placement.
      const required = shmConfirmed ? probes : probes.slice(0, 2);
      if (required.some(p => p.supported !== undefined)) return required.every(p => p.supported);
    },
  };
}

let identified, nativePreedit, baseLayer, patchLayer, redrawForIme;
let waitingForCjk = false;

// The browser language can default to English under LC_ALL=C even on a
// Japanese desktop. Keep the first composition at the field in that case.
export function deferPageIme(language, env = process.env) {
  return /^en(?:-|$)/i.test(language) &&
    ![env.LC_ALL, env.LC_CTYPE, env.LC_MESSAGES, env.LANG].some(tag => /^(?:ja|zh|ko)(?:[-_.@]|$)/i.test(tag));
}

// Terminals can send the commit without ever reporting composition start.
// Remember only the decision for this window, never the input string.
const cjkText = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Bopomofo}]/u;
export function noteImeText(text) {
  if (!waitingForCjk || !text || !cjkText.test(text)) return false;
  waitingForCjk = false;
  return true;
}

// imageLayer describes the negotiated layer for page composition. In auto
// mode keep the image above the text grid until a page caret needs it.
export function followImeLayer(redraw, defer = false) {
  if (configuredLayer !== 'auto') return;
  waitingForCjk = defer;
  redrawForIme = redraw;
  selectLayers();
}

function pageAnchor() {
  return imageLayer === 'normal' || (imageLayer === 'background' && waitingForCjk) ? BAR_CURSOR : pageCursor;
}

function selectLayers() {
  const background = imageLayer === 'background' && (!redrawForIme || (pageCursor && !waitingForCjk));
  baseLayer = background ? ',z=' + BASE_Z : '';
  patchLayer = background ? ',z=' + PATCH_Z : ',z=1';
}

export let imageLayer;
export function setImageLayers(terminal, supported) {
  identified = !!terminal || supported !== undefined;
  const name = terminal ?? process.env.TERM_PROGRAM;
  nativePreedit = /^bcon(?:[ (]|$)/i.test(name);
  const known = /^(?:kitty|ghostty|wezterm|iterm2|iterm\.app)(?:[ (]|$)/i.test(name);
  // A native IME overlay is drawn after even foreground images. It only
  // needs the terminal cursor at the page caret, irrespective of locale.
  imageLayer = configuredLayer;
  if (nativePreedit && (configuredLayer === 'normal' || configuredLayer === 'auto')) {
    imageLayer = 'native';
  } else if (configuredLayer === 'auto') {
    imageLayer = (supported ?? known) ? 'background' : 'normal';
  }
  selectLayers();
  if (pageCursor) {
    const next = pageAnchor();
    if (next !== imeCursor) imeRow = undefined;
    imeCursor = next;
  }
}
configureImageLayer(loadConfig().imageLayer);

// tmux only forwards kitty graphics (and OSC 52, see input.js) if they are
// wrapped in a DCS passthrough envelope (needs allow-passthrough). Regular
// cursor/control sequences must stay outside that wrapper.
export function wrapKitty(seq) {
  if (!tmux) return seq;
  return wrapEscaped(seq.replaceAll('\x1b', '\x1b\x1b'));
}

// Frame commands built with frameEsc already have doubled escapes in tmux.
function wrapEscaped(seq) {
  return tmux ? '\x1bPtmux;' + seq + '\x1b\\' : seq;
}

// Remove only this window's page image; the address and tab bars stay visible.
// Placement only (d=i), as in outputFrame: the next frame replaces the data.
export function clearPageFrame() {
  discardPendingFrame();
  const remove = [...overlays, displayedImage].map(removePlacement).join('');
  if (remove) process.stdout.write(wrapEscaped(remove));
  displayedImage = 0;
  overlays = [];
  resetFrameCache();
}

// Clear screen (also delete all Kitty images)
export function clearScreen() {
  discardPendingFrame();
  // Retired frame and overlay IDs can still hold image data (d=i).
  const remove = tmux
    ? wrapKitty([1, 2, 3, 4, 5, 6, 7, 8].map(n => `\x1b_Ga=d,d=I,i=${windowImageId(n)},q=2;\x1b\\`).join(''))
    : '\x1b_Ga=d,d=A,q=2;\x1b\\';
  process.stdout.write(remove + '\x1b[2J\x1b[H');
  displayedImage = 0;
  overlays = [];
  resetFrameCache();
}

// After a resize: erase all text (the caller redraws the address bar) but
// keep the old image until the next frame replaces it, so there is no black
// flash. ED 2 would delete images too; ED 0 keeps them in kitty and Ghostty
// (bcon not yet checked).
export function clearForResize() {
  discardPendingFrame();
  process.stdout.write(beginSync() + '\x1b[1;1H\x1b[J');
  resetFrameCache();
}

// Synchronized output (DEC 2026): the terminal shows the erased text, the
// redrawn bars and the first frame at the new size together. A terminal
// without the mode ignores it. Not under tmux, which would hold only its own
// redraw while the passthrough graphics reach the outer terminal at once.
const SYNC_TIMEOUT = 300; // The first frame usually arrives within 100 ms
let syncTimer = null, syncStarted = 0;
let comparisonSync = false;
function beginSync(comparison = false) {
  if (tmux) return '';
  const begin = syncTimer ? '' : '\x1b[?2026h';
  if (begin) syncStarted = Date.now();
  else clearTimeout(syncTimer);
  comparisonSync = comparison;
  syncTimer = setTimeout(endSync, comparison ? 16 : SYNC_TIMEOUT).unref();
  return begin;
}
function endSyncSequence(frame = true) {
  if (!syncTimer) return '';
  clearTimeout(syncTimer);
  syncTimer = null;
  comparisonSync = false;
  traceMouse('sync-end', { held: Date.now() - syncStarted, frame });
  return '\x1b[?2026l';
}
export function endSync() {
  const end = endSyncSequence(false);
  if (end) process.stdout.write(end);
}

let originalForeground, foregroundRefresh;
let imeForeground = false;

// bcon paints its own opaque preedit background. Keep its matching text color.
export const imeForegroundQuery = bcon ? '' : '\x1b]10;?\x1b\\';

// Only override a color we can restore. Never echo arbitrary terminal data.
const foregroundColor = reply => /\x1b\]10;(rgb:[\da-f]{1,4}\/[\da-f]{1,4}\/[\da-f]{1,4})(?:\x07|\x1b\\)/i.exec(reply)?.[1];
const foregroundSequence = () => '\x1b]10;' + (imeForeground ? '#757575' : originalForeground) + '\x1b\\';
const canTint = () => imageLayer === 'background' && !nativePreedit && !!originalForeground && !tmux;
export function readForeground(reply) {
  originalForeground ??= foregroundColor(reply);
}

// A theme change can replace the terminal's foreground. Keep the last
// known color for cleanup, but don't start a new tint until the reply.
export function refreshForeground() {
  if (!canTint()) return;
  foregroundRefresh = { tinted: imeForeground };
  process.stdout.write(imeForegroundQuery);
}

export function foregroundReply(reply) {
  if (!foregroundRefresh) return;
  const color = foregroundColor(reply);
  if (!color) return;
  const { tinted } = foregroundRefresh;
  foregroundRefresh = null;
  // The terminal may still report our own tint across a theme change.
  if (tinted && /^rgb:(7|75|757|7500|7575)\/\1\/\1$/i.test(color)) return;
  originalForeground = color;
  imeForeground = !!pageCursor && !waitingForCjk && canTint();
  // A blur before the reply may already have restored the old color.
  if (imeForeground || tinted) process.stdout.write(foregroundSequence());
}

function cancelImeMove() {
  if (!imeTimer) return;
  clearTimeout(imeTimer);
  imeTimer = null;
}

// A hidden cursor still positions terminal IME overlays. Restore it after
// the last placement, including partial updates and cached placements.
export function setImeCursor(row, col, defer = false) {
  const sameLine = row > 1 && row === imeRow;
  imeRow = row;
  const cursor = row ? `\x1b[${row};${col}H` : '';
  // Retain the real anchor across tmux client changes, even while the
  // current terminal needs the address row for composition.
  pageCursor = row > 1 ? cursor : '';
  const next = pageCursor ? pageAnchor() : cursor;
  if (defer && waitingForCjk && next === BAR_CURSOR && imeCursor === next) return '';
  imeCursor = next;
  const background = !!pageCursor && !waitingForCjk;
  if (redrawForIme && imageLayer === 'background' && !!baseLayer !== background && !closing) {
    selectLayers();
    // A crop or a reused placement could leave the old base above the
    // caret. Preserve any newer work and replace all layers in one write.
    const latest = pendingFrame ?? comparing ?? lastFrameData;
    resetFrameCache();
    imeRow = row;
    if (latest) sendFrame(latest);
    else if (pageCursor && displayedImage) redrawForIme();
  }
  // Some terminals paint preedit with the default foreground but no
  // background. This gray contrasts with both black and white fields.
  const tint = background && canTint() && (!foregroundRefresh || imeForeground);
  if (defer && sameLine && !cursorVisible && tint === imeForeground) {
    // Normal layers already keep the cursor at the same URL cell.
    if (imageLayer === 'normal') return '';
    // A separate cursor write can trigger a render before the glyph arrives.
    // Keep the first deadline even when further movements replace the target.
    imeTimer ??= setTimeout(() => {
      imeTimer = null;
      process.stdout.write(imeCursor);
    }, 16).unref();
    return '';
  }
  cancelImeMove();
  if (tint === imeForeground) return imeCursor;
  imeForeground = tint;
  return foregroundSequence() + imeCursor;
}

// Hide cursor
export function hideCursor() {
  cursorVisible = false;
  process.stdout.write('\x1b[?25l');
}

// Show cursor
export function showCursor() {
  cancelImeMove();
  cursorVisible = true;
  process.stdout.write('\x1b[?25h');
}

// Clean up temp file
export function cleanup() {
  discardPendingFrame();
  if (ackTimer) clearTimeout(ackTimer);
  if (comparisonSync) endSync();
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = null;
  inFlight = 0;
  stopComparison();
  resetFrameCache();
  if (frameExpiry) clearTimeout(frameExpiry);
  frameScratch = frameExpiry = null;
  if (_dedupTimer) clearTimeout(_dedupTimer);
  _dedupDisabled = false;
  while (shmNames.length) releaseShm();
  systemFiles.cleanup();
  tmpfsFiles?.cleanup();
}

// Frame deduplication — skip identical consecutive frames
let lastFrameData = '', lastWasPatch = false, frameExpiry;
// File/shm writes need decoded bytes, sliced inline writes need the wire
// image. Only one transport is active and both consume bytes synchronously.
let frameScratch = null;
function frameBuffer(size) {
  if (!frameScratch || frameScratch.length < size) {
    // Frame sizes vary slightly: leave room rather than reallocate for each.
    frameScratch = Buffer.allocUnsafeSlow(Math.ceil(size * 1.125));
  }
  return frameScratch;
}

function decodeBase64Frame(base64Data) {
  const out = frameBuffer(Math.ceil(base64Data.length * 0.75));
  return out.subarray(0, out.write(base64Data, 0, 'base64'));
}
function rememberFrame(data, patches) {
  returnFrame = null;
  const cacheable = !_dedupDisabled && !unanswered && _cols && _rows && data.startsWith('iVBORw0KGgo');
  if (cacheable && data.length <= MAX_RETURN_FRAME &&
      lastFrameData.length <= MAX_RETURN_FRAME && lastFrameData.startsWith('iVBORw0KGgo')) {
    // A return frame must describe every visible crop, including sparse slots.
    if (patches && (!overlays.length || (lastCrops && lastCrops.length === lastCropCount))) {
      returnFrame = { data: lastFrameData, crops: lastCrops || [] };
    } else if (!patches && !overlays.length && shmConfirmed && !tmux && !reuseFailed) {
      returnFrame = { data: lastFrameData };
    }
  }
  // Matching visible crops needs only their own bytes, even on a large page.
  lastCropCount = patches?.length ?? 0;
  lastCrops = cacheable && lastCropCount ? patches : null;
  if (lastCrops && patches.reduce((n, p) => n + p.data.length, 0) > MAX_CROP_BYTES) {
    // A video tile can exceed the entire budget next to a small static crop.
    let remaining = MAX_CROP_BYTES;
    lastCrops = lastCropCount === 1 ? null : patches.filter(p => {
      if (p.data.length > remaining) return false;
      remaining -= p.data.length;
      return true;
    });
  }
  lastFrameData = data;
  // Removing the last overlay is also a successful partial update.
  lastWasPatch = !!patches;
  if (frameExpiry) frameExpiry.refresh();
  else frameExpiry = setTimeout(() => {
    if (!comparing) {
      stopComparison();
      returnFrame = lastCrops = null;
      lastFrameData = '';
    }
    frameScratch = frameExpiry = null;
  }, 5000).unref();
}
let _dedupDisabled = false;
let _dedupTimer = null;

// Temporarily disable dedup (e.g. after resize, bcon needs re-send)
export function disableDedup(ms = 3000) {
  _dedupDisabled = true;
  clearTimeout(_dedupTimer);
  _dedupTimer = setTimeout(() => { _dedupDisabled = false; }, ms).unref();
}

let frameStoreFailed = false;

// Publish every path before sending the first command. A tmpfs failure
// invalidates earlier paths in the same batch, so retry the whole batch.
function publish(images) {
  if (transport === 'shm') {
    const paths = [];
    try {
      for (const image of images) paths.push(storeShm(image.data));
      // Keep at least the previous complete batch, even for three crops.
      while (shmNames.length > Math.max(3, images.length + previousBatch)) releaseShm();
      previousBatch = images.length;
      return paths;
    } catch (err) {
      for (let i = 0; i < paths.length; i++) releaseShm(shmNames.pop());
      throw err;
    }
  }
  const store = preferredFiles();
  try { return images.map(image => store.write(image.id, image.data)); }
  catch (err) {
    if (store === systemFiles) throw err;
    const paths = images.map(image => systemFiles.write(image.id, image.data));
    activeFiles = systemFiles;
    store.cleanup();
    return paths;
  }
}

// Keep the first paint synchronous. Start preparing the base after that
// write, while the terminal is still receiving it. Only one comparison can
// be in flight. The normal output queue holds the latest complete frame.
let fullSentAt = 0, fullLatency = 0, comparisonStart = 0;
const COSTLY_COMPARISON_LIMIT = 3;
let lastArrival = 0, lastPrepared = 0, rapidFrames = 0, backoff = 0, costlyComparisons = 0;
let partial = process.env.CASTY_PARTIAL !== '0';
let worker, comparing = null, seeded = false, overlays = [], retryAfter = 0;

// Never grow a dedicated comparison buffer past this size.
const MAX_COMPARISON_BYTES = 2 * 1024 * 1024;
let comparisonBuffer, probe, discarding = false;
function compareFrame(data, local) {
  const message = { data, local, slowFull: local && fullLatency >= 16,
    seed: seeded ? undefined : lastFrameData, cols: _cols, rows: _rows };
  const bytes = Math.ceil(data.length * 0.75);
  if (bytes > MAX_COMPARISON_BYTES) {
    // A previous local write may already have enough unpooled storage.
    // An inline writer can still be using its buffer across yields.
    if (!local || !frameScratch || frameScratch.length < bytes) return worker.postMessage(message);
    message.data = decodeBase64Frame(data);
    frameScratch = null;
  } else {
    if (!comparisonBuffer || comparisonBuffer.length < bytes) {
      comparisonBuffer = Buffer.allocUnsafeSlow(Math.min(MAX_COMPARISON_BYTES, bytes + 4096));
    }
    message.data = comparisonBuffer.subarray(0, comparisonBuffer.write(data, 'base64'));
    comparisonBuffer = null;
  }
  message.wireSize = data.length;
  worker.postMessage(message, [message.data.buffer]);
}

// At most one comparison owns the worker. Let it finish without blocking
// output or queuing more work behind it. The next candidate needs a new base.
function supersedeComparison() {
  if (comparisonSync) endSync();
  probe = comparing = pendingFrame = null;
  pendingScroll = seeded = false;
  discarding = true;
  worker.postMessage({ discard: true });
}

function stopComparison() {
  discarding = false;
  probe = comparisonBuffer = null;
  if (comparisonSync) endSync();
  // Interrupting zlib initialization can abort Node 24. Invalidate the
  // worker immediately, but let it close between synchronous operations.
  worker?.postMessage({ close: true });
  worker = comparing = null;
  seeded = false;
}

function comparisonFailed() {
  const frame = comparing;
  partial = false;
  stopComparison();
  if (frame) {
    if (!blocked()) outputFrame(frame);
    else if (pendingFrame === null) deferFrame(frame);
    sendPendingFrame();
  }
}

// Retain the miss count across retries until a cheap result or source idle.
function pauseComparisons(now, reason) {
  backoff = Math.min(2000, backoff * 2 || 500);
  retryAfter = now + backoff;
  traceMouse('patch-backoff', { reason, delayMs: backoff, compareMs: now - comparisonStart, fullLatency });
}

function compared(patches, decoded) {
  const frame = comparing;
  comparing = null;
  // A size query may have started while the worker was busy.
  if (blocked()) {
    if (comparisonSync) endSync();
    seeded = false;
    probe = null;
    if (pendingFrame === null) deferFrame(frame);
    return;
  }
  // A video in one corner can keep saving bytes indefinitely. For broad
  // changes and expensive crops, probe less often while motion continues.
  const now = Date.now();
  const size = patches?.reduce((sum, patch) => sum + patch.data.length, 0) || 0;
  const saved = 1 - size / (transport === 'inline' ? frame.length : frame.length * 0.75);
  // Use the last full-frame acknowledgement as a rough upper bound on
  // transfer savings. A single scheduling delay should not disable crops.
  const costly = patches?.length && rapidFrames >= 3 && fullLatency && now - comparisonStart >= fullLatency * saved;
  costlyComparisons = costly ? costlyComparisons + 1 : 0;
  // A missed early probe must not postpone the scheduled retry.
  if (probe && !patches) {
    probe = null;
  } else if (!patches || costlyComparisons >= COSTLY_COMPARISON_LIMIT) {
    pauseComparisons(now, patches ? 'costly' : 'no-patch');
    probe = !patches && transport === 'inline' && fullLatency >= 30 ? {
      matched: samePrefix(frame),
      // Allow one speculative comparison per interval. Reserve at least
      // twenty times the last comparison duration before a blind retry.
      after: backoff >= 1000 ? now + Math.max(200, 20 * (now - comparisonStart)) : Infinity,
    } : null;
  } else {
    probe = null;
    retryAfter = 0;
    if (!costly) backoff = 0;
  }
  // A miss would send a full image even though a newer one is ready.
  // The worker promoted the unseen frame, so retire its base as well.
  if (!patches && pendingFrame !== null && !sameFrameData(frame, pendingFrame)) {
    if (comparisonSync) endSync();
    seeded = false;
    worker.postMessage({ discard: true });
  } else {
    outputFrame(frame, patches, decoded);
  }
  sendPendingFrame();
}

function removePlacement(id) {
  return id ? `${frameEsc}_Ga=d,d=i,i=${id},q=2;${frameEsc}\\` : '';
}

// A slow link can go hundreds of milliseconds between writes while Chrome
// keeps delivering frames. Only a gap between source changes ends backoff.
function noteArrival(now) {
  if (now - lastArrival >= 250) {
    probe = null;
    retryAfter = backoff = costlyComparisons = 0;
  }
  lastArrival = now;
}

function samePrefix(data) {
  return lastFrameData.length >= 4096 && data.startsWith(lastFrameData.slice(0, 4096));
}

// A newly stable top region is a hint to resume exact comparisons.
// Changes near the top (scores, banners) need a timed retry instead.
function comparisonDue(data, now) {
  if (now >= retryAfter) {
    probe = null;
    return true;
  }
  if (!probe || !worker || overlays.length || fullLatency < 30 || unanswered) return false;
  const matched = samePrefix(data);
  const due = (matched && !probe.matched) || now >= probe.after;
  probe.matched = matched;
  return due;
}

function prepareFrame(data, scrolled, queued = false) {
  if (!_dedupDisabled && sameFrameData(data, lastFrameData)) {
    traceMouse('frame-skipped', { transport, reason: 'identical' });
    return;
  }
  const now = Date.now();
  if (mouseTraceFile) queueMs = queued ? now - pendingSince : 0;
  if (!queued) noteArrival(now);
  // If a full frame already fits comfortably between successive updates,
  // avoid continuous PNG work on a fast link. Reconsider once motion ends.
  rapidFrames = now - lastPrepared < 100 ? rapidFrames + 1 : 0;
  lastPrepared = now;
  const local = transport !== 'inline';
  const fast = rapidFrames >= 6 && fullLatency > 0 && fullLatency < (local ? 5 : 8) && !inFlight;
  if (returnFrame && !scrolled && !_dedupDisabled && !unanswered && sameFrameData(data, returnFrame.data)) {
    const { crops } = returnFrame;
    // At most one placement reply can be pending. Multi-crop updates
    // still reuse the prepared PNGs, with a single DA1 after all images.
    // A surviving crop needs no placement, only removal of its siblings.
    if (crops && (crops.length !== 1 || !shmConfirmed || tmux || reuseFailed || overlays.includes(crops[0].id))) {
      outputFrame(data, crops);
      return;
    }
    const crop = crops?.[0], id = crop ? crop.id : nextImageId();
    const home = crop ? `\x1b[${2 + crop.row};${1 + crop.col}H` : CURSOR_HOME;
    const grid = crop ? `c=${crop.cols},r=${crop.rows}${patchLayer}` : `c=${_cols},r=${_rows}${baseLayer}`;
    const remove = crop ? overlays.map(removePlacement).join('') : removePlacement(displayedImage);
    const serial = ++placementSerial;
    placementReply = `i=${id},p=${serial};OK`;
    const place = `\x1b_Ga=p,i=${id},p=${serial},C=1,${grid};\x1b\\`;
    rememberFrame(data, crops);
    if (crop) {
      // Direct shm uses the original slot IDs even for a lone survivor.
      overlays = [];
      overlays[(id - 3) >> 1] = id;
    } else seeded = false;
    const command = home + place + remove + beginFrameOutput();
    commitFrameOutput(cursorVisible ? '\x1b7' + command + '\x1b8' : command, crop ? displayedImage : id);
    traceOutput({ transport, bytes: 0, fullBytes: data.length, reused: true });
    return;
  }
  // PNG byte count understates terminal decode time for flat backgrounds.
  // Try smaller updates only after observing a slow full-frame reply.
  const overlap = shmConfirmed && !tmux && !unanswered && fullLatency >= 5;
  // Wait for a third state before starting a worker for a small image.
  // Two alternating states can reuse their full placements directly.
  const small = !local || (overlap && (worker || returnFrame));
  const eligible = partial && !discarding && !fast && !scrolled && !_dedupDisabled &&
    _cols && _rows && (!tmux || frameOrigin) && (!local || unanswered < ACK_GIVE_UP) &&
    data.length >= (small ? 8192 : 32768) && data.startsWith('iVBORw0KGgo') && comparisonDue(data, now);
  if (eligible && worker && lastFrameData && (seeded || !overlays.length)) {
    comparisonStart = Date.now();
    // Let the terminal start its input batching delay while the worker
    // prepares the update. Never take over a resize's synchronized output.
    if (overlap && !syncTimer) process.stdout.write(beginSync(true));
    comparing = data;
    try {
      compareFrame(data, local);
      seeded = true;
    } catch { comparisonFailed(); }
    return;
  }
  if (seeded) worker.postMessage({ discard: true });
  seeded = false;
  if (!outputFrame(data)) return;
  if (eligible && !worker) {
    try {
      const current = worker = new Worker(new URL('./png-patch.js', import.meta.url), { execArgv: [] });
      current.on('message', reply => {
        if (current !== worker) return;
        const input = reply?.buffer && Buffer.from(reply.buffer);
        if (input) {
          // A superseding full write may already have replaced the loan.
          if (input.length > MAX_COMPARISON_BYTES) frameScratch ??= input;
          else comparisonBuffer = input;
        }
        if (discarding) discarding = false;
        else if (input) compared(reply.patch, input.subarray(0, reply.length));
        else compared(reply);
      });
      current.on('error', () => { if (current === worker) comparisonFailed(); });
      current.on('exit', () => { if (current === worker) comparisonFailed(); });
      current.unref();
      current.postMessage({ seed: data });
      seeded = true;
    } catch { comparisonFailed(); }
  }
}

function traceOutput(details) {
  if (!mouseTraceFile) return;
  traceMouse('frame-sent', { ...details, queueMs, prepareMs: Date.now() - lastPrepared });
}

// Only retire old placements after all new images. Keep their data until
// the next transmit of that ID, as required by Rio's memory accounting.
function outputFrame(data, patches, decoded) {
  const inline = transport === 'inline';
  const base = patches ? displayedImage : nextImageId();
  const nextOverlays = [];
  let removeOld = '';
  let images;
  if (patches) {
    images = [];
    // A band can appear or disappear above an unchanged crop. Reserve
    // surviving slots before assigning new images, including the last one.
    const reuse = lastCrops && !_dedupDisabled && !unanswered;
    for (const next of patches) {
      const prev = reuse && lastCrops.find(p => p.col === next.col && p.row === next.row);
      if (prev && prev.cols === next.cols && prev.rows === next.rows &&
          (inline ? prev.data === next.data : Buffer.compare(prev.data, next.data) === 0)) {
        const slot = overlays.indexOf(prev.id);
        if (slot !== -1) {
          nextOverlays[slot] = next.id = prev.id;
          continue;
        }
      }
      images.push(next);
    }
    let i = 0;
    for (const next of images) {
      while (nextOverlays[i]) i++;
      const slot = 3 + 2 * i;
      next.id = overlays[i] === windowImageId(slot) ? windowImageId(slot + 1) : windowImageId(slot);
      nextOverlays[i++] = next.id;
    }
  } else {
    images = [{ id: base, data: inline ? data : decoded ?? decodeBase64Frame(data),
      row: 0, col: 0, cols: _cols, rows: _rows }];
  }
  for (let i = 0; i < overlays.length; i++) {
    if (overlays[i] !== nextOverlays[i]) removeOld += removePlacement(overlays[i]);
  }
  if (!patches) removeOld += removePlacement(displayedImage);
  if (!images.length) {
    rememberFrame(data, patches);
    overlays = nextOverlays;
    if (removeOld) {
      commitFrameOutput(wrapEscaped(removeOld) + beginFrameOutput(), displayedImage);
      traceOutput({ transport, bytes: 0, fullBytes: data.length, patch: true,
        images: 0, queuedBytes: process.stdout.writableLength });
    } else if (comparisonSync) endSync();
    return true;
  }

  let paths;
  if (!inline) {
    try {
      paths = publish(images);
      frameStoreFailed = false;
    } catch (err) {
      // The worker's base is only valid after a successful full write.
      stopComparison();
      if (patches) return outputFrame(data);
      if (!frameStoreFailed) diagnostic(`casty: cannot write ${transport} frame:`, err.message);
      frameStoreFailed = true;
      return false;
    }
  }
  rememberFrame(data, patches);
  overlays = nextOverlays;
  // Time only a full frame whose DA1 will be the next reply.
  if (!patches && !inFlight && unanswered < ACK_GIVE_UP) fullSentAt = Date.now();
  const medium = inline ? '' : transport === 'shm' ? 't=s,' : 't=f,';
  const commands = [];
  let chunked = false, size = 0;
  let bytes = patches ? 0 : data.length;
  for (let i = 0; i < images.length; i++) {
    const image = images[i], last = i === images.length - 1;
    const payload = inline ? image.data : paths[i];
    const row = 2 + image.row, col = 1 + image.col;
    const home = patches ? `\x1b[${row};${col}H` : CURSOR_HOME;
    const position = frameOrigin ? `${frameEsc}[${frameOrigin.top + row};${frameOrigin.left + col}H` : '';
    const grid = image.cols && image.rows ? `,c=${image.cols},r=${image.rows}` : '';
    const chunks = Math.ceil(payload.length / INLINE_CHUNK);
    const head = `${!i && cursorVisible ? '\x1b7' : ''}${home}${tmux ? '\x1bPtmux;' : ''}${position}` +
      `${frameEsc}_Ga=T,f=100,${medium}q=2,C=1,i=${image.id}${grid}${patches ? patchLayer : baseLayer}${chunks > 1 ? ',m=1' : ''};`;
    let tail = `${frameEsc}\\${last ? removeOld : ''}${tmux ? '\x1b\\' : ''}`;
    if (last) tail += beginFrameOutput() + (cursorVisible ? '\x1b8' : '');
    size += head.length + payload.length + tail.length;
    if (chunks <= 1) {
      commands.push(head + payload + tail);
    } else {
      chunked = true;
      const splits = tmux ? Math.floor((chunks - 1) / TMUX_CHUNKS_PER_DCS) : 0;
      size += (chunks - 1) * midDelim.length + splits * (TMUX_SPLIT_MID_BUF.length - midDelim.length);
      commands.push({ head, payload, tail, chunks });
    }
    if (patches) bytes += inline ? image.data.length : 4 * Math.ceil(image.data.length / 3);
  }
  if (chunked) commitFrameOutput(commands, base, size);
  else commitFrameOutput(commands.join(''), base);
  traceOutput({ transport, bytes, fullBytes: data.length, patch: !!patches,
    images: images.length, queuedBytes: process.stdout.writableLength });
  return true;
}

// Copy base64 directly from CDP strings into a single wire buffer.
function packCommands(commands, size, sliced) {
  const out = sliced ? frameBuffer(size).subarray(0, size) : Buffer.allocUnsafe(size);
  let off = 0;
  for (const command of commands) {
    if (typeof command === 'string') {
      off += out.write(command, off, 'latin1');
      continue;
    }
    const { head, payload, tail, chunks } = command;
    off += out.write(head, off, 'latin1');
    off += out.write(payload, off, INLINE_CHUNK, 'latin1');
    for (let c = 1; c < chunks; c++) {
      const last = c === chunks - 1;
      const delim = tmux && c % TMUX_CHUNKS_PER_DCS === 0
        ? (last ? TMUX_SPLIT_LAST_BUF : TMUX_SPLIT_MID_BUF)
        : (last ? lastDelim : midDelim);
      off += delim.copy(out, off);
      const start = c * INLINE_CHUNK;
      off += out.write(payload.slice(start, start + INLINE_CHUNK), off, 'latin1');
    }
    off += out.write(tail, off, 'latin1');
  }
  return out;
}

// Reset dedup state (e.g. after resize)
export function resetFrameCache() {
  cancelImeMove();
  imeRow = undefined;
  if (worker && !comparing && !discarding) {
    if (seeded) worker.postMessage({ discard: true });
    seeded = false;
    probe = null;
  } else stopComparison();
  pendingScroll = false;
  fullSentAt = fullLatency = lastArrival = lastPrepared = 0;
  rapidFrames = retryAfter = backoff = costlyComparisons = 0;
  lastWasPatch = false;
  pendingFrame = null;
  returnFrame = lastCrops = null;
  // Keep consuming the outstanding terminal reply, even during a paste.
  // Its DA1 or timeout must never replay the old tab's image.
  // Leave frameExpiry running: it also releases the decode buffer if no
  // further frame arrives.
  lastFrameData = '';
}

export function sendFrame(data, moved = false) {
  if (closing) return;
  if (comparing && moved) {
    supersedeComparison();
  } else if (comparing && !inFlight && !held && !waitingForDrain && !sameFrameData(data, comparing)) {
    // A working inline patch can still beat a full write on a slow link.
    // Keep just the newest pending frame while the worker catches up.
    const now = Date.now();
    const budget = transport === 'inline' && lastWasPatch ? fullLatency : fullLatency / 2;
    if (now - comparisonStart >= budget) {
      traceMouse('frame-skipped', { transport, reason: 'superseded', compareMs: now - comparisonStart, fullLatency });
      supersedeComparison();
      // Retry once the stale result drains unless the worker repeatedly falls behind.
      if (++costlyComparisons >= COSTLY_COMPARISON_LIMIT) pauseComparisons(now, 'superseded');
    }
  }
  // Slow terminals need only the newest complete frame, not a growing backlog.
  if (blocked()) {
    const changed = !sameFrameData(data, pendingFrame ?? comparing ?? lastFrameData);
    if (changed) noteArrival(Date.now());
    // Only an overwritten full frame signals sustained output pressure.
    const dropped = changed && pendingFrame !== null && !held && !comparing && !lastWasPatch;
    deferFrame(data);
    // Motion is relative to the preceding CDP frame, which we may drop.
    pendingScroll ||= moved;
    traceMouse('frame-deferred', { queuedBytes: process.stdout.writableLength, dropped });
    return dropped;
  }
  prepareFrame(data, moved);
}
