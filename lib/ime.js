import { pageWatch } from './page-watch.js';

// Runs in Chrome. Only viewport coordinates cross CDP. Wait for changes
// rather than polling on every frame (including while the caret blinks).
export function nextCaret(previous) {
  let control, anchor, roots;
  let ctx, font, letter = '0px', word = '0px';
  function read() {
    control = anchor = roots = undefined;
    let field = document.activeElement;
    while (field?.shadowRoot?.activeElement) {
      (roots ??= []).push(field.shadowRoot);
      field = field.shadowRoot.activeElement;
    }
    const textarea = field instanceof HTMLTextAreaElement;
    if (textarea || field instanceof HTMLInputElement) control = field;
    if (!field || field.disabled || field.readOnly) return null;
    const editable = field.isContentEditable;
    if (!editable && !textarea && (!control || !/^(text|search|url|tel|email|password)$/.test(field.type))) return null;
    const rect = field.getBoundingClientRect();
    let x = rect.left, y = rect.top + rect.height / 2;
    if (editable) {
      const selection = getSelection();
      if (selection?.rangeCount) {
        const range = selection.getRangeAt(0).cloneRange();
        range.collapse(true);
        const caret = range.getBoundingClientRect();
        if (caret.height) {
          x = caret.left;
          y = caret.top + caret.height / 2;
        }
      }
    } else {
      // Editors can move a one-pixel textarea back on screen by style alone.
      // Keep observing it even when the caret is outside the viewport.
      if (textarea && rect.width === 1 && rect.height === 1) {
        anchor = field;
      }
      if (rect.bottom < 0 || rect.top >= innerHeight || rect.right < 0 || rect.left >= innerWidth) return [-1, -1];
      if (anchor) return x < 0 || rect.top < 0 ? [-1, -1] : [Math.round(x), Math.round(rect.top)];
      // Native controls do not expose a DOM Range for their internal text.
      const style = getComputedStyle(field);
      const left = x + field.clientLeft + parseFloat(style.paddingLeft);
      const end = field.selectionStart ?? field.value.length;
      const text = field.type === 'password' ? '•'.repeat(Math.min(end, 4096)) : field.value.slice(0, end);
      let start = 0;
      if (textarea) {
        const height = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
        const top = rect.top + field.clientTop + parseFloat(style.paddingTop);
        const bottom = rect.bottom - 1;
        const scroll = field.scrollTop;
        y = top + 0.5 * height - scroll;
        for (let i, lines = 0; (i = text.indexOf('\n', start)) >= 0;) {
          start = i + 1;
          y = top + (++lines + 0.5) * height - scroll;
          // Once the row is clamped, only the last line affects the column.
          if (y >= bottom) {
            start = text.lastIndexOf('\n') + 1;
            break;
          }
        }
      }
      x = left - field.scrollLeft;
      if (start < text.length) {
        // Reuse only during this watch. Invalid font assignments keep the old font.
        const nextFont = style.font || style.fontSize + ' ' + style.fontFamily;
        if (nextFont !== font) {
          if (ctx) ctx.font = '10px sans-serif';
          else ctx = document.createElement('canvas').getContext('2d');
          ctx.font = font = nextFont;
        }
        const ls = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
        const ws = style.wordSpacing === 'normal' ? '0px' : style.wordSpacing;
        if (letter !== ls) ctx.letterSpacing = letter = ls;
        if (word !== ws) ctx.wordSpacing = word = ws;
        x += ctx.measureText(text.slice(start, start + 4096)).width;
      }
      x = Math.max(rect.left, Math.min(x, rect.right - 1));
      y = Math.max(rect.top, Math.min(y, rect.bottom - 1));
    }
    return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? [Math.round(x), Math.round(y)] : [-1, -1];
  }

  const changed = point => point?.[0] !== previous?.[0] || point?.[1] !== previous?.[1];
  const point = read();
  if (changed(point)) return point;
  return new Promise(resolve => {
    const events = ['focusin', 'focusout', 'selectionchange', 'input'];
    if (point) events.push('scroll', 'resize');
    let pending;
    function check() {
      pending ??= setTimeout(() => {
        pending = null;
        const next = read();
        if (changed(next)) finish(next);
        else followFocus();
      }, 0);
    }
    function finish(next) {
      clearTimeout(pending);
      observer.disconnect();
      attributes?.disconnect();
      for (const target of targets) unlisten(target);
      window.removeEventListener('pagehide', leave);
      resolve(next);
    }
    const leave = () => finish(false);
    function listen(target) {
      for (const event of events) target.addEventListener(event, check, true);
    }
    function unlisten(target) {
      for (const event of events) target.removeEventListener(event, check, true);
    }
    function attach() {
      window.addEventListener('pagehide', leave, { once: true });
      listen(window);
    }
    // Focus can move between fields without leaving a shadow host. Scroll
    // events inside a shadow root also stop before reaching the window.
    const targets = [window];
    let watched, watchingStyle, attributes;
    function followFocus() {
      if (targets.at(-1) !== (roots?.at(-1) ?? window)) {
        while (targets.length > 1) unlisten(targets.pop());
        for (const root of roots ?? []) {
          targets.push(root);
          listen(root);
        }
      }
      if (watched === control && watchingStyle === anchor) return;
      attributes?.disconnect();
      watched = control;
      watchingStyle = anchor;
      if (control) {
        // Read-only fields can become editable without refocusing. Editors
        // may also reposition a one-pixel field a frame after input.
        attributes ??= new MutationObserver(check);
        const attributeFilter = ['readonly', 'type'];
        if (anchor) attributeFilter.push('style', 'class');
        attributes.observe(control, { attributeFilter });
      }
    }
    followFocus();
    // document.open() removes window listeners but preserves observers.
    // Watch only the document's direct children, including a new root.
    const observer = new MutationObserver(() => { attach(); check(); });
    observer.observe(document, { childList: true });
    attach();
  });
}

export async function watchCaret(client, current, update) {
  try {
    for await (const point of pageWatch(client, current, nextCaret)) {
      if (!current()) return;
      if (point !== null && !(Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) break;
      update(point);
      if (!current()) return;
      await new Promise(resolve => setTimeout(resolve, 32).unref());
    }
  } catch { /* Navigation destroys the execution context. */ }
  if (current()) update(null);
}
