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
