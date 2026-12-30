import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { nextCaret, watchCaret } from '../lib/ime.js';

test('the IME measures only the current line up to the selection start', () => {
  class HTMLTextAreaElement {}
  const field = Object.assign(new HTMLTextAreaElement(), {
    clientTop: 0, clientLeft: 0, scrollTop: 0, scrollLeft: 0,
    getBoundingClientRect: () => ({ left: 10, top: 20, right: 600, bottom: 110, height: 90 }),
  });
  let measured;
  const ctx = { measureText(text) { measured = text; return { width: 15 }; } };
  const page = {
    HTMLTextAreaElement, innerWidth: 800, innerHeight: 600,
    document: { activeElement: field, createElement: () => ({ getContext: () => ctx }) },
    getComputedStyle: () => ({ paddingLeft: '0px', paddingTop: '0px', lineHeight: '20px' }),
  };
  function check(before, line, point) {
    measured = undefined;
    field.value = before + '後\n次';
    field.selectionStart = before.length;
    assert.deepEqual([...runInNewContext(`(${nextCaret})(null)`, page)], point);
    assert.equal(measured, line);
  }
  check('', undefined, [10, 30]);
  check('前\n\n', undefined, [10, 70]);
  check('前\n👩‍💻', '👩‍💻', [25, 50]);
  check('前\n' + 'a'.repeat(4097), 'a'.repeat(4096), [25, 50]);
  check('行\n'.repeat(16384) + '末尾', '末尾', [25, 109]);
});

test('a lost caret handle falls back to direct evaluation and is released', async () => {
  let active = true;
  const calls = [];
  const client = { async send(method, params) {
    calls.push(method);
    if (calls.length === 1) return { result: { objectId: 'caret' } };
    if (method === 'Runtime.callFunctionOn') {
      assert.equal(params.objectId, 'caret');
      throw Error('Object no longer available');
    }
    if (method === 'Runtime.evaluate') return { result: { value: [30, 50] } };
  } };
  let point;
  await watchCaret(client, () => active, value => { point = value; active = false; });
  assert.deepEqual(point, [30, 50]);
  assert.deepEqual(calls, ['Runtime.evaluate', 'Runtime.callFunctionOn', 'Runtime.evaluate', 'Runtime.releaseObject']);
});

test('a retired caret watch releases the handle without starting a pending call', async () => {
  let active = true;
  const calls = [];
  await watchCaret({ async send(method, params) {
    calls.push([method, params.objectId]);
    active = false;
    return { result: { objectId: 'old' } };
  } }, () => active, assert.fail);
  assert.deepEqual(calls, [['Runtime.evaluate', undefined], ['Runtime.releaseObject', 'old']]);
});
