import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { tracePerformance } from '../lib/trace.js';

test('performance tracing reports only numeric deltas and stops with the stream', async () => {
  const calls = [], events = [];
  let resolve;
  const client = { async send(method) {
    calls.push(method);
    if (method === 'Performance.getMetrics') {
      return new Promise(ok => { resolve = ok; });
    }
  } };
  const stop = tracePerformance(client, (...event) => events.push(event), 1);
  const next = async (time, task) => {
    for (let i = 0; !resolve && i < 100; i++) await new Promise(ok => setTimeout(ok, 2));
    const reply = resolve;
    resolve = null;
    const data = { Timestamp: time, TaskDuration: task, ScriptDuration: task / 2,
      LayoutDuration: 1, RecalcStyleDuration: 2, JSHeapUsedSize: 1024, Nodes: 12, unknown: 'private' };
    reply({ metrics: Object.entries(data).map(([name, value]) => ({ name, value })) });
    await turn();
  };
  try {
    await next(1, 2);
    await next(2, 0);
    await next(3, 0.25);
    assert.deepEqual(events, [['page-performance', {
      intervalMs: 1000, taskMs: 250, layoutMs: 0, styleMs: 0, scriptMs: 125, heapBytes: 1024, nodes: 12,
    }]]);
  } finally { stop(); }
  assert.deepEqual(calls, ['Performance.enable', ...Array(3).fill('Performance.getMetrics'), 'Performance.disable']);
});

test('stopping a trace during startup cannot enable a late sampler', async () => {
  const calls = [];
  const stop = tracePerformance({ async send(method) { calls.push(method); } });
  stop();
  await turn();
  assert.deepEqual(calls, ['Performance.enable', 'Performance.disable']);
});
