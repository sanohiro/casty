// Measure FFmpeg's MJPEG encoder and receipt of complete frames, without a capture device.
// Requires lavfi and -readrate_initial_burst. Median pairs are [automatic, single thread].
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createMjpegParser } from '../../lib/media.js';
import { stats } from '../e2e/metrics.mjs';

const pairs = Number(process.argv[2] ?? 3);
assert(Number.isSafeInteger(pairs) && pairs > 0, 'Usage: node scripts/v8/media.mjs [PAIRS]');
const ffmpeg = execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0];

async function run(input, single) {
  // Limit the initial burst so the encoder has to wait for its next input frame.
  const args = ['-nostdin', '-hide_banner', '-benchmark', '-re', '-readrate_initial_burst', '0.001',
    '-f', 'lavfi', '-i', input, '-frames:v', '24', '-f', 'mjpeg', ...(single ? ['-threads:v', '1'] : []),
    '-q:v', '5', '-r', '15', 'pipe:1'];
  const hash = createHash('sha256');
  const arrivals = [];
  let log = '', bytes = 0;
  const start = performance.now();
  const child = spawn('ffmpeg', args);
  child.stderr.setEncoding('utf8').on('data', data => { log += data; });
  child.stdout.on('data', createMjpegParser(frame => {
    arrivals.push(performance.now() - start);
    bytes += frame.length;
    hash.update(frame);
  }));
  const [code] = await once(child, 'close');
  assert.equal(code, 0, log);
  assert.equal(arrivals.length, 24);
  const [, user, system] = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(log);
  // Compare the same frame before the encoder flushes its queue at EOF.
  return { bytes, sha256: hash.digest('hex'), firstMs: arrivals[0], frame12Ms: arrivals[11],
    cpuMs: Math.round((Number(user) + Number(system)) * 1000) };
}

for (const input of ['testsrc2=640x480:rate=15', 'testsrc2=640x480:rate=30,format=yuyv422']) {
  const samples = { auto: [], single: [] };
  for (let i = 0; i < pairs; i++) {
    for (const side of i % 2 ? ['single', 'auto'] : ['auto', 'single']) {
      samples[side].push(await run(input, side === 'single'));
    }
    assert.equal(samples.auto[i].sha256, samples.single[i].sha256);
  }
  const median = key => [samples.auto, samples.single].map(side => stats(side.map(s => s[key])).median);
  console.log(JSON.stringify({ ffmpeg, node: process.version, arch: process.arch, input,
    firstMs: median('firstMs'), frame12Ms: median('frame12Ms'), cpuMs: median('cpuMs'), samples }));
}
