import assert from 'node:assert/strict';
import test from 'node:test';
import { frameTimings, stats, traceEvents } from '../scripts/e2e/metrics.mjs';

test('live trace uses event time and ignores incomplete lines', () => {
  assert.deepEqual(traceEvents('{"at":123}\n{"at":'), [{ at: 123 }]);
  assert.deepEqual(traceEvents('{'), []);
});
test('action statistics keep misses separate from slow samples', () => {
  assert.deepEqual(stats([...Array.from({ length: 20 }, (_, i) => 20 - i), null]),
    { median: 10.5, p95: 19, p99: null, max: 20, samples: 20, missed: 1 });
  assert.equal(stats([1, null]).p95, null);
  assert.equal(stats([]).median, null);
  assert.equal(stats(Array.from({ length: 100 }, (_, i) => i + 1)).p99, 99);
});

test('frame timings separate reception, signed offsets, queueing, output gaps and replies', () => {
  const timings = frameTimings([
    { event: 'cast-frame', ageMs: -1 },
    { event: 'cast-frame', offsetMs: 0, intervalMs: 16.5 },
    { event: 'cast-frame', offsetMs: -2 },
    { event: 'cast-frame', intervalMs: 17 },
    { event: 'frame-sent', at: 10, queueMs: 3, prepareMs: 1 },
    { event: 'frame-deferred', at: 12 },
    { event: 'frame-sent', at: 31, queueMs: 9, prepareMs: 5 },
    { event: 'frame-ack', wait: 42 },
  ]);
  assert.equal(timings.intervalMs.median, 21);
  assert.equal(timings.castIntervalMs.median, 16.75);
  assert.equal(timings.castIntervalMs.samples, 2);
  assert.equal(timings.castTimestampOffsetMs.median, -1);
  assert.equal(timings.castTimestampOffsetMs.missed, 1);
  assert.equal(timings.queueMs.median, 6);
  assert.equal(timings.prepareMs.median, 3);
  assert.equal(timings.ackMs.median, 42);
});
