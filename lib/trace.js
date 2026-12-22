// Opt-in mouse diagnostics; never records keyboard input or page contents.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, openSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const mouseTraceFile = process.env.CASTY_TRACE_MOUSE === '1'
  ? join(process.env.CASTY_TRACE_DIR || tmpdir(), `casty-mouse-${process.pid}-${randomBytes(8).toString('hex')}.jsonl`)
  : null;
const started = Date.now();
let traceFd = null;
let traceFailed = false;

function openTrace() {
  if (traceFd !== null || traceFailed || !mouseTraceFile) return traceFd;
  try {
    const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW || 0);
    traceFd = openSync(mouseTraceFile, flags, 0o600);
    process.once('exit', () => {
      if (traceFd !== null) {
        try { closeSync(traceFd); } catch {}
        traceFd = null;
      }
    });
  } catch {
    traceFailed = true;
  }
  return traceFd;
}

export function traceMouse(event, details = {}) {
  if (!mouseTraceFile) return;
  const fd = openTrace();
  if (fd === null) return;
  try {
    const at = Date.now();
    writeSync(fd, JSON.stringify({ at, ms: at - started, event, ...details }) + '\n');
  } catch {}
}

// Start only on the active stream's own page connection. Never include
// page-provided strings in this log. Sample serially, outside the frame path.
export function tracePerformance(client, report = traceMouse, interval = 1000) {
  let timer, previous, stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    client.send('Performance.disable').catch(() => {});
  }
  async function sample() {
    const { metrics } = await client.send('Performance.getMetrics');
    if (stopped) return;
    const m = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    if (previous && m.Timestamp > previous.Timestamp) {
      const delta = key => Math.round((m[key] - previous[key]) * 1000);
      const values = {
        intervalMs: delta('Timestamp'), taskMs: delta('TaskDuration'),
        layoutMs: delta('LayoutDuration'), styleMs: delta('RecalcStyleDuration'),
        scriptMs: delta('ScriptDuration'),
      };
      // A renderer change may reset the cumulative counters.
      if (Object.values(values).every(value => value >= 0)) {
        report('page-performance', { ...values, heapBytes: m.JSHeapUsedSize, nodes: m.Nodes });
      }
    }
    previous = m;
    timer = setTimeout(() => sample().catch(stop), interval).unref();
  }
  client.send('Performance.enable').then(() => { if (!stopped) return sample(); }).catch(stop);
  return stop;
}
