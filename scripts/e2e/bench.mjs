// Compare Kitty transfer modes in a real terminal on macOS.
//
//   node scripts/e2e/bench.mjs [--terminal NAME] [--runs N] [--transports file,shm] [--video FILE.webm] [outDir]
//
// Same window, page and input for both transports (CASTY_TRANSPORT), run
// alternately. The page is a tall noise canvas, so every frame is a large
// PNG, like a photo-heavy site. Measures, per run:
//   idle wheel -> frame : one wheel report after 2.5 s of no input, to casty's
//                         next frame; "warm" moves the pointer 300 ms before
//                         (as a hand on the mouse does), "cold" does not
//   fps, frame size     : while wheel reports arrive every 50 ms for 4 s
//   input lag           : during that scroll, clicks with unique coordinates
//                         are injected; lag = injection -> casty handles it
//                         (stdin blocked by frame writes + queue wait)
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isolatedHome, launch, sleep } from './harness.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const terminal = opt('--terminal', 'ghostty');
const runs = +opt('--runs', 2);
const transports = opt('--transports', 'inline,file').split(',');
const videoPath = opt('--video', '');
const video = videoPath && readFileSync(videoPath);
const outDir = args[0];
if (outDir) mkdirSync(outDir, { recursive: true });

const page = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<canvas id="c" style="display:block;width:100vw;height:8000px"></canvas><script>
const c = document.getElementById('c'), w = c.width = innerWidth * devicePixelRatio, h = c.height = 8000;
const ctx = c.getContext('2d'), img = ctx.createImageData(w, h), d = img.data;
let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = (y * w + x) * 4, n = rnd() * 48;
  d[i] = (x / w) * 200 + n; d[i + 1] = ((y % 900) / 900) * 200 + n; d[i + 2] = 120 + n; d[i + 3] = 255;
}
ctx.putImageData(img, 0, 0);
</script>`;
const server = createServer((req, res) => {
  if (video && req.url === '/clip.webm') {
    res.setHeader('content-type', 'video/webm');
    return res.end(video);
  }
  res.setHeader('content-type', 'text/html');
  res.end(video && req.url === '/video'
    ? '<body style="margin:0"><video style="width:100%;height:100%;object-fit:fill" autoplay muted loop src="/clip.webm"></video>'
    : page);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : null; };

// With --video, replace the idle wheel trials with playback in a new tab.
async function playback(s, label) {
  s.input('\x14');
  await sleep(3000);
  const start = Date.now();
  await sleep(4000);
  const end = Date.now();
  const frames = s.trace().filter(e => e.event === 'frame-sent' && e.at >= start && e.at < end);
  await s.screenshot(label + '-video');
  s.input('\x1b[1;3A');
  await sleep(1500);
  await s.screenshot(label + '-back');
  if (frames.length < 2) throw new Error('no sustained video frames');
  return +(frames.length * 1000 / (end - start)).toFixed(1);
}

async function measure(transport, run) {
  const env = { CASTY_TRANSPORT: transport };
  if (video) env.HOME = isolatedHome({ config: { homeUrl: url + 'video' } });
  const s = await launch({ terminal, url, outDir, env });
  try {
    if (s.info.transport !== transport) throw new Error(`asked ${transport}, casty chose ${s.info.transport}`);
    await sleep(1500); // let the canvas paint and captures settle

    const cold = [], warm = [];
    for (let i = 0; i < (video ? 0 : 6); i++) {
      await sleep(2500);
      const isWarm = i % 2 === 1;
      if (isWarm) { s.input(s.mouse(35, 0.5, 0.45)); await sleep(300); }
      (isWarm ? warm : cold).push(await s.inputToFrame(s.mouse(i % 4 < 2 ? 65 : 64, 0.5, 0.5)));
    }

    const start = Date.now();
    const probes = [];
    let k = 0;
    while (Date.now() - start < 4000) {
      s.input(s.mouse(65, 0.5, 0.5));
      if (++k % 8 === 0) {
        // Unique row per probe so the trace entry can be matched
        const row = 3 + probes.length;
        const fy = row / s.rows;
        s.input(s.mouse(0, 0.9, fy) + s.mouse(0, 0.9, fy, true));
        probes.push({ sent: Date.now(), y: +s.mouse(0, 0.9, fy).match(/;(\d+)M$/)[1] });
      }
      await sleep(50);
    }
    const end = Date.now();
    await sleep(1500);

    const trace = s.trace();
    const sent = trace.filter(e => e.event === 'frame-sent' && e.at >= start && e.at <= end);
    const lags = probes.map(p => {
      const r = trace.find(e => e.event === 'mouse-report' && !e.release && e.button === 0 && e.y === p.y && e.at >= p.sent);
      return r ? r.at - p.sent : null;
    });
    if (!sent.length) throw new Error('no scroll frames');
    const extra = video
      ? { videoFps: await playback(s, `${transport}-${run}`) }
      : { wheelToFrameMs: { cold: median(cold), warm: median(warm) } };
    const frames = s.trace().filter(e => e.event === 'frame-sent');
    if (frames.some(e => e.transport !== transport)) {
      throw new Error('transfer mode changed during benchmark');
    }
    // Trace sizes include base64 encoding. Ignore up to two padding bytes per frame.
    const fileBytes = transport === 'file' ? frames.reduce((sum, e) => sum + e.bytes * 3 / 4, 0) : 0;
    return {
      transport, firstFrameMs: s.firstFrameMs, ...extra, frameFileMB: +(fileBytes / 1e6).toFixed(1),
      fps: +(sent.length / ((end - start) / 1000)).toFixed(1),
      frameKB: Math.round(median(sent.map(e => e.bytes)) / 1024),
      inputLagMs: { median: median(lags.filter(x => x !== null)), p95: p95(lags.filter(x => x !== null)), lost: lags.filter(x => x === null).length },
    };
  } finally {
    await s.quit().catch(() => {});
  }
}

const results = [];
for (let r = 0; r < runs; r++) {
  for (const transport of transports) {
    try { results.push(await measure(transport, r + 1)); }
    catch (err) { results.push({ transport, error: err.message }); }
    console.log(JSON.stringify(results.at(-1)));
    await sleep(1000);
  }
}
server.close();
if (outDir) writeFileSync(join(outDir, `${terminal}-bench.json`), JSON.stringify(results, null, 2));
process.exit(results.some(r => r.error) ? 1 : 0);
