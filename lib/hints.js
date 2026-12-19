// Vimium-style hint mode
// Alt+F shows labels on clickable/focusable elements, select by typing the label

import { diagnostic } from './terminal-text.js';
import { dispatchClick } from './click.js';

const HINT_CHARS = ['a', 's', 'd', 'f', 'j', 'k', 'l'];
export const isHintBackspace = text => text === '\x7f' || text === '\x08';
export const isHintLabel = text => !!text && [...text.toLowerCase()].every(ch => HINT_CHARS.includes(ch));
const MAX_HINTS = 300;

// Collect elements + generate labels + inject overlay in a single evaluate call
function makeCollectAndOverlayScript(hintChars, maxHints) {
  return `(() => {
  try {
    const old = document.getElementById('__casty_hints');
    if (old) old.remove();
    for (const el of document.querySelectorAll('[data-casty-hint-id]')) {
      el.removeAttribute('data-casty-hint-id');
    }

    const CLICKABLE = 'a, button, [role="button"], [onclick], summary, [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], label[for], [tabindex]';
    const FOCUSABLE = 'input, textarea, select, [contenteditable]';
    const all = document.querySelectorAll(CLICKABLE + ', ' + FOCUSABLE);

    const elems = [], elements = [];
    for (const el of all) {
      if (elems.length >= ${maxHints}) break;
      // Cheap viewport test first: pages can have thousands of links
      const box = el.getBoundingClientRect();
      if ((box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth)
          && (box.width || box.height || !el.firstElementChild)) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden'
          || style.pointerEvents === 'none' || Number(style.opacity) === 0) continue;

      // getClientRects handles wrapped links better than one large bounding
      // box whose centre may be whitespace or belong to another element.
      const rects = [...el.getClientRects()];
      if (!rects.length && el.firstElementChild) rects.push(...el.firstElementChild.getClientRects());
      let point = null;
      for (const rect of rects) {
        const left = Math.max(0, rect.left);
        const top = Math.max(0, rect.top);
        const right = Math.min(innerWidth, rect.right);
        const bottom = Math.min(innerHeight, rect.bottom);
        if (right <= left || bottom <= top) continue;
        const cx = Math.round((left + right) / 2);
        const cy = Math.round((top + bottom) / 2);
        const hit = document.elementFromPoint(cx, cy);
        if (hit === el || el.contains(hit)) {
          point = { x: Math.round(left), y: Math.round(top), cx, cy };
          break;
        }
      }
      if (!point) continue;

      const isFocusable = el.matches('input, textarea, select, [contenteditable]');
      const id = String(elems.length);
      elements.push(el);
      elems.push({
        id,
        ...point,
        type: isFocusable ? 'focus' : 'click',
      });
    }

    elements.forEach((el, i) => el.setAttribute('data-casty-hint-id', i));
    if (elems.length === 0) return JSON.stringify([]);

    // Prefix-free labels, as short as possible: expand the earliest labels
    // one letter at a time until there are enough (50 targets: 48 two-letter
    // and 2 three-letter labels instead of 50 three-letter ones)
    const chars = ${JSON.stringify(hintChars)};
    const pool = [''];
    let next = 0;
    while (pool.length - next < elems.length || pool.length === 1) {
      const prefix = pool[next++];
      for (const c of chars) pool.push(prefix + c);
    }
    const labels = pool.slice(next, next + elems.length);

    // Inject overlay
    const container = document.createElement('div');
    container.id = '__casty_hints';
    container.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
    for (let i = 0; i < elems.length; i++) {
      const h = elems[i];
      h.label = labels[i];
      const span = document.createElement('span');
      span.textContent = labels[i].toUpperCase();
      span.dataset.label = labels[i];
      span.style.cssText = 'position:fixed;background:#FFEE00;color:#000;font:bold 12px monospace;border:1px solid #C38A00;border-radius:3px;padding:0 2px;z-index:2147483647;pointer-events:none;line-height:1.4;'
        + 'left:' + h.x + 'px;top:' + h.y + 'px;';
      container.appendChild(span);
    }
    document.documentElement.appendChild(container);

    return JSON.stringify(elems);
  } catch (e) {
    return JSON.stringify([]);
  }
})()`;
}

const COLLECT_OVERLAY_SCRIPT = makeCollectAndOverlayScript(HINT_CHARS, MAX_HINTS);

// Dim non-matching labels
function makeDimScript(buffer) {
  return `(() => {
    const c = document.getElementById('__casty_hints');
    if (!c) return;
    const prefix = ${JSON.stringify(buffer)};
    for (const span of c.children) {
      const label = span.dataset.label;
      span.style.opacity = label.startsWith(prefix) ? '1' : '0.2';
    }
  })()`;
}

const CLEANUP_HINTS_SCRIPT = `(() => {
  const overlay = document.getElementById('__casty_hints');
  if (overlay) overlay.remove();
  for (const el of document.querySelectorAll('[data-casty-hint-id]')) {
    el.removeAttribute('data-casty-hint-id');
  }
})()`;

// Re-resolve the selected element after the overlay is gone. Wait for a
// stable, unobscured point so animations and late layout do not leave us
// clicking the coordinates captured when hint mode began.
function makeResolveHintScript(id, focus) {
  const safeId = String(id);
  if (!/^\d+$/.test(safeId)) throw new Error('invalid hint id');
  return `(async () => {
    const deadline = performance.now() + 2000;
    let previous = null;
    const el = document.querySelector('[data-casty-hint-id="${safeId}"]');
    ${CLEANUP_HINTS_SCRIPT};
    for (;;) {
      if (!el?.isConnected) throw new Error('hint target disappeared');
      const style = getComputedStyle(el);
      if (style.display !== 'none' && style.visibility !== 'hidden'
          && style.pointerEvents !== 'none' && Number(style.opacity) !== 0) {
        const rects = [...el.getClientRects()];
        if (!rects.length && el.firstElementChild) rects.push(...el.firstElementChild.getClientRects());
        for (const rect of rects) {
          const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
          const right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom);
          if (right <= left || bottom <= top) continue;
          const x = (left + right) / 2, y = (top + bottom) / 2;
          const hit = document.elementFromPoint(x, y);
          if (hit !== el && !el.contains(hit)) continue;
          const stable = previous && Math.abs(previous.x - x) <= 1 && Math.abs(previous.y - y) <= 1;
          previous = { x, y };
          if (stable) {
            ${focus ? 'el.focus({ preventScroll: true });' : ''}
            return { x, y };
          }
          break;
        }
      }
      if (performance.now() >= deadline) throw new Error('hint target is not actionable');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  })()`;
}

export class HintMode {
  // noteMotion: the overlay changes right after each step, so frames come
  // from the screencast meanwhile (as for typed keys)
  constructor(forceCapture, noteMotion = () => {}) {
    this.active = false;
    this._noteMotion = noteMotion;
    this.buffer = '';
    this._client = null;
    this._generation = 0;
    this._hints = [];
    this._rawForceCapture = forceCapture || (() => {});
  }

  // Ensure frame capture after DOM changes (immediate + delayed retry)
  _forceCapture() {
    this._rawForceCapture();
    clearTimeout(this._captureTimer);
    this._captureTimer = setTimeout(this._rawForceCapture, 200).unref();
  }

  // Finish initialization before accepting the next input chunk.
  async start(client) {
    const generation = ++this._generation;
    this._client = client;
    this.buffer = '';

    // Single evaluate: collect elements + generate labels + inject overlay
    this._noteMotion();
    let hints;
    try {
      const canceled = new Promise(resolve => { this._cancelStart = resolve; });
      const reply = await Promise.race([client.send('Runtime.evaluate', {
        expression: COLLECT_OVERLAY_SCRIPT,
      }), canceled]);
      if (generation !== this._generation) return;
      const parsed = JSON.parse(reply.result.value);
      hints = Array.isArray(parsed) ? parsed.filter(h =>
        h && typeof h === 'object' && /^\d+$/.test(String(h.id)) &&
        typeof h.label === 'string' && h.label.length > 0 &&
        (h.type === undefined || h.type === 'focus' || h.type === 'click')) : [];
    } catch (e) {
      if (generation !== this._generation) return;
      this._client = null;
      diagnostic(`casty: hints failed: ${e.message}`);
      return;
    } finally {
      if (generation === this._generation) this._cancelStart = null;
    }

    if (!hints || hints.length === 0) {
      this._client = null;
      diagnostic('casty: hints: no elements found');
      return;
    }

    diagnostic(`casty: hints: ${hints.length} elements`);
    this._hints = hints;
    this.active = true;
    this._forceCapture();
  }

  // Return any text typed after the selection so it reaches the focused field.
  async handleInput(str) {
    if (!this.active) return str;

    // Escape / Ctrl+C → cancel
    if (str === '\x1b' || str === '\x03') {
      await this.cancel();
      return '';
    }

    // Backspace → remove last buffer char
    if (isHintBackspace(str)) {
      if (this.buffer.length > 0) {
        this.buffer = this.buffer.slice(0, -1);
        await this._updateDim();
      }
      return '';
    }

    // Fast typing delivers several letters in one token: handle each.
    // Split by code point so non-BMP characters (length 2 in UTF-16) do not recurse infinitely.
    const chars = [...str];
    if (chars.length > 1 && !str.startsWith('\x1b')) {
      let consumed = 0;
      for (const c of chars) {
        if (!this.active) break;
        await this.handleInput(c);
        consumed += c.length;
      }
      return str.slice(consumed);
    }

    // Ignore non-hint characters
    const ch = str.toLowerCase();
    if (ch.length !== 1 || !HINT_CHARS.includes(ch)) {
      return '';
    }

    this.buffer += ch;

    // Exact match check
    const exact = this._hints.find(h => h.label === this.buffer);
    if (exact) {
      await this._selectHint(exact);
      return '';
    }

    // Prefix match check
    const partial = this._hints.some(h => h.label.startsWith(this.buffer));
    if (!partial) {
      this.buffer = '';
      await this._updateDim();
      return '';
    }

    // Partial match — dim non-matching labels
    await this._updateDim();
    return '';
  }

  async _updateDim() {
    const generation = this._generation;
    this._noteMotion();
    try {
      await this._client.send('Runtime.evaluate', {
        expression: makeDimScript(this.buffer),
      });
      if (generation === this._generation) this._forceCapture();
    } catch {}
  }

  async _selectHint(hint) {
    const generation = this._generation;
    this._noteMotion();

    try {
      const { result, exceptionDetails } = await this._client.send('Runtime.evaluate', {
        expression: makeResolveHintScript(hint.id, hint.type === 'focus'),
        awaitPromise: true,
        returnByValue: true,
      });
      if (generation !== this._generation) return;
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description
          || exceptionDetails.text || 'hint target evaluation failed');
      }
      const point = result?.value;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new Error('hint target returned no clickable point');
      }
      await dispatchClick(this._client, point.x, point.y);
    } catch (error) {
      if (generation !== this._generation) return;
      diagnostic(`casty: hint click failed: ${error.message}`);
    }

    if (generation === this._generation) {
      this._done();
      this._forceCapture();
    }
  }

  async cancel() {
    if (!this._client) return;
    const generation = ++this._generation;
    this._cancelStart?.();
    this._cancelStart = null;
    const cleanup = this._cleanupHints();
    this._done();
    clearTimeout(this._captureTimer);
    await cleanup;
    if (generation === this._generation) this._rawForceCapture();
  }

  _done() {
    this._client = null;
    this.active = false;
    this.buffer = '';
    this._hints = [];
  }

  async _cleanupHints() {
    try {
      await this._client.send('Runtime.evaluate', {
        expression: CLEANUP_HINTS_SCRIPT,
      });
    } catch {}
  }
}
