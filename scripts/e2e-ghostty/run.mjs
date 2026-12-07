// End-to-end check of casty in a real Ghostty window on macOS.
//
//   node scripts/e2e-ghostty/run.mjs [outDir]
//
// Opens a new Ghostty instance running casty behind a pty relay (relay.py),
// injects keys and mouse reports through the relay, and verifies what is on
// screen by capturing only that window. Needs the Screen Recording
// permission for the terminal that runs this script; no Accessibility
// permission is needed and the user's focused window never receives input.
// A Ghostty window appears and takes focus for about 15 s (with open -g,
// Ghostty starts without creating the window).
import { createServer } from 'node:http';
import { spawn, spawnSync, execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync, openSync, closeSync, constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CASTY = join(HERE, '..', '..', 'bin', 'casty.js');
const GHOSTTY = '/Applications/Ghostty.app';
const TITLE = `casty-e2e-${process.pid}`;
const COLS = 110, ROWS = 32;

const work = mkdtempSync(join(tmpdir(), 'casty-e2e-'));
const outDir = process.argv[2] || join(work, 'out');
mkdirSync(outDir, { recursive: true });
const fifo = join(work, 'control');
const logFile = join(work, 'casty.log');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---- Test pages: tall solid bands that are easy to recognize in pixels ----
const PALETTE = {
  red: [224, 0, 0], green: [0, 192, 0], blue: [0, 80, 255], yellow: [240, 208, 0],
  magenta: [208, 0, 208], cyan: [0, 208, 208], orange: [255, 128, 0], purple: [96, 32, 160],
};
const hex = (c) => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
const BANDS = ['red', 'green', 'blue', 'yellow', 'magenta', 'cyan'];
const pageA = `<!doctype html><meta charset="utf-8"><title>A</title>
<style>body{margin:0}div{height:700px;font:bold 48px sans-serif;color:#fff;padding:20px;box-sizing:border-box}</style>
${BANDS.map((b, i) => `<div id="b${i}" style="background:${hex(PALETTE[b])}">${b}</div>`).join('')}
<script>b0.addEventListener('click', () => b0.style.background = '${hex(PALETTE.orange)}')</script>`;
const pageB = `<!doctype html><meta charset="utf-8"><title>B</title><body style="margin:0;height:100vh;background:${hex(PALETTE.purple)}">`;
const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(req.url === '/b' ? pageB : pageA);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

// ---- Screenshots of one window, decoded in-process ----
function decodePng(buf) {
  let pos = 8, width, height, type, idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12]) throw new Error('unsupported PNG'); }
    if (kind === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[dst + x - stride] : 0, c = x >= bpp && y ? px[dst + x - stride - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[dst + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { width, height, at: (fx, fy) => { const i = Math.floor(fy * height) * stride + Math.floor(fx * width) * bpp; return [px[i], px[i + 1], px[i + 2]]; } };
}

function classify(rgb) {
  let best = null, bestD = Infinity;
  for (const [name, c] of Object.entries(PALETTE)) {
    const d = Math.hypot(...c.map((v, i) => v - rgb[i]));
    if (d < bestD) { best = name; bestD = d; }
  }
  return bestD < 90 ? best : `other(${rgb.join(',')})`;
}

let windowId = null, shots = 0;
const windowIdBin = join(work, 'window-id');
// Async so injected input keeps flowing while a capture runs
async function screenshot(label) {
  const file = join(outDir, `${String(++shots).padStart(2, '0')}-${label}.png`);
  await promisify(execFile)('screencapture', ['-x', '-o', '-l', String(windowId), file]);
  return { file, img: decodePng(readFileSync(file)) };
}
// Page area: below the title bar and the URL bar, away from the edges
const SAMPLES = [[0.25, 0.55], [0.5, 0.6], [0.75, 0.7]];
const colorsOf = (img, pts = SAMPLES) => pts.map(([x, y]) => classify(img.at(x, y)));

// ---- casty state from its log and mouse trace ----
const traceFile = () => readdirSync(work).find(f => f.startsWith('casty-mouse-'));
const frames = () => { const f = traceFile(); return f ? readFileSync(join(work, f), 'utf8').split('\n').filter(l => l.includes('"frame-sent"')).length : 0; };
const log = () => existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
async function waitFor(fn, timeout, what) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await sleep(15);
  }
}
// Non-blocking: throws ENXIO instead of hanging when the relay is not running
function send(msg) {
  const fd = openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
  try { writeFileSync(fd, JSON.stringify(msg) + '\n'); } finally { closeSync(fd); }
}
// Time from injected input to the first frame casty writes afterwards
async function inputToFrame(input) {
  const before = frames(), t0 = performance.now();
  send({ input });
  await waitFor(() => frames() > before, 5000, 'frame after input');
  return Math.round(performance.now() - t0);
}

// ---- Run ----
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try { results.push({ name, ok: true, ...(await fn()), ms: Date.now() - t0 }); }
  catch (err) { results.push({ name, ok: false, error: err.message, ms: Date.now() - t0 }); }
}

spawnSync('mkfifo', [fifo]);
execFileSync('swiftc', ['-O', join(HERE, 'window-id.swift'), '-o', windowIdBin]);
const python = execFileSync('which', ['python3'], { encoding: 'utf8' }).trim();
const inner = `exec env CASTY_TRACE_MOUSE=1 CASTY_TRACE_DIR='${work}' '${process.execPath}' '${CASTY}' 'http://127.0.0.1:${port}/a' 2>'${logFile}'`;
const launchedAt = performance.now();
spawn('open', ['-na', GHOSTTY, '--args', `--title=${TITLE}`, `--window-width=${COLS}`, `--window-height=${ROWS}`,
  '--font-size=14', '--quit-after-last-window-closed=true', '--confirm-close-surface=false', '--window-save-state=never',
  '-e', python, join(HERE, 'relay.py'), fifo, '--', '/bin/sh', '-c', inner], { stdio: 'ignore' });

let term;
await step('startup', async () => {
  windowId = await waitFor(() => execFileSync(windowIdBin, [TITLE], { encoding: 'utf8' }).trim(), 15000, 'Ghostty window');
  const line = await waitFor(() => log().match(/cell=(\d+)x(\d+) .*zoom=([\d.]+) mouse=(\w+) .*transport=(\w+) format=(\w+)/), 15000, 'casty startup log');
  term = { cellW: +line[1], cellH: +line[2], mouse: line[4], transport: line[5], format: line[6] };
  await waitFor(() => frames() > 0, 15000, 'first frame');
  const firstFrameMs = Math.round(performance.now() - launchedAt);
  await sleep(500);
  const { img } = await screenshot('startup');
  const colors = colorsOf(img);
  if (term.transport !== 'file') throw new Error(`transport=${term.transport}, expected file`);
  if (colors.some(c => c !== 'red')) throw new Error(`expected red page, saw ${colors}`);
  return { firstFrameMs, ...term, colors };
});

// SGR mouse report at the middle of the page area
const mouseAt = (cb, fx, fy, up = false) => {
  const col = Math.round(COLS * fx), row = Math.round(ROWS * fy);
  const [x, y] = term?.mouse === 'pixels' ? [col * term.cellW, row * term.cellH] : [col, row];
  return `\x1b[<${cb};${x};${y}${up ? 'm' : 'M'}`;
};

if (results[0].ok) {
  await step('click', async () => {
    const latencyMs = await inputToFrame(mouseAt(0, 0.5, 0.5) + mouseAt(0, 0.5, 0.5, true));
    await sleep(400);
    const colors = colorsOf((await screenshot('click')).img);
    if (colors.some(c => c !== 'orange')) throw new Error(`expected orange after click, saw ${colors}`);
    return { latencyMs, colors };
  });

  // 8 wheel steps of 100 px, 40 ms apart, while capturing the window
  // continuously: every capture must show page pixels (no blank frame), and
  // the green band (needs about 400 px) must appear soon after the wheel.
  await step('scroll without blank frames', async () => {
    const t0 = performance.now();
    const latencyMs = await inputToFrame(mouseAt(65, 0.5, 0.5));
    let wheeling = true, greenAtMs = null;
    const burst = [];
    const shooting = (async () => {
      for (let i = 0; wheeling || (greenAtMs === null && i < 40); i++) {
        const colors = colorsOf((await screenshot(`scroll-${i}`)).img);
        const at = Math.round(performance.now() - t0);
        burst.push({ at, colors });
        if (greenAtMs === null && colors[1] === 'green') greenAtMs = at;
      }
    })();
    for (let i = 0; i < 7; i++) { await sleep(40); send({ input: mouseAt(65, 0.5, 0.5) }); }
    const lastWheelMs = Math.round(performance.now() - t0);
    wheeling = false;
    await shooting;
    await sleep(500);
    const final = colorsOf((await screenshot('scroll-final')).img);
    const blank = burst.filter(b => b.colors.some(c => c.startsWith('other')));
    if (blank.length) throw new Error(`non-page pixels during scroll (blank or torn frame): ${JSON.stringify(blank)}`);
    if (final[1] !== 'green') throw new Error(`expected green band after 800px, saw ${final}`);
    return { latencyMs, lastWheelMs, greenAtMs, shots: burst.length, final };
  });

  await step('resize', async () => {
    send({ resize: [COLS - 30, ROWS - 8] });
    await sleep(1500);
    const small = colorsOf((await screenshot('resize-small')).img, [[0.2, 0.4], [0.4, 0.5]]);
    send({ resize: [COLS, ROWS] });
    await sleep(1500);
    const restored = colorsOf((await screenshot('resize-restored')).img);
    const bad = [...small, ...restored].filter(c => c.startsWith('other'));
    if (bad.length) throw new Error(`page missing after resize: small=${small} restored=${restored}`);
    return { small, restored };
  });

  await step('address bar navigation', async () => {
    send({ input: '\x1bl' });
    await sleep(300);
    const t0 = performance.now();
    send({ input: `127.0.0.1:${port}/b\r` });
    for (let i = 0; ; i++) {
      const c = colorsOf((await screenshot('navigate')).img);
      if (c.every(x => x === 'purple')) break;
      if (performance.now() - t0 > 8000) throw new Error(`page B not shown: ${c}`);
    }
    return { enterToVisibleMs: Math.round(performance.now() - t0) };
  });
}

await step('quit', async () => {
  send({ input: '\x11' });
  await waitFor(() => !execFileSync(windowIdBin, [TITLE], { encoding: 'utf8' }).trim(), 8000, 'window to close');
  return {};
});

// Leftovers after a failure: the casty command line contains the work dir
spawnSync('pkill', ['-f', work]);
server.close();
writeFileSync(join(outDir, 'report.json'), JSON.stringify({ results, log: log() }, null, 2));
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} (${r.ms} ms)${r.ok ? '' : ': ' + r.error}`, r.ok ? JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !['name', 'ok', 'ms'].includes(k)))) : '');
console.log(`screenshots and report: ${outDir}`);
if (!process.argv[2]) rmSync(fifo, { force: true });
process.exit(results.every(r => r.ok) ? 0 : 1);
