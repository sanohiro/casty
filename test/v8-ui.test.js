import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('UI comparisons detect changed text, write boundaries and paste contents of equal size', t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-ui-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  function fixture(name, chunks, paste) {
    const lib = join(dir, name, 'lib');
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, 'urlbar.js'), 'export class UrlBar { setDialog() {} setHidden() {} }');
    writeFileSync(join(lib, 'tabbar.js'), `export class TabBar {
      draw() { for (const chunk of ${JSON.stringify(chunks)}) process.stdout.write(chunk); }
    }`);
    writeFileSync(join(lib, 'terminal-input.js'), `export function setInputReceiver(receiver, active) {
      if (active) process.stdin.on('data', () => receiver.paste(${JSON.stringify(paste)}));
    }`);
    return join(dir, name);
  }
  const base = fixture('base', ['ab', 'c'], 'hello');
  const script = join(import.meta.dirname, '../scripts/v8/compare-ui.mjs');
  const compare = trial => spawnSync(process.execPath, [script, base, trial, '1', '^(tabs/long|paste/short)$'],
    { encoding: 'utf8', env: { ...process.env, CASTY_BENCH_REPEAT: '1' } });
  const same = compare(base);
  assert.equal(same.status, 0, same.stderr);
  assert.equal(JSON.parse(same.stdout).runs.length, 1);
  for (const [trial, expected] of [
    [fixture('text', ['ab', 'd'], 'hello'), /tabs\/long output/],
    [fixture('split', ['a', 'bc'], 'hello'), /tabs\/long output/],
    [fixture('paste', ['ab', 'c'], 'jello'), /paste\/short output/],
  ]) {
    const result = compare(trial);
    assert.equal(result.status, 1);
    assert.match(result.stderr, expected);
  }
});
