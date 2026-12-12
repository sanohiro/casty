// Replay recorded trackpad wheel reports into casty in a real terminal and
// report what the page did: scroll distance, horizontal movement, and how
// often the page sat at the top while reports still arrived.
//
//   node scripts/e2e/wheel-replay.mjs --terminal wezterm rec.jsonl [--vertical-only] [--wide] [--shots]
//
// rec.jsonl: one {"ms", "cb"} line per SGR report (from a raw recorder).
// The page beacons its scroll position on every scroll event.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { launch, sleep } from './harness.mjs';

const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 && args.splice(i, 1).length > 0; };
const ti = args.indexOf('--terminal');
const terminal = ti >= 0 ? args.splice(ti, 2)[1] : 'ghostty';
const verticalOnly = flag('--vertical-only'), wide = flag('--wide'), shots = flag('--shots');
const reports = readFileSync(args[0], 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  .filter(r => r.cb >= 64 && r.cb <= 67 && !(verticalOnly && r.cb >= 66));
// Idle gaps between gestures shrink to 1 s
for (let i = 1, cut = 0, prev = reports[0].ms; i < reports.length; i++) {
  const gap = reports[i].ms - prev;
  prev = reports[i].ms;
  if (gap > 1000) cut += gap - 1000;
  reports[i].ms -= cut;
}

const log = [];
const page = `<!doctype html><meta charset="utf-8"><title>wheel</title>
<style>body{margin:0;font:16px/24px monospace;${wide ? 'width:150vw;' : ''}}
p{margin:0;border-left:8px solid #000;padding-left:4px}</style>
${Array.from({ length: 3000 }, (_, i) => `<p>line ${i}</p>`).join('')}
<script>addEventListener('scroll', () => navigator.sendBeacon('/log',
  JSON.stringify({ t: performance.timeOrigin + performance.now(), x: scrollX, y: scrollY })), { passive: true })</script>`;
const server = createServer((req, res) => {
  if (req.url === '/log') {
    let body = '';
    req.on('data', d => body += d).on('end', () => { log.push(JSON.parse(body)); res.end(); });
    return;
  }
  res.setHeader('content-type', 'text/html');
  res.end(page);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

const s = await launch({ terminal, url: `http://127.0.0.1:${server.address().port}/` });
await sleep(800);
const t0 = Date.now(), base = reports[0].ms;
const captures = [];
const shooting = shots && (async () => {
  while (Date.now() - t0 < reports.at(-1).ms - base + 500) captures.push(await s.screenshot('replay'));
})();
// Reports that arrived in one read go in one write
for (let i = 0; i < reports.length;) {
  const at = reports[i].ms - base;
  const wait = t0 + at - Date.now();
  if (wait > 0) await sleep(wait);
  let chunk = '';
  for (; i < reports.length && reports[i].ms - base === at; i++) chunk += s.mouse(reports[i].cb, 0.5, 0.5);
  s.input(chunk);
}
await shooting;
await sleep(1500);

const trace = s.trace();
const wheels = trace.filter(e => e.event === 'pointer-send' && e.type === 'mouseWheel');
const sum = k => wheels.reduce((a, e) => a + Math.abs(e[k]), 0);
const xs = new Set(log.map(e => e.x));
const result = {
  terminal, verticalOnly, wide,
  reports: reports.length, horizontalReports: reports.filter(r => r.cb >= 66).length,
  dispatched: wheels.length, horizontalDispatched: wheels.filter(e => e.deltaX).length,
  sumDeltaY: sum('deltaY'), sumDeltaX: sum('deltaX'),
  scrollEvents: log.length, distinctScrollX: xs.size, maxScrollY: Math.max(0, ...log.map(e => e.y)),
  frames: trace.filter(e => e.event === 'frame-sent').length,
};
if (shots) {
  // Column of the first black border pixel on a middle row: moves if the image shifts sideways
  result.borderX = captures.map(({ img }) => {
    const y = Math.floor(img.height * 0.6);
    const sum = x => img.px(x, y).reduce((a, v) => a + v, 0);
    let x = 0;
    while (x < img.width && sum(x) < 700) x++; // terminal background, then the white page
    const page = x;
    while (x < img.width && sum(x) >= 60) x++;
    // Row of the top edge of the first text line, on the text column: moves on overscroll
    const tx = page + 2;
    let top = Math.floor(img.height * 0.1);
    while (top < img.height && img.px(tx, top).reduce((a, v) => a + v, 0) > 300) top++;
    return [page, x - page, top];
  });
}
if (shots) result.files = [captures[0]?.file, captures.at(-1)?.file];
console.log(JSON.stringify(result));
await s.quit();
server.close();
