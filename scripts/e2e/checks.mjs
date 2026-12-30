// Functional checks of pointer accuracy, drag, clipboard, hints and the
// address bar in a real terminal on macOS.
//
//   node scripts/e2e/checks.mjs [--terminal ghostty|kitty|wezterm|iterm|rio] [--font-size N] [--wrap tmux [--tmux-conf 'set -g x y; ...']] [--only name,...] [outDir]
//
// casty runs with a throwaway HOME (own profile, config, bookmarks), and a
// local search URL, so nothing reaches the network. Test pages report what
// happened (hit element and clientX/Y, selection, input values, hint labels)
// to the local server.
//
// Click accuracy is measured against what is on screen: targets are located
// in a capture of the window, the grid origin and scale come from the address
// bar row in the same capture, and the click goes where the target is drawn.
// The error is the distance, in CSS px, between where the page received the
// click and where the target was drawn. Mouse reports are injected through
// the pty relay, so the terminal's own pointer-to-report mapping is not
// covered; casty's mapping and the drawn image are.
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { launch, isolatedHome, sleep, waitFor, ssh } from './harness.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const terminal = opt('--terminal', 'ghostty');
const only = opt('--only', '')?.split(',').filter(Boolean);
const fontSize = +opt('--font-size', 14);
const wrap = opt('--wrap');
// Over SSH the remote browser loads the pages from this machine's address
const host = wrap?.startsWith('ssh') ? ssh.hostIp : '127.0.0.1';
const tmuxConf = (opt('--tmux-conf', '') || '').split(';').map(l => l.trim() + '\n').join('');
const outDir = args[0];
if (outDir) mkdirSync(outDir, { recursive: true });
// Option produces these characters only for casty on macOS; a remote casty
// gets Alt as an ESC prefix (a terminal set to send Option as Alt)
// Alt as casty expects it from this keyboard: Mac Option characters when it
// takes the keyboard for a Mac (locally on macOS, or a terminal reporting
// macOS over SSH), else an ESC prefix (a terminal sending Option as Alt)
const OPT = {};
const setOpt = mac => Object.assign(OPT, { l: mac ? '¬' : '\x1bl', c: mac ? 'ç' : '\x1bc', f: mac ? 'ƒ' : '\x1bf' });

// ---- Pages ----
const PALETTE = {
  red: [230, 0, 0], green: [0, 170, 0], blue: [0, 60, 230],
  yellow: [235, 205, 0], magenta: [200, 0, 200], cyan: [0, 190, 190],
};
const hex = (c) => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
const MARK = `const mark = (d) => fetch('/mark?d=' + encodeURIComponent(JSON.stringify({ ...d, t: Date.now(), path: location.pathname })), { keepalive: true });`;

// Six 20 px squares per viewport-high band: four corners, centre, bottom middle.
const targets = `<!doctype html><meta charset="utf-8"><title>targets</title>
<style>html{scrollbar-width:none}body{margin:0;background:#fff;height:4000px}.sq{position:absolute;width:20px;height:20px}</style>
<script>${MARK}
const SPOTS = [['red',0,0],['green',1,0],['blue',0,1],['yellow',1,1],['magenta',.5,.5],['cyan',.5,1]];
const COLORS = ${JSON.stringify(Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, hex(v)])))};
// Laid out for the current viewport, again after every resize
const layout = () => {
  document.querySelectorAll('.sq').forEach(d => d.remove());
  const W = innerWidth, H = innerHeight;
  for (let band = 0; band * H < 4000; band++) for (const [c, fx, fy] of SPOTS) {
    const d = document.createElement('div');
    d.className = 'sq'; d.id = c + band; d.style.background = COLORS[c];
    d.style.left = Math.round(fx * (W - 20)) + 'px'; d.style.top = band * H + Math.round(fy * (H - 20)) + 'px';
    document.body.appendChild(d);
  }
};
addEventListener('DOMContentLoaded', layout);
addEventListener('resize', layout);
addEventListener('pointerdown', (e) => {
  const sq = e.target.closest('.sq'), r = sq?.getBoundingClientRect();
  mark({ e: 'hit', id: sq?.id ?? null, x: e.clientX, y: e.clientY, cx: r && r.left + r.width / 2, cy: r && r.top + r.height / 2, iw: innerWidth, ih: innerHeight });
});
addEventListener('pageshow', () => mark({ e: 'show' }));
</script>`;

const widgets = `<!doctype html><meta charset="utf-8"><title>widgets</title>
<style>
body { margin: 0; background: #fff; font: 24px sans-serif }
#lnk { position: absolute; left: 40px; top: 30px; width: 160px; height: 40px; background: ${hex(PALETTE.red)}; display: block }
#para { position: absolute; left: 40px; top: 110px; margin: 0; white-space: nowrap }
#w1 { background: ${hex(PALETTE.magenta)} } #w2 { background: ${hex(PALETTE.cyan)} }
#track { position: absolute; left: 40px; top: 190px; width: 400px; height: 24px; background: ${hex(PALETTE.blue)} }
#inp { position: absolute; left: 40px; top: 250px; width: 400px; height: 36px; border: 0; background: ${hex(PALETTE.green)}; font-size: 20px }
#ta { position: absolute; left: 40px; top: 320px; width: 400px; height: 80px; border: 0; background: ${hex(PALETTE.yellow)}; font-size: 20px }
</style>
<a id="lnk" href="/two"></a>
<p id="para">alpha <span id="w1">bravo</span> charlie delta <span id="w2">echo</span> foxtrot</p>
<div id="track"></div><input id="inp"><textarea id="ta"></textarea>
<script>${MARK}
addEventListener('pageshow', () => mark({ e: 'show' }));
addEventListener('mouseup', () => setTimeout(() => mark({ e: 'sel', text: getSelection().toString() })));
let sliding = false;
const slide = (e) => { const r = track.getBoundingClientRect(); return Math.round((e.clientX - r.left) / r.width * 1000) / 10; };
track.onmousedown = (e) => { sliding = true; mark({ e: 'slide-start', v: slide(e) }); e.preventDefault(); };
addEventListener('mousemove', (e) => { if (sliding && e.buttons & 1) mark({ e: 'slide-move', v: slide(e) }); });
addEventListener('mouseup', (e) => { if (sliding) { sliding = false; mark({ e: 'slide-end', v: slide(e) }); } });
inp.oninput = () => mark({ e: 'inp', v: inp.value });
ta.oninput = () => mark({ e: 'ta', v: ta.value });
</script>`;

const pageTwo = `<!doctype html><meta charset="utf-8"><title>two</title><body style="margin:0;background:#639">
<script>${MARK} addEventListener('pageshow', () => mark({ e: 'show' }))</script>`;

// 60 links (more than the 49 two-letter labels) and an input
const hintsPage = `<!doctype html><meta charset="utf-8"><title>hints</title>
<style>body{margin:0;font:16px sans-serif;height:3000px}a{display:inline-block;width:110px;height:60px;margin:6px}input{margin:6px;width:300px}</style>
<input id="hin">
${Array.from({ length: 60 }, (_, i) => `<a id="L${i}" href="#">link ${i}</a>`).join('')}
<script>${MARK}
document.addEventListener('click', (e) => { const a = e.target.closest('a'); if (a) { e.preventDefault(); mark({ e: 'hint-click', id: a.id }); } });
hin.oninput = () => mark({ e: 'hin', v: hin.value });
addEventListener('pageshow', () => mark({ e: 'show' }));
new MutationObserver(() => {
  const c = document.getElementById('__casty_hints');
  if (!c) return mark({ e: 'hints', on: false });
  const labels = [...c.shadowRoot.children].map((s, i) => ({ label: s.dataset.label, id: c.targets[i].id }));
  const visible = [...document.querySelectorAll('a')].filter(a => { const r = a.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).length;
  mark({ e: 'hints', on: true, labels, visible });
}).observe(document.documentElement, { childList: true });
</script>`;

const searchPage = (q) => `<!doctype html><meta charset="utf-8"><title>search</title><body style="margin:0;background:#9cf">
<script>${MARK} mark({ e: 'search', q: ${JSON.stringify(q)} })</script>`;

// Real Chrome targets with a known favicon and a page key probe for tab focus.
const tabPage = path => `<!doctype html><meta charset="utf-8">
<title>${path === '/tab-root' ? 'タブの一覧' : '新しいページ'}</title>
<link rel="icon" href="/tab-icon.svg">
<style>body{margin:0;font:24px sans-serif}a,button{display:block;height:26vh;width:100%;box-sizing:border-box}</style>
<a href="/tab-child">Open a link</a><a href="/tab-child" target="_blank" rel="noopener">Open a new tab</a>
<button onclick="window.open('/tab-popup')">Open a popup</button>
<script>${MARK}
addEventListener('pageshow', () => mark({e:'tab-ready'}));
addEventListener('keydown', event => {
  if (event.key === 'ArrowRight') mark({e:'tab-key', height: innerHeight});
  if (event.key === 'd') mark({e:'tab-dialog', answer: confirm('続けますか？')});
  if (event.key === 'x') window.close();
});
</script>`;

const marks = [];
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/mark') { marks.push(JSON.parse(u.searchParams.get('d'))); res.end(); return; }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (u.pathname === '/tab-icon.svg') {
    res.setHeader('content-type', 'image/svg+xml');
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#008c52"/></svg>');
  }
  if (['/tab-root', '/tab-child', '/tab-popup'].includes(u.pathname)) return res.end(tabPage(u.pathname));
  if (u.pathname === '/search') return res.end(searchPage(u.searchParams.get('q')));
  const pages = { '/t': targets, '/w': widgets, '/two': pageTwo, '/h': hintsPage };
  res.end(pages[u.pathname] ?? `<!doctype html><title>${u.pathname.length}</title><body style="background:#cfc"><script>${MARK} mark({ e: 'other', len: location.href.length })</script>`);
});
await new Promise(r => server.listen(0, host, r));
const port = server.address().port;
const base = `http://${host}:${port}`;
const markAfter = (t0, pred, ms = 4000, what = 'mark') =>
  waitFor(() => marks.find(m => m.t >= t0 - 5 && pred(m)), ms, what);

// ---- Locating things on screen ----
// The address bar row (background 236 = #303030) gives the grid origin and
// the capture's scale; the rest of the grid follows from cols/rows.
function geometry(s) {
  const tr = s.trace();
  const vp = tr.findLast(e => e.event === 'viewport'), g = tr.findLast(e => e.event === 'mouse-geometry');
  return { cols: vp.cols, rows: vp.rows, cellW: g.cellWidth, cellH: g.cellHeight };
}
function findGrid(img, geo) {
  const bar = ([r, g, b]) => Math.abs(r - 48) < 4 && Math.abs(g - 48) < 4 && Math.abs(b - 48) < 4;
  for (let y = 0; y < img.height / 3; y++) {
    let best = [0, 0];
    for (let x = 0, run = 0; x < img.width; x++) {
      run = bar(img.px(x, y)) ? run + 1 : 0;
      if (run > best[1]) best = [x - run + 1, run];
    }
    // A cell tall: iTerm2's 1 px title bar edge can have the same colour
    const tall = [best[0] + 2, best[0] + best[1] / 2, best[0] + best[1] - 3].every(x => bar(img.px(Math.floor(x), y + 6)));
    if (best[1] > img.width / 2 && tall) {
      // iTerm2 extends the row's background past the grid to the window edge,
      // so the run can be longer than the grid (a narrower pty); never shorter
      const cw = Math.min(best[1] / geo.cols, geo.cellW), scale = cw / geo.cellW;
      return { ox: best[0], oy: y, cw, ch: geo.cellH * scale, scale, width: cw * geo.cols };
    }
  }
  throw new Error('address bar not found in capture');
}
// Each palette colour's largest run of consecutive rows inside the page area
// (a stray line elsewhere, e.g. the stream frame's extra bottom row, does not
// count), with its bounding box and centre
function findBlobs(img, grid, geo) {
  const rowsOf = {};
  const names = Object.keys(PALETTE), cols = Object.values(PALETTE);
  // Images need not start at the grid: iTerm2 draws them from the window edge,
  // ignoring its side margin (casty compensates), so scan the whole row
  const y0 = Math.ceil(grid.oy + grid.ch), y1 = Math.floor(grid.oy + geo.rows * grid.ch), x1 = img.width;
  for (let y = y0; y < y1; y++) for (let x = 0; x < x1; x++) {
    const p = img.px(x, y);
    if (Math.max(...p) - Math.min(...p) < 80) continue;
    let k = -1, best = 110;
    for (let i = 0; i < cols.length; i++) {
      const d = Math.hypot(p[0] - cols[i][0], p[1] - cols[i][1], p[2] - cols[i][2]);
      if (d < best) { best = d; k = i; }
    }
    if (k < 0) continue;
    // Per row, only the longest run (gaps up to 3 px) counts: colour fringes
    // of subpixel-antialiased text elsewhere in the row (Linux) do not
    const r = (rowsOf[names[k]] ??= new Map()).get(y) ?? { n: 0, sx: 0, x0: x, x1: x, run: null };
    if (!r.run || x - r.run.x1 > 4) r.run = { n: 0, sx: 0, x0: x, x1: x };
    r.run.n++; r.run.sx += x; r.run.x1 = x;
    if (r.run.n > r.n) Object.assign(r, { n: r.run.n, sx: r.run.sx, x0: r.run.x0, x1: r.run.x1 });
    rowsOf[names[k]].set(y, r);
  }
  const out = {};
  for (const [k, rows] of Object.entries(rowsOf)) {
    let best = null, cur = null;
    for (const y of [...rows.keys()].sort((a, b) => a - b)) {
      if (!cur || y !== cur.y1 + 1) cur = { y0: y, y1: y, rows: [] };
      cur.y1 = y; cur.rows.push([y, rows.get(y)]);
      if (!best || cur.rows.reduce((a, [, r]) => a + r.n, 0) > best.rows.reduce((a, [, r]) => a + r.n, 0)) best = cur;
    }
    const n = best.rows.reduce((a, [, r]) => a + r.n, 0);
    const x0 = Math.min(...best.rows.map(([, r]) => r.x0)), xe = Math.max(...best.rows.map(([, r]) => r.x1));
    const w = xe - x0 + 1, h = best.y1 - best.y0 + 1;
    // +0.5: pixel i covers [i, i+1), so the area centre is half a pixel on
    out[k] = {
      n, w, h, x0, x1: xe, y0: best.y0, y1: best.y1, solid: n / (w * h),
      x: best.rows.reduce((a, [, r]) => a + r.sx, 0) / n + 0.5,
      y: best.rows.reduce((a, [y, r]) => a + y * r.n, 0) / n + 0.5,
      edge: best.y0 <= y0 || best.y1 >= y1 - 1, // cut by the top or bottom of the page area
    };
  }
  return out;
}
// Mouse report for a capture point; returns the report and the capture point it stands for
function reportAt(s, grid, geo, sx, sy, cb = 0, up = false) {
  if (s.info.mouse === 'pixels') {
    const x = Math.round((sx - grid.ox) / grid.scale), y = Math.round((sy - grid.oy) / grid.scale);
    return { str: `\x1b[<${cb};${x};${y}${up ? 'm' : 'M'}`, at: [grid.ox + x * grid.scale, grid.oy + y * grid.scale] };
  }
  const col = Math.floor((sx - grid.ox) / grid.cw) + 1, row = Math.floor((sy - grid.oy) / grid.ch) + 1;
  return { str: `\x1b[<${cb};${col};${row}${up ? 'm' : 'M'}`, at: [grid.ox + (col - 0.5) * grid.cw, grid.oy + (row - 0.5) * grid.ch] };
}
async function look(s, label) {
  const { img } = await s.screenshot(label);
  const geo = geometry(s), grid = findGrid(img, geo);
  return { img, geo, grid, blobs: findBlobs(img, grid, geo) };
}

// ---- Checks ----
const results = [];
async function check(name, fn) {
  if (only?.length && !only.some(o => name.startsWith(o))) return;
  const t0 = Date.now();
  try { results.push({ name, ok: true, checkMs: Date.now() - t0, ...(await fn()) }); }
  catch (err) { results.push({ name, ok: false, error: err.message, checkMs: Date.now() - t0 }); }
  const r = results.at(-1);
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name}${r.ok ? '' : ': ' + r.error}`, r.ok ? JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !['name', 'ok', 'checkMs'].includes(k)))) : '');
}
const click = (s, rep) => s.input(rep.str + rep.str.replace(/M$/, 'm'));

// Click every whole square on screen where it is drawn; error in CSS px
async function accuracy(s, label, { tolerance = 1.6 } = {}) {
  const { geo, grid, blobs } = await look(s, label);
  const errs = [], wrong = [], skipped = [];
  for (const [color, b] of Object.entries(blobs)) {
    if (b.solid < 0.85 || Math.abs(b.w - b.h) > 3 || b.n < 50) {
      // Partly scrolled out is expected; a whole square drawn wrong is not
      skipped.push({ color, w: b.w, h: b.h, solid: +b.solid.toFixed(2), edge: b.edge });
      continue;
    }
    const rep = reportAt(s, grid, geo, b.x, b.y);
    const t0 = Date.now();
    click(s, rep);
    const m = await markAfter(t0, m => m.e === 'hit', 3000, `${label}: ${color} click`).catch(() => null);
    if (!m || !m.id?.startsWith(color)) { wrong.push({ color, got: m?.id ?? 'nothing' }); continue; }
    const css = m.iw / grid.width; // CSS px per capture px
    const ex = m.cx + (rep.at[0] - b.x) * css, ey = m.cy + (rep.at[1] - b.y) * css;
    errs.push({ color, dx: +(m.x - ex).toFixed(1), dy: +(m.y - ey).toFixed(1) });
    await sleep(120);
  }
  if (errs.length + wrong.length < 3) throw new Error(`only ${errs.length + wrong.length} targets found on screen`);
  const worst = Math.max(...errs.map(e => Math.max(Math.abs(e.dx), Math.abs(e.dy))));
  if (wrong.length) throw new Error(`clicked the wrong element: ${JSON.stringify(wrong)}`);
  const odd = skipped.filter(k => !k.edge);
  if (odd.length) throw new Error(`targets drawn misshapen: ${JSON.stringify(odd)}`);
  if (worst > tolerance) throw new Error(`off by up to ${worst} CSS px: ${JSON.stringify(errs)}`);
  return { targets: errs.length, skipped: skipped.map(k => k.color).join(',') || undefined, worstPx: worst, mean: { dx: +(errs.reduce((a, e) => a + e.dx, 0) / errs.length).toFixed(2), dy: +(errs.reduce((a, e) => a + e.dy, 0) / errs.length).toFixed(2) } };
}

async function navigateBar(s, text) {
  s.input(OPT.l); await sleep(250);
  s.input(text); await sleep(100);
  const t0 = Date.now();
  s.input('\r');
  return t0;
}
const screenText = async (s) => terminal === 'kitty' ? (await s.kitty('get-text')).split('\n') : null;
const clip = { saved: null };
const pbpaste = () => execFileSync('pbpaste', { encoding: 'utf8' });
const pbcopy = (t) => execFileSync('pbcopy', { input: t });

clip.saved = pbpaste();
const home = isolatedHome({
  config: { searchUrl: `${base}/search?q=`, homeUrl: `${base}/t` },
  bookmarks: [{ name: 'Widgets page', url: `${base}/w` }, { name: 'Hints page', url: `${base}/h` }],
}, { remote: !!wrap?.startsWith('ssh') });
let s;
try {
  s = await launch({ terminal, url: `${base}/t`, outDir, fontSize, env: { HOME: home }, wrap, tmuxConf });
  setOpt(s.info.macOption);
  await sleep(1500);

  // -- Pointer accuracy --
  await check('accuracy: idle', async () => { await sleep(2500); return accuracy(s, 'acc-idle'); });
  await check('accuracy: during motion stream', async () => {
    s.input(s.mouse(35, 0.4, 0.6)); await sleep(250);
    return accuracy(s, 'acc-motion');
  });
  await check('accuracy: after scroll', async () => {
    for (let i = 0; i < 3; i++) { s.input(s.mouse(65, 0.5, 0.5)); await sleep(60); }
    await sleep(700);
    const a = await accuracy(s, 'acc-scroll');
    for (let i = 0; i < 3; i++) { s.input(s.mouse(64, 0.5, 0.5)); await sleep(60); }
    await sleep(700);
    return a;
  });
  await check('accuracy: smaller window', async () => {
    s.resize(-30, -9); await sleep(1800);
    try { return await accuracy(s, 'acc-small'); }
    finally { s.resize(); await sleep(1800); }
  });
  if (terminal === 'kitty') {
    for (const [label, delta] of [['larger font', '+4'], ['smaller font', '-7']]) {
      await check(`accuracy: ${label}`, async () => {
        await s.kitty('set-font-size', '--', delta); await sleep(2000);
        return accuracy(s, `acc-${label.replace(' ', '-')}`);
      });
    }
    await s.kitty('set-font-size', '0'); await sleep(2000);
    await check('accuracy: font restored', () => accuracy(s, 'acc-font-restored'));
  }

  // -- Address bar navigation, link, back --
  await check('address bar: host:port/path', async () => {
    const t0 = await navigateBar(s, `${host}:${port}/w`);
    await markAfter(t0, m => m.e === 'show' && m.path === '/w', 5000, 'widgets page');
    return { ms: Date.now() - t0 };
  });
  await sleep(800);
  await check('link click where drawn', async () => {
    const { geo, grid, blobs } = await look(s, 'widgets');
    const b = blobs.red; if (!b) throw new Error('link not on screen');
    const t0 = Date.now();
    click(s, reportAt(s, grid, geo, b.x, b.y));
    await markAfter(t0, m => m.e === 'show' && m.path === '/two', 5000, 'page two');
    return {};
  });
  await sleep(600);
  // ESC b can be a legacy Mac Option+Left. ESC f belongs to the bound Alt+F.
  const history = s.info.macOption
    ? [['back (ESC b)', '\x1bb'], ['forward (CSI 1;3C)', '\x1b[1;3C'], ['back (CSI 1;3D)', '\x1b[1;3D']]
    : [['back (CSI 1;3D)', '\x1b[1;3D'], ['forward (CSI 1;3C)', '\x1b[1;3C'], ['back again (CSI 1;3D)', '\x1b[1;3D']];
  for (const [name, seq] of history) {
    await check(name, async () => {
      const t0 = Date.now();
      s.input(s.tap(seq));
      const want = name.startsWith('back') ? '/w' : '/two';
      await markAfter(t0, m => m.e === 'show' && m.path === want, 4000, want);
      return { ms: Date.now() - t0 };
    });
    await sleep(800);
  }

  // -- Drag, selection, copy, paste --
  await check('drag select + copy', async () => {
    await sleep(2200);
    const { geo, grid, blobs } = await look(s, 'drag');
    const a = blobs.magenta, b = blobs.cyan;
    if (!a || !b) throw new Error('words not on screen');
    const from = reportAt(s, grid, geo, a.x0 + 1, a.y), to = reportAt(s, grid, geo, b.x1 - 1, b.y);
    const t0 = Date.now();
    s.input(from.str);
    for (let i = 1; i <= 5; i++) {
      await sleep(30);
      s.input(reportAt(s, grid, geo, a.x0 + (b.x1 - 1 - a.x0) * i / 5, a.y, 32).str);
    }
    s.input(to.str.replace(/M$/, 'm'));
    const m = await markAfter(t0, m => m.e === 'sel' && m.text, 3000, 'selection');
    if (m.text !== 'bravo charlie delta echo') throw new Error(`selected "${m.text}"`);
    pbcopy('casty-before-copy');
    s.input(OPT.c);
    await waitFor(() => pbpaste() === m.text, 3000, `clipboard to hold the selection (has "${pbpaste()}")`);
    return { selected: m.text };
  });
  await check('double-click selects a word', async () => {
    s.input(s.mouse(0, 0.9, 0.9) + s.mouse(0, 0.9, 0.9, true)); await sleep(400); // clear the selection
    const { geo, grid, blobs } = await look(s, 'dbl');
    const rep = reportAt(s, grid, geo, blobs.magenta.x, blobs.magenta.y);
    const t0 = Date.now();
    click(s, rep); await sleep(60); click(s, rep);
    const m = await markAfter(t0, m => m.e === 'sel' && m.text === 'bravo', 3000, 'word selection')
      .catch(() => { throw new Error(`selection: ${JSON.stringify(marks.filter(m => m.t >= t0 && m.e === 'sel').map(m => m.text))}`); });
    return { selected: m.text };
  });
  await check('drag released over the address bar', async () => {
    const { geo, grid, blobs } = await look(s, 'drag-up');
    const a = blobs.cyan;
    const t0 = Date.now();
    s.input(reportAt(s, grid, geo, a.x1 - 1, a.y).str);
    await sleep(40);
    s.input(reportAt(s, grid, geo, a.x0, grid.oy + grid.ch * 0.5, 32).str);
    await sleep(40);
    s.input(reportAt(s, grid, geo, a.x0, grid.oy + grid.ch * 0.5, 0, true).str);
    const m = await markAfter(t0, m => m.e === 'sel', 3000, 'selection');
    await sleep(300);
    const text = await screenText(s);
    if (text && text[0].startsWith(' > ')) throw new Error('address bar opened');
    // A click elsewhere must not keep dragging
    return { selected: m.text };
  });
  await check('slider drag', async () => {
    const { geo, grid, blobs } = await look(s, 'slider');
    const b = blobs.blue;
    const at = (f) => reportAt(s, grid, geo, b.x0 + f * (b.w - 1), b.y);
    const t0 = Date.now();
    s.input(at(0.1).str);
    for (const f of [0.3, 0.5, 0.75]) { await sleep(40); s.input(at(f).str.replace(/<0;/, '<32;')); }
    await sleep(40);
    s.input(at(0.75).str.replace(/M$/, 'm'));
    const end = await markAfter(t0, m => m.e === 'slide-end', 3000, 'slider release');
    const start = marks.find(m => m.t >= t0 - 5 && m.e === 'slide-start');
    if (Math.abs(start.v - 10) > 1.5 || Math.abs(end.v - 75) > 1.5) throw new Error(`slider ${start.v} -> ${end.v}, expected 10 -> 75`);
    return { start: start.v, end: end.v };
  });
  await check('paste (Ctrl+V, OSC 52 read) into input', async () => {
    const { geo, grid, blobs } = await look(s, 'paste');
    click(s, reportAt(s, grid, geo, blobs.green.x, blobs.green.y)); await sleep(300);
    const text = 'pasted 日本語 text';
    pbcopy(text);
    const t0 = Date.now();
    s.input('\x16');
    const m = await markAfter(t0, m => m.e === 'inp', 3000, 'input value');
    if (m.v !== text) throw new Error(`input has "${m.v}"`);
    return { ms: m.t - t0 };
  });
  await check('terminal paste with newline into textarea', async () => {
    const { geo, grid, blobs } = await look(s, 'paste2');
    click(s, reportAt(s, grid, geo, blobs.yellow.x, blobs.yellow.y)); await sleep(300);
    const t0 = Date.now();
    s.input('first line\rsecond line');
    const m = await markAfter(t0, m => m.e === 'ta' && m.v.endsWith('second line'), 3000, 'textarea value');
    if (m.v !== 'first line\nsecond line') throw new Error(`textarea has ${JSON.stringify(m.v)}`);
    return {};
  });

  // -- Hints --
  await check('hints: labels and two-letter selection', async () => {
    let t0 = await navigateBar(s, `${base}/h`);
    await markAfter(t0, m => m.e === 'show' && m.path === '/h', 5000, 'hints page');
    await sleep(800);
    const picks = [];
    for (const which of ['first', 'second', 'last']) {
      t0 = Date.now();
      s.input(which === 'second' ? '\x1bf' : OPT.f);
      const h = await markAfter(t0, m => m.e === 'hints' && m.on, 3000, 'hint overlay');
      const links = h.labels.filter(l => l.id?.startsWith('L'));
      const pick = which === 'first' ? links[0] : which === 'second' ? links[1] : links.at(-1);
      const t1 = Date.now();
      s.input(pick.label);
      const c = await markAfter(t1, m => m.e === 'hint-click', 3000, `click for ${pick.label}`);
      if (c.id !== pick.id) throw new Error(`label ${pick.label} clicked ${c.id}, expected ${pick.id}`);
      await markAfter(t1, m => m.e === 'hints' && !m.on, 3000, 'overlay removed');
      picks.push({ label: pick.label, id: c.id, labels: h.labels.length, visible: h.visible });
      await sleep(400);
    }
    return { picks };
  });
  await check('hints: input focus then typing', async () => {
    const t0 = Date.now();
    s.input(OPT.f);
    const h = await markAfter(t0, m => m.e === 'hints' && m.on, 3000, 'hint overlay');
    const inp = h.labels.find(l => l.id === 'hin');
    s.input(inp.label); await sleep(400);
    const t1 = Date.now();
    s.input('typed');
    const m = await markAfter(t1, m => m.e === 'hin' && m.v === 'typed', 3000, 'typed into input');
    s.input('\x1b'); await sleep(300); // blur is the page's business; Esc must not break anything
    return { label: inp.label };
  });
  await check('hints: Esc cancels', async () => {
    // Click away from the input first so letters are not typed into it
    s.input(s.mouse(0, 0.95, 0.95) + s.mouse(0, 0.95, 0.95, true)); await sleep(300);
    const t0 = Date.now();
    s.input(OPT.f);
    await markAfter(t0, m => m.e === 'hints' && m.on, 3000, 'hint overlay');
    s.input('\x1b');
    await markAfter(t0, m => m.e === 'hints' && !m.on, 3000, 'overlay removed');
    await sleep(200);
    const t1 = Date.now();
    s.input('a'); await sleep(500);
    if (marks.some(m => m.t >= t1 && m.e === 'hint-click')) throw new Error('a key after Esc still selected a hint');
    return {};
  });
  await check('hints: after scroll, all visible links reachable', async () => {
    s.input(s.tap('\x1b[6~')); await sleep(900);
    const t0 = Date.now();
    s.input(OPT.f);
    const h = await markAfter(t0, m => m.e === 'hints' && m.on, 3000, 'hint overlay');
    const pick = h.labels.at(-1);
    s.input(pick.label);
    const c = await markAfter(t0, m => m.e === 'hint-click', 3000, `click for ${pick.label}`);
    if (c.id !== pick.id) throw new Error(`clicked ${c.id}, expected ${pick.id}`);
    if (h.labels.length < h.visible) throw new Error(`${h.visible} links visible, only ${h.labels.length} labelled`);
    return { labels: h.labels.length, visible: h.visible };
  });

  // -- Address bar --
  await check('address bar: multiline terminal paste waits for Enter', async () => {
    s.input(OPT.l);
    await sleep(150);
    const start = marks.length;
    s.input('\x1b[200~first line\r日本語\x1b[201~');
    await sleep(200);
    if (marks.slice(start).some(m => m.e === 'search')) throw new Error('Paste submitted the edit');
    const submitted = Date.now();
    s.input('\r');
    const m = await markAfter(submitted, m => m.e === 'search', 5000, 'pasted search');
    if (m.q !== 'first line 日本語') throw new Error('Unexpected search text: ' + m.q);
    return {};
  });
  for (const [name, input, q] of [
    ['search words', 'hello world', 'hello world'],
    ['search Japanese', '日本語 検索', '日本語 検索'],
    ['search with symbols', 'a+b & c?d=e#f', 'a+b & c?d=e#f'],
  ]) {
    await check(`address bar: ${name}`, async () => {
      const t0 = await navigateBar(s, input);
      const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
      if (m.q !== q) throw new Error(`searched ${JSON.stringify(m.q)}`);
      return { ms: m.t - t0 };
    });
  }
  await check('address bar: bookmark', async () => {
    const t0 = await navigateBar(s, '/b hints');
    await markAfter(t0, m => m.e === 'show' && m.path === '/h', 5000, 'bookmarked page');
    return {};
  });
  await check('address bar: missing bookmark', async () => {
    const t0 = await navigateBar(s, '/b nothing-like-this');
    await sleep(600);
    if (marks.some(m => m.t >= t0 && ['show', 'search', 'other'].includes(m.e))) throw new Error('navigated');
    const text = await screenText(s);
    if (text && !text[0].includes('Bookmark not found')) throw new Error(`line 1: ${text[0]}`);
    return {};
  });
  await check('address bar: long URL', async () => {
    const url = `${base}/long/${'x'.repeat(400)}`;
    const t0 = await navigateBar(s, url);
    const m = await markAfter(t0, m => m.e === 'other', 5000, 'long page');
    if (m.len !== url.length) throw new Error(`loaded ${m.len} chars, typed ${url.length}`);
    await sleep(500);
    const text = await screenText(s);
    if (text && text[1].trim()) throw new Error(`row 2 has text: ${text[1].slice(0, 60)}`);
    return {};
  });
  await check('address bar: Esc keeps the page', async () => {
    s.input(OPT.l); await sleep(200);
    const t0 = Date.now();
    s.input('should not go'); await sleep(100); s.input('\x1b'); await sleep(600);
    if (marks.some(m => m.t >= t0 && ['show', 'search', 'other'].includes(m.e))) throw new Error('navigated');
    const text = await screenText(s);
    if (text && !text[0].includes('/long/xxx')) throw new Error(`line 1: ${text[0].slice(0, 60)}`);
    return {};
  });
  await check('address bar: edit keys', async () => {
    // Select-all is replaced; Ctrl+W deletes a word; Left x2 then insert; Home inserts at start
    s.input(OPT.l); await sleep(200);
    s.input('one two'); await sleep(50);
    s.input('\x17'); await sleep(50);           // "one "
    s.input('thrxx'); await sleep(50);
    s.input(s.tap('\x1b[D\x1b[D')); await sleep(50);    // before "xx"
    s.input('ee'); await sleep(50);              // "one threexx"
    s.input(s.tap('\x1b[3~\x1b[3~')); await sleep(50);  // delete "xx"
    s.input(s.tap('\x1b[H')); s.input('>'); await sleep(50);
    const t0 = Date.now();
    s.input('\r');
    const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
    if (m.q !== '>one three') throw new Error(`searched ${JSON.stringify(m.q)}`);
    return {};
  });
  await check('address bar: click opens, click places cursor', async () => {
    const { geo, grid } = await look(s, 'bar-click');
    click(s, reportAt(s, grid, geo, grid.ox + grid.cw * 10, grid.oy + grid.ch / 2)); await sleep(250);
    s.input('abcdef'); await sleep(80);
    // Column of the "c" (prefix " > " is 3 columns): col 6
    click(s, reportAt(s, grid, geo, grid.ox + grid.cw * 5.5, grid.oy + grid.ch / 2)); await sleep(80);
    s.input('X'); await sleep(50);
    const t0 = Date.now();
    s.input('\r');
    const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
    if (m.q !== 'abXcdef') throw new Error(`searched ${JSON.stringify(m.q)}`);
    return {};
  });
  await check('address bar: paste (OSC 52) and copy', async () => {
    s.input(OPT.l); await sleep(200);
    pbcopy('pasted query\n');
    s.input('\x16'); await sleep(300);
    pbcopy('casty-before-copy');
    s.input(OPT.c);
    await waitFor(() => pbpaste() === 'pasted query', 3000, `clipboard (has "${pbpaste()}")`);
    const t0 = Date.now();
    s.input('\r');
    const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
    if (m.q !== 'pasted query') throw new Error(`searched ${JSON.stringify(m.q)}`);
    return {};
  });
  await check('address bar: wide characters and emoji stay on line 1', async () => {
    s.input(OPT.l); await sleep(200);
    s.input('🎉✅ 絵文字 ' + 'テスト'.repeat(30)); await sleep(300);
    const text = await screenText(s);
    s.input('\x1b'); await sleep(300);
    if (text && text[1].trim()) throw new Error(`row 2 has text: ${text[1].slice(0, 40)}`);
    s.input(OPT.l); await sleep(200);
    s.input('🎉✅🚀 abc'); await sleep(300);
    if (terminal === 'kitty') {
      // " > " + 3 wide emoji + " abc": the cursor goes to column 14
      const col = +(await s.kitty('get-text', '--add-cursor')).match(/\x1b\[1;(\d+)H/)?.[1];
      if (col !== 14) throw new Error(`cursor at column ${col}, expected 14`);
    }
    s.input('\x15🎉 party'); await sleep(50);
    const t0 = Date.now();
    s.input('\r');
    const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
    if (m.q !== '🎉 party') throw new Error(`searched ${JSON.stringify(m.q)}`);
    return { line1: text?.[0].slice(0, 30) };
  });
  await check('address bar: resize while editing', async () => {
    s.input(OPT.l); await sleep(200);
    s.input('resize test'); await sleep(100);
    const from = s.trace().length;
    s.resize(-20, -4);
    await waitFor(() => {
      const events = s.trace().slice(from);
      const viewport = events.findIndex(e => e.event === 'viewport');
      return viewport >= 0 && events.slice(viewport + 1).some(e => e.event === 'frame-sent');
    }, 4000, 'resized page frame while the address bar is still editing');
    const text = await screenText(s);
    const t0 = Date.now();
    s.input('\r');
    const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
    s.resize(); await sleep(1500);
    if (text && !text[0].startsWith(' > resize test')) throw new Error(`line 1 after resize: ${text[0]}`);
    if (m.q !== 'resize test') throw new Error(`searched ${JSON.stringify(m.q)}`);
    return {};
  });
  await check('address bar: open right after pointer movement', async () => {
    s.input(s.mouse(35, 0.3, 0.5)); await sleep(30);
    s.input(s.mouse(35, 0.35, 0.55)); await sleep(30);
    s.input(OPT.l); await sleep(100);
    s.input('stream'); await sleep(600);
    const text = await screenText(s);
    const before = s.frames();
    await sleep(500);
    const t0 = Date.now();
    s.input('\r');
    const m = await markAfter(t0, m => m.e === 'search', 5000, 'search page');
    if (text && !text[0].startsWith(' > stream')) throw new Error(`line 1: ${text[0]}`);
    if (m.q !== 'stream') throw new Error(`searched ${JSON.stringify(m.q)}`);
    return { framesWhileEditing: s.frames() - before };
  });

  await check('tabs: browser targets, background links, dialogs and bottom row', async () => {
    await navigateBar(s, base + '/tab-root');
    const click = (button, x, y) => s.input(s.mouse(button, x, y) + s.mouse(button, x, y, true));
    async function focused(path) {
      const start = marks.length;
      const timer = setInterval(() => s.input(s.tap('\x1b[C')), 100);
      try {
        return await waitFor(() => marks.slice(start).find(m => m.e === 'tab-key' && m.path === path),
          4000, 'focus on ' + path);
      } finally { clearInterval(timer); }
    }
    const full = (await focused('/tab-root')).height;
    // A normal target=_blank click selects the new target.
    click(0, .3, .42);
    const child = await focused('/tab-child');
    if (!(child.height < full)) throw new Error('Missing bottom tab row');
    const text = await screenText(s);
    if (text && !text[0].includes('/tab-child')) throw new Error('Wrong active address: ' + text[0]);
    await s.screenshot('bottom-tabs');

    const start = marks.length;
    s.input('d');
    await sleep(250);
    s.input('\x1b');
    await waitFor(() => marks.slice(start).some(m => m.e === 'tab-dialog' && !m.answer), 4000, 'cancel confirmation');
    s.input('\x17');
    if ((await focused('/tab-root')).height !== full) throw new Error('Tab row did not collapse');

    for (const button of [16, 1]) {
      const opened = marks.length;
      click(button, .3, .16);
      await waitFor(() => marks.slice(opened).some(m => m.e === 'tab-ready' && m.path === '/tab-child'), 4000, 'background link');
      await focused('/tab-root');
      s.input(s.tap('\x1b[1;3B'));
      await focused('/tab-child');
      s.input('\x17');
      await focused('/tab-root');
    }
    click(0, .3, .69);
    await focused('/tab-popup');
    s.input('x');
    await focused('/tab-root');
    s.input('\x14');
    await waitFor(() => s.trace().findLast(e => e.event === 'viewport').height < full, 4000, 'new tab opened');
    s.input('\x17');
    await focused('/tab-root');
    return {};
  });

  await check('pointer navigation: side buttons, swipes and address menu', async () => {
    for (const path of ['/w', '/two']) {
      const t0 = await navigateBar(s, base + path);
      await markAfter(t0, m => m.e === 'show' && m.path === path);
    }
    const bar = (button, col, end = 'M') => {
      const x = s.info.mouse === 'pixels' ? (col - 1) * s.info.cellW + 1 : col;
      return `\x1b[<${button};${x};1${end}`;
    };
    const side = button => s.mouse(button, .5, .5) + s.mouse(button, .5, .5, true);
    const menu = col => bar(2, 3) + bar(2, 3, 'm') + bar(0, col) + bar(0, col, 'm');
    async function expectPage(input, path) {
      const start = marks.length;
      s.input(input);
      await waitFor(() => marks.slice(start).some(m => m.e === 'show' && m.path === path), 4000, path);
      await sleep(300);
      const shown = marks.slice(start).filter(m => m.e === 'show').map(m => m.path);
      if (shown.length !== 1) throw new Error('Expected one navigation, got ' + JSON.stringify(shown));
    }
    await expectPage(side(128), '/w');
    await expectPage(side(129), '/two');
    await expectPage(menu(3), '/w');
    await expectPage(menu(18), '/w'); // Reload
    await expectPage(bar(67, 12).repeat(16), '/two');
    await expectPage(s.mouse(66, .5, .5).repeat(16), '/w');
    // Shift+wheel belongs to the page. Only an unmodified swipe navigates.
    const start = marks.length;
    s.input(s.mouse(67 + 4, .5, .5).repeat(8));
    await sleep(500);
    if (marks.slice(start).some(m => m.e === 'show')) throw new Error('Shift+wheel navigated');
    const swipeWithMotion = Array.from({ length: 8 }, (_, i) =>
      s.mouse(67, .5, .5) + s.mouse(35, .5 + (i % 2) * .01, .5)).join('');
    await expectPage(swipeWithMotion, '/two');
    await expectPage(menu(26), '/t'); // Configured home
    return {};
  });

  await check('accuracy: after navigation and back', async () => {
    let t0 = await navigateBar(s, `${base}/t`);
    await markAfter(t0, m => m.e === 'show' && m.path === '/t', 5000, 'targets page');
    t0 = await navigateBar(s, `${base}/two`);
    await markAfter(t0, m => m.e === 'show' && m.path === '/two', 5000, 'page two');
    await sleep(500);
    t0 = Date.now();
    s.input(s.tap('\x1b[1;3D'));
    await markAfter(t0, m => m.e === 'show' && m.path === '/t', 5000, 'targets page');
    await sleep(800);
    return accuracy(s, 'acc-back');
  });
} catch (err) {
  results.push({ name: 'launch', ok: false, error: err.message });
} finally {
  if (s) await s.quit().catch(() => {});
  pbcopy(clip.saved);
  server.close();
}

const dir = s?.outDir || outDir;
if (dir) writeFileSync(join(dir, `${terminal}-checks.json`), JSON.stringify({ results, log: s?.log() }, null, 2));
const failed = results.filter(r => !r.ok);
console.log(`${terminal}: ${results.length - failed.length}/${results.length} passed${dir ? ` (captures: ${dir})` : ''}`);
process.exit(failed.length ? 1 : 0);
