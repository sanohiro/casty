import { stats } from './metrics.mjs';
// Response time of everyday actions in a real terminal on macOS.
//
//   node scripts/e2e/actions.mjs [--terminal ghostty|kitty] [--reps N] [--wrap tmux] [--transport inline|file] [outDir]
//
// For each action, from the injected terminal input:
//   page  : until the page's event handler ran (input delivery)
//   frame : until casty wrote the first frame after that (render + capture)
// The test page reports handler times (Date.now(), same clock) to the local
// server. Pages: light, heavy (photo-like background, large frames) and
// busy (heavy + a running animation, so captures never stop).
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep, waitFor, ssh } from './harness.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const terminal = opt('--terminal', 'ghostty');
const reps = +opt('--reps', 5);
const wrap = opt('--wrap');
const transport = opt('--transport');
const verify = args.includes('--verify');
if (verify) args.splice(args.indexOf('--verify'), 1);
const outDir = args[0];
if (outDir) mkdirSync(outDir, { recursive: true });

const marks = [];
const page = (variant) => `<!doctype html><meta charset="utf-8"><title>${variant}</title>
<style>
body { margin: 0; font: 20px sans-serif; height: 6000px; background: #eee }
#bg { position: fixed; inset: 0; z-index: -1 }
#btn { position: fixed; left: 5vw; top: 8vh; width: 40vw; height: 22vh; background: #c00 }
#hov { position: fixed; left: 55vw; top: 8vh; width: 40vw; height: 22vh; background: #06c }
#hov:hover { background: #0a0 }
#inp { position: fixed; left: 5vw; top: 40vh; width: 60vw; height: 8vh; font-size: 4vh }
#lnk { position: fixed; left: 5vw; top: 58vh; width: 30vw; height: 10vh; display: block; font-size: 5vh }
#spin { position: fixed; left: 80vw; top: 60vh; width: 8vw; height: 8vw; background: #f80; animation: s 1s linear infinite }
@keyframes s { to { transform: rotate(360deg) } }
</style>
${variant !== 'light' ? '<canvas id="bg"></canvas>' : ''}
<div id="btn"></div><div id="hov"></div><input id="inp"><a id="lnk" href="/two">next page</a>
${variant === 'busy' ? '<div id="spin"></div>' : ''}
<script>
const mark = (e) => fetch('/mark?e=' + e + '&t=' + Date.now(), { keepalive: true });
btn.onmousedown = () => { mark('click'); btn.style.background = btn.style.background ? '' : '#fd0'; };
hov.onmouseenter = () => mark('hover');
inp.oninput = () => mark('type');
addEventListener('scroll', () => mark('scroll'));
addEventListener('pageshow', () => mark('show'));
const bg = document.getElementById('bg');
if (bg) {
  const w = bg.width = innerWidth * devicePixelRatio, h = bg.height = innerHeight * devicePixelRatio;
  const ctx = bg.getContext('2d'), img = ctx.createImageData(w, h), d = img.data;
  let s = 1; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < d.length; i += 4) { const n = r() * 60; d[i] = 120 + n; d[i + 1] = 140 + n; d[i + 2] = 160 + n; d[i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
}
</script>`;
const pageTwo = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#639">
<script>addEventListener('pageshow', () => fetch('/mark?e=show2&t=' + Date.now(), { keepalive: true }))</script>`;

const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/mark') { marks.push({ e: u.searchParams.get('e'), t: +u.searchParams.get('t') }); res.end(); return; }
  res.setHeader('content-type', 'text/html');
  res.end(u.pathname === '/two' ? pageTwo : page(u.searchParams.get('v') || 'light'));
});
const host = wrap?.startsWith('ssh') ? ssh.hostIp : '127.0.0.1';
await new Promise(r => server.listen(0, host, r));
const base = `http://${host}:${server.address().port}`;

async function runVariant(variant) {
  const s = await launch({ terminal, url: `${base}/?v=${variant}`, outDir, wrap, env: transport ? { CASTY_TRANSPORT: transport } : {} });
  // Page area starts on terminal row 2: map viewport fractions to the grid
  const at = (fx, fy) => [fx, (1 + fy * (s.rows - 1)) / s.rows];
  const move = (fx, fy) => s.mouse(35, ...at(fx, fy));
  const press = (fx, fy) => s.mouse(0, ...at(fx, fy));
  const release = (fx, fy) => s.mouse(0, ...at(fx, fy), true);
  const results = {};
  let yellow = false;

  // One measured action: inject, wait for the page mark (if any), then the
  // first frame casty writes after it.
  async function measure(name, input, mark, { settle = 700 } = {}) {
    const first = marks.length;
    const sent = Date.now();
    s.input(input);
    let handled = null;
    if (mark) {
      const m = await waitFor(() => marks.slice(first).find(x => x.e === mark && x.t >= sent), 5000, `${name}: page event`).catch(() => null);
      handled = m?.t ?? null;
    }
    const from = handled ?? sent;
    const frame = mark && handled == null ? null : await waitFor(() => s.trace().find(e => e.event === 'frame-sent' && e.at >= from + 8), 5000, `${name}: frame`).catch(() => null);
    if (verify && mark === 'click') {
      // Only the click changes the button, even on the animated page.
      yellow = !yellow;
      let seen = null;
      while (handled && Date.now() - sent < 5000) {
        const { img } = await s.screenshot('button');
        const [r, g, b] = img.at(...at(.25, .2));
        if (r > 145 && b < 100 && (yellow ? g > 130 : g < 90)) {
          seen = Date.now() - sent;
          break;
        }
        await sleep(20);
      }
      (results[name + ' visible'] ??= []).push({ frame: seen });
    }
    (results[name] ??= []).push({ page: handled && handled - sent, frame: frame && frame.at - sent });
    await sleep(settle);
  }

  await sleep(1500);
  for (let i = 0; i < reps; i++) {
    // Hover: pointer enters the box from outside
    s.input(move(0.5, 0.9)); await sleep(400);
    await measure('hover', move(0.75, 0.2), 'hover');
    s.input(move(0.5, 0.9)); await sleep(2500); // let motion mode end
    // Click after the pointer rests on the button (the common case)
    s.input(move(0.25, 0.2)); await sleep(500);
    await measure('click', press(0.25, 0.2) + release(0.25, 0.2), 'click');
    await sleep(2500);
    // Click with no pointer movement before it (touchpad tap after a pause)
    await measure('click (cold)', press(0.25, 0.2) + release(0.25, 0.2), 'click');
  }
  // Typing into a focused field, one key every 150 ms
  s.input(press(0.3, 0.44) + release(0.3, 0.44)); await sleep(800);
  for (let i = 0; i < reps * 2; i++) await measure('type', 'abcdefghij'[i % 10], 'type', { settle: 150 });
  s.input(press(0.9, 0.9) + release(0.9, 0.9)); await sleep(800); // blur the field
  for (let i = 0; i < reps; i++) {
    await measure('PageDown', s.tap('\x1b[6~'), 'scroll');
    await measure('PageUp', s.tap('\x1b[5~'), 'scroll', { settle: 2500 });
  }
  for (let i = 0; i < reps; i++) {
    await measure('hints (Alt+F)', s.info.macOption ? 'ƒ' : '\x1bf', null, { settle: 300 });
    s.input('\x1b'); await sleep(1200);
  }
  for (let i = 0; i < Math.min(reps, 3); i++) {
    await measure('link click', press(0.1, 0.62) + release(0.1, 0.62), 'show2', { settle: 1500 });
    await measure('back (Alt+Left)', s.tap('\x1b[1;3D'), 'show', { settle: 2500 });
  }
  for (let i = 0; i < Math.min(reps, 3); i++) {
    s.input(s.info.macOption ? '¬' : '\x1bl'); await sleep(300);
    s.input(`${base}/two`); await sleep(200);
    await measure('address bar Enter', '\r', 'show2', { settle: 1500 });
    s.input(s.tap('\x1b[1;3D')); await sleep(2500);
  }
  const frames = s.trace().filter(e => e.event === 'frame-sent');
  await s.quit();
  const summary = Object.fromEntries(Object.entries(results).map(([name, rows]) => {
    const frame = stats(rows.map(r => r.frame));
    const page = stats(rows.map(r => r.page));
    return [name, { pageMs: page.median, pageP95Ms: page.p95, pageP99Ms: page.p99,
      frameMs: frame.median, p99Ms: frame.p99,
      worstFrameMs: frame.max, p95Ms: frame.p95, samples: frame.samples, missed: frame.missed }];
  }));
  summary.stream = { frames: frames.length, patches: frames.filter(f => f.patch).length,
    base64Bytes: frames.reduce((sum, f) => sum + f.bytes, 0),
    intervalMs: stats(frames.slice(1).map((f, i) => f.at - frames[i].at)) };
  return summary;
}

const all = {};
for (const variant of ['light', 'heavy', 'busy']) {
  try { all[variant] = await runVariant(variant); }
  catch (err) { all[variant] = { error: err.message }; }
  await sleep(1000);
}
server.close();
if (outDir) writeFileSync(join(outDir, `${terminal}-actions.json`), JSON.stringify(all, null, 2));
const names = [...new Set(Object.values(all).flatMap(v => Object.keys(v)))].filter(n => n !== 'error' && n !== 'stream');
console.log(`${terminal}: median page-handler ms / median frame ms / p95 ms / worst frame ms`);
console.log(['action'.padEnd(18), ...Object.keys(all).map(v => v.padEnd(20))].join(''));
for (const n of names) {
  console.log([n.padEnd(18), ...Object.values(all).map(r => (r[n] ? `${r[n].pageMs ?? '-'} / ${r[n].frameMs ?? '-'} / ${r[n].p95Ms ?? '-'} / ${r[n].worstFrameMs ?? '-'}${r[n].missed ? ` (${r[n].missed} miss)` : ''}` : r.error ? 'error' : '-').padEnd(20))].join(''));
}
for (const [v, r] of Object.entries(all)) if (r.error) console.log(`${v}: ${r.error}`);
