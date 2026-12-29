// Vimium-style hint mode
// Alt+F shows labels on clickable/focusable elements, select by typing the label

import { diagnostic } from './terminal-text.js';
import { dispatchClick } from './click.js';

const HINT_CHARS = ['a', 's', 'd', 'f', 'j', 'k', 'l'];
export const isHintBackspace = text => text === '\x7f' || text === '\x08';
export const isHintLabel = text => !!text && [...text.toLowerCase()].every(ch => HINT_CHARS.includes(ch));
const MAX_HINTS = 300;

// Run only when hints are requested. Save references on the overlay so
// nested documents need no attributes or second traversal.
function* hintTargets(selector) {
  const roots = [document];
  for (const root of roots) {
    yield* root.querySelectorAll(selector);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let host; (host = walker.nextNode());) {
      if (host.shadowRoot) roots.push(host.shadowRoot);
      if (host.localName === 'iframe' || host.localName === 'frame') {
        if (host.contentDocument) roots.push(host.contentDocument);
        else if (!host.matches(selector)) yield host;
      }
    }
  }
}

function hintPoint(el) {
  const win = el.ownerDocument.defaultView;
  if (!win) return;
  const box = el.getBoundingClientRect();
  if ((box.bottom <= 0 || box.top >= win.innerHeight || box.right <= 0 || box.left >= win.innerWidth)
      && (box.width || box.height || !el.firstElementChild)) return;
  const style = win.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.pointerEvents === 'none' || Number(style.opacity) === 0) return;
  let rects = el.getClientRects();
  if (!rects.length && el.firstElementChild) rects = el.firstElementChild.getClientRects();
  lines: for (let i = 0; i < rects.length; i++) {
    const rect = rects[i];
    let x = Math.max(0, rect.left), y = Math.max(0, rect.top);
    const right = Math.min(win.innerWidth, rect.right), bottom = Math.min(win.innerHeight, rect.bottom);
    if (right <= x || bottom <= y) continue;
    let cx = (x + right) / 2, cy = (y + bottom) / 2;
    let target = el;
    for (;;) {
      const root = target.getRootNode();
      const hit = root.elementFromPoint(cx, cy);
      if (hit !== target && !target.contains(hit)) continue lines;
      if (root.nodeType === Node.DOCUMENT_FRAGMENT_NODE && root.host) {
        target = root.host;
        continue;
      }
      if (root === document) return { x: Math.round(x), y: Math.round(y), cx, cy };
      const frame = root.defaultView?.frameElement;
      if (!frame?.isConnected || frame.contentDocument !== root || !frame.offsetWidth || !frame.offsetHeight) continue lines;
      const bounds = frame.getBoundingClientRect();
      const sx = bounds.width / frame.offsetWidth, sy = bounds.height / frame.offsetHeight;
      const css = frame.ownerDocument.defaultView.getComputedStyle(frame);
      const dx = bounds.left + (frame.clientLeft + parseFloat(css.paddingLeft)) * sx;
      const dy = bounds.top + (frame.clientTop + parseFloat(css.paddingTop)) * sy;
      x = dx + x * sx;
      y = dy + y * sy;
      cx = dx + cx * sx;
      cy = dy + cy * sy;
      target = frame;
    }
  }
}

const CLEANUP_HINTS_SCRIPT = `(() => {
  const overlay = document.getElementById('__casty_hints');
  if (!overlay) return;
  overlay.remove();
  if (overlay.sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== overlay.sheet);
})()`;

// Collect elements + generate labels + inject overlay in a single evaluate call.
// Selection resolves a fresh point, so keep overlay coordinates in the page.
// Stop on the last accepted target. Pulling one more can traverse the remaining roots.
function makeCollectAndOverlayScript(hintChars, maxHints) {
  return `(() => {
  try {
    ${CLEANUP_HINTS_SCRIPT};
    ${hintTargets}
    ${hintPoint}
    const CLICKABLE = 'a, button, [role="button"], [onclick], summary, [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], label[for], [tabindex]';
    const FOCUSABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false" i])';
    const all = hintTargets(CLICKABLE + ', ' + FOCUSABLE);

    const points = [], elements = [];
    for (const el of all) {
      const point = hintPoint(el);
      if (!point) continue;

      point.type = el.matches('iframe,frame') ? 'frame' : el.matches(FOCUSABLE) ? 'focus' : 'click';
      points.push(point);
      elements.push(el);
      if (points.length >= ${maxHints}) break;
    }

    if (points.length === 0) return JSON.stringify([]);

    // Prefix-free labels, as short as possible: expand the earliest labels
    // one letter at a time until there are enough (50 targets: 48 two-letter
    // and 2 three-letter labels instead of 50 three-letter ones)
    const chars = ${JSON.stringify(hintChars)};
    const pool = [''];
    let next = 0;
    while (pool.length - next < points.length || pool.length === 1) {
      const prefix = pool[next++];
      for (const c of chars) pool.push(prefix + c);
    }
    const labels = pool.slice(next, next + points.length);

    // Inject overlay
    const container = document.createElement('div');
    container.id = '__casty_hints';
    container.targets = elements;
    // Page rules for its own popovers must not restyle the labels.
    container.style.cssText = 'all:initial;display:block;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;'.replaceAll(';', '!important;');
    const shadow = container.attachShadow({ mode: 'open' });
    const labelsSheet = new CSSStyleSheet();
    labelsSheet.replaceSync('span {position:fixed;background:#FFEE00;color:#000;font:bold 12px/1.4 monospace;border:1px solid #C38A00;border-radius:3px;padding:0 2px;pointer-events:none}');
    shadow.adoptedStyleSheets = [labelsSheet];
    const hints = [];
    container.labels = labels;
    container.styles = [];
    const width = innerWidth, height = innerHeight;
    for (let i = 0; i < points.length; i++) {
      const h = points[i];
      hints.push([labels[i], h.type]);
      const span = document.createElement('span');
      span.textContent = labels[i].toUpperCase();
      span.setAttribute('data-label', labels[i]);
      const style = span.style;
      style.left = Math.max(0, Math.min(h.x, width - 8 * labels[i].length - 6)) + 'px';
      style.top = Math.max(0, Math.min(h.y, height - 19)) + 'px';
      container.styles.push(style);
      shadow.appendChild(span);
    }
    document.documentElement.appendChild(container);
    // Only the top layer is above modal dialogs and fullscreen elements.
    try {
      const sheet = container.sheet = new CSSStyleSheet();
      sheet.replaceSync('#__casty_hints::backdrop{display:none!important}');
      document.adoptedStyleSheets.push(sheet);
      container.popover = 'manual';
      container.showPopover();
    } catch { container.removeAttribute('popover'); }

    return JSON.stringify(hints);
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
    const { labels, styles } = c;
    for (let i = 0; i < labels.length; i++) {
      styles[i].opacity = labels[i].startsWith(prefix) ? '1' : '0.2';
    }
  })()`;
}

// Re-resolve the selected element after the overlay is gone. Wait for a
// stable, unobscured point so animations and late layout do not leave us
// clicking the coordinates captured when hint mode began.
function makeResolveHintScript(id, focus) {
  const safeId = String(id);
  if (!/^\d+$/.test(safeId)) throw new Error('invalid hint id');
  return `(async () => {
    const deadline = performance.now() + 2000;
    let previous = null;
    ${hintPoint}
    const el = document.getElementById('__casty_hints')?.targets?.[${safeId}];
    ${CLEANUP_HINTS_SCRIPT};
    for (;;) {
      if (!el?.isConnected) throw new Error('hint target disappeared');
      const point = hintPoint(el);
      if (point && previous && Math.abs(previous.cx - point.cx) <= 1 && Math.abs(previous.cy - point.cy) <= 1) {
        ${focus ? 'el.focus({ preventScroll: true });' : ''}
        return { x: point.cx, y: point.cy };
      }
      previous = point;
      if (performance.now() >= deadline) throw new Error('hint target is not actionable');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  })()`;
}

export class HintMode {
  // noteMotion: the overlay changes right after each step, so frames come
  // from the screencast meanwhile (as for typed keys)
  constructor(forceCapture, noteMotion = () => {}, onClick) {
    this._onClick = onClick;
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
      hints = [];
      if (Array.isArray(parsed)) {
        // The wire index selects the original target even if earlier rows were invalid.
        for (let i = 0; i < parsed.length && i < MAX_HINTS; i++) {
          const row = parsed[i];
          if (!Array.isArray(row) || row.length !== 2) continue;
          const [label, type] = row;
          if (typeof label !== 'string' || !label ||
              (type !== 'click' && type !== 'focus' && type !== 'frame')) continue;
          hints.push({ id: String(i), label, type });
        }
      }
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

    if (str.startsWith('\x1b')) return '';
    let consumed = 0, changed = false;
    for (const c of str) {
      consumed += c.length;
      const ch = c.toLowerCase();
      if (!HINT_CHARS.includes(ch)) continue;
      this.buffer += ch;
      const exact = this._hints.find(h => h.label === this.buffer);
      if (exact) {
        await this._selectHint(exact);
        return str.slice(consumed);
      }
      if (!this._hints.some(h => h.label.startsWith(this.buffer))) this.buffer = '';
      changed = true;
    }
    if (changed) await this._updateDim();
    return '';
  }

  get selecting() { return !!this._cancelSelection; }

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
      const canceled = new Promise(resolve => { this._cancelSelection = resolve; });
      const { result, exceptionDetails } = await Promise.race([canceled, this._client.send('Runtime.evaluate', {
        expression: makeResolveHintScript(hint.id, hint.type === 'focus' || hint.type === 'frame'),
        awaitPromise: true,
        returnByValue: true,
      })]);
      if (generation !== this._generation) return;
      this._cancelSelection = null;
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description
          || exceptionDetails.text || 'hint target evaluation failed');
      }
      const point = result?.value;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new Error('hint target returned no clickable point');
      }
      if (hint.type !== 'frame') {
        await dispatchClick(this._client, point.x, point.y);
        if (generation === this._generation) this._onClick?.();
      }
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
    this._cancelSelection?.({});
    this._cancelStart?.();
    this._cancelStart = null;
    const cleanup = this._cleanupHints();
    this._done();
    clearTimeout(this._captureTimer);
    await cleanup;
    if (generation === this._generation) this._rawForceCapture();
  }

  _done() {
    this._cancelSelection = null;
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
