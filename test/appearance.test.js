import test from 'node:test';
import assert from 'node:assert/strict';
import { reportedScheme, backgroundScheme } from '../lib/appearance.js';
import { settingError } from '../lib/pages/validation.js';

test('terminal appearance reports and OSC 11 background precision', () => {
  assert.equal(reportedScheme('\x1b[?997;1n'), 'dark');
  assert.equal(reportedScheme('\x1b[?997;2n'), 'light');
  assert.equal(reportedScheme('\x1b[?997;3n'), null);
  assert.equal(backgroundScheme('\x1b]11;rgb:f/fff/ff\x07'), 'light');
  assert.equal(backgroundScheme('\x1b]11;rgb:0020/0000/0000\x1b\\'), 'dark');
  assert.equal(backgroundScheme('\x1b]11;rgb:f/fff/ff'), null);
  assert.ok(settingError('appearance', 'invalid'));
});
