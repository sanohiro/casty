import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { nextCaret } from '../lib/ime.js';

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
});
