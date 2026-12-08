import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitFor } from '../scripts/e2e/harness.mjs';
import { watchConfig } from '../lib/watch-config.js';

test('external config edits follow atomic saves, retargeted links and recreated files', async t => {
  const root = mkdtempSync(join(tmpdir(), 'casty-watch-'));
  const config = join(root, 'config.json'), target = join(root, 'dotfiles', 'config');
  mkdirSync(join(root, 'dotfiles'));
  let content;
  const errors = [];
  const close = watchConfig(config, () => {
    try { content = readFileSync(config, 'utf8'); }
    catch (err) { content = err.code; }
  }, err => errors.push(err.message));
  t.after(() => { close(); rmSync(root, { recursive: true, force: true }); });
  const observed = value => waitFor(() => content === value, 3000, 'config change to ' + value);
  writeFileSync(config, 'created'); await observed('created');
  writeFileSync(config, 'edited'); await observed('edited');
  writeFileSync(config + '.tmp', 'atomic'); renameSync(config + '.tmp', config); await observed('atomic');
  symlinkSync('dotfiles/config', config + '.tmp'); renameSync(config + '.tmp', config); await observed('ENOENT');
  writeFileSync(target, 'restored'); await observed('restored');
  writeFileSync(target + '.tmp', 'replaced target'); renameSync(target + '.tmp', target); await observed('replaced target');
  writeFileSync(target + '2', 'retargeted');
  symlinkSync('config2', target + '.link'); renameSync(target + '.link', target); await observed('retargeted');
  writeFileSync(target + '2', 'new edit'); await observed('new edit');
  renameSync(join(root, 'dotfiles'), join(root, 'moved')); await observed('ENOENT');
  symlinkSync('moved', join(root, 'dotfiles')); await observed('new edit');
  writeFileSync(join(root, 'moved', 'config2'), 'through linked directory'); await observed('through linked directory');
  rmSync(config); await observed('ENOENT');
  writeFileSync(config, 'back'); await observed('back');
  assert.deepEqual(errors, []);
});
