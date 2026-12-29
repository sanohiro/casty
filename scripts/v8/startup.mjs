// Preload in a disposable profile to measure entry through the first host fork.
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import { writeSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const start = performance.now();
const stdin = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, isTTY: true });
const stdout = Object.assign(new EventEmitter(), {
  columns: 80, rows: 24, isTTY: true,
  write(chunk) {
    if (String(chunk).includes('\x1b[16t')) queueMicrotask(() => stdin.emit('data', '\x1b[6;20;10t\x1b[?1;2c'));
    return true;
  },
});
Object.defineProperty(process, 'stdout', { value: stdout, configurable: true });
Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });
child.fork = module => {
  if (!String(module).endsWith('/lib/window-host.js')) throw new Error('Unexpected child process');
  writeSync(1, JSON.stringify({ ms: performance.now() - start, cpu: process.cpuUsage() }) + '\n');
  process.exit(0);
};
syncBuiltinESMExports();
