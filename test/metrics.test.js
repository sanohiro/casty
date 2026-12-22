import assert from 'node:assert/strict';
import test from 'node:test';
import { stats, traceEvents } from '../scripts/e2e/metrics.mjs';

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
