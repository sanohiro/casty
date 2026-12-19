// End-to-end check of casty in a real terminal window on macOS.
//
//   node scripts/e2e/run.mjs [--terminal ghostty|kitty|wezterm|iterm|rio] [--transport MODE] [--expect MODE] [outDir]
//
// Opens a new terminal window running casty behind a pty relay (relay.py),
// injects keys and mouse reports through the relay, and verifies what is on
// screen by capturing only that window. Needs the Screen Recording
// permission for the terminal that runs this script; no Accessibility
// permission is needed and no keystrokes reach other apps. The window takes
// focus for about 15 s (with open -g, Ghostty never creates the window).
import { createServer } from 'node:http';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep } from './harness.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const terminal = opt('--terminal', 'ghostty');
const transport = opt('--transport', 'auto');
const expected = opt('--expect', transport === 'auto' ? null : transport);
const env = { CASTY_TRANSPORT: transport };
const outDir = args[0];
if (outDir) mkdirSync(outDir, { recursive: true });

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

function classify(rgb) {
  let best = null, bestD = Infinity;
  for (const [name, c] of Object.entries(PALETTE)) {
    const d = Math.hypot(...c.map((v, i) => v - rgb[i]));
    if (d < bestD) { best = name; bestD = d; }
  }
  // Loose: kitty draws images without color management, so a pure green
  // lands about 100 away; terminal backgrounds are much further from all.
  return bestD < 130 ? best : `other(${rgb.join(',')})`;
}
// Page area: below the title bar and the URL bar, away from the edges
const SAMPLES = [[0.25, 0.55], [0.5, 0.6], [0.75, 0.7]];
const colorsOf = (img, pts = SAMPLES) => pts.map(([x, y]) => classify(img.at(x, y)));

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try { results.push({ name, ok: true, ...(await fn()), ms: Date.now() - t0 }); }
  catch (err) { results.push({ name, ok: false, error: err.message, ms: Date.now() - t0 }); }
}

let s = null;
await step('startup', async () => {
  s = await launch({ terminal, env, url: `http://127.0.0.1:${port}/a`, outDir });
  await sleep(500);
  const colors = colorsOf((await s.screenshot('startup')).img);
  if (expected && s.info.transport !== expected) throw new Error(`transport=${s.info.transport}, expected ${expected}`);
  if (colors.some(c => c !== 'red')) throw new Error(`expected red page, saw ${colors}`);
  return { firstFrameMs: s.firstFrameMs, ...s.info, colors };
});

if (results[0].ok) {
  await step('click', async () => {
    const latencyMs = await s.inputToFrame(s.mouse(0, 0.5, 0.5) + s.mouse(0, 0.5, 0.5, true));
    await sleep(400);
    const colors = colorsOf((await s.screenshot('click')).img);
    if (colors.some(c => c !== 'orange')) throw new Error(`expected orange after click, saw ${colors}`);
    return { latencyMs, colors };
  });

  // 8 wheel steps of 100 px, 40 ms apart (on a Mac, one terminal row per
  // report at trackpad rate, to the same distance), while capturing the window
  // continuously: every capture must show page pixels (no blank frame), and
  // the green band (needs about 400 px) must appear soon after the wheel.
  await step('scroll without blank frames', async () => {
    const t0 = performance.now();
    const latencyMs = await s.inputToFrame(s.mouse(65, 0.5, 0.5));
    let wheeling = true, greenAtMs = null;
    const burst = [];
    const shooting = (async () => {
      for (let i = 0; wheeling || (greenAtMs === null && i < 40); i++) {
        const colors = colorsOf((await s.screenshot(`scroll-${i}`)).img);
        const at = Math.round(performance.now() - t0);
        burst.push({ at, colors });
        if (greenAtMs === null && colors[1] === 'green') greenAtMs = at;
      }
    })();
    const step = s.info.macOption ? s.info.cellH / (s.info.cellW / 8) : 100;
    const reports = Math.ceil(800 / step), gap = s.info.macOption ? 16 : 40;
    for (let i = 1; i < reports; i++) { await sleep(gap); s.input(s.mouse(65, 0.5, 0.5)); }
    const lastWheelMs = Math.round(performance.now() - t0);
    wheeling = false;
    await shooting;
    await sleep(500);
    const final = colorsOf((await s.screenshot('scroll-final')).img);
    const blank = burst.filter(b => b.colors.some(c => c.startsWith('other')));
    if (blank.length) throw new Error(`non-page pixels during scroll (blank or torn frame): ${JSON.stringify(blank)}`);
    if (final[1] !== 'green') throw new Error(`expected green band after 800px, saw ${final}`);
    return { latencyMs, lastWheelMs, greenAtMs, shots: burst.length, final };
  });

  await step('resize', async () => {
    s.resize(-30, -8);
    await sleep(1500);
    const small = colorsOf((await s.screenshot('resize-small')).img, [[0.2, 0.4], [0.4, 0.5]]);
    s.resize();
    await sleep(1500);
    const restored = colorsOf((await s.screenshot('resize-restored')).img);
    const bad = [...small, ...restored].filter(c => c.startsWith('other'));
    if (bad.length) throw new Error(`page missing after resize: small=${small} restored=${restored}`);
    // How long each resize held the display, and whether a frame released it
    const sync = s.trace().filter(e => e.event === 'sync-end').map(e => `${e.held}ms${e.frame ? '' : ' (timeout)'}`);
    return { small, restored, sync };
  });

  await step('address bar navigation', async () => {
    s.input('\x1bl');
    await sleep(300);
    const t0 = performance.now();
    s.input(`127.0.0.1:${port}/b\r`);
    for (;;) {
      const c = colorsOf((await s.screenshot('navigate')).img);
      if (c.every(x => x === 'purple')) break;
      if (performance.now() - t0 > 8000) throw new Error(`page B not shown: ${c}`);
    }
    return { enterToVisibleMs: Math.round(performance.now() - t0) };
  });
}

if (s) await step('frame transport', async () => {
  const expected = s.info.transport;
  const frames = s.trace().filter(e => e.event === 'frame-sent');
  const modes = [...new Set(frames.map(e => e.transport))];
  if (modes.length !== 1 || modes[0] !== expected) throw new Error(`expected ${expected}, saw ${modes}`);
  return { transport: expected, frames: frames.length };
});

if (s) await step('quit', async () => { await s.quit(); return {}; });

server.close();
const dir = s?.outDir || outDir;
if (dir) writeFileSync(join(dir, `${terminal}-report.json`), JSON.stringify({ results, log: s?.log() }, null, 2));
for (const r of results) {
  const extra = Object.fromEntries(Object.entries(r).filter(([k]) => !['name', 'ok', 'ms'].includes(k)));
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} (${r.ms} ms)${r.ok ? '' : ': ' + r.error}`, r.ok ? JSON.stringify(extra) : '');
}
if (dir) console.log(`screenshots and report: ${dir}`);
process.exit(results.every(r => r.ok) ? 0 : 1);
