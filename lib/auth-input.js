import { characters, padEndByWidth, textWidth } from './urlbar.js';

// Keep the secret outside UrlBar.text, history, completion and clipboard
// writes. The bar only receives a pre-rendered line, even during resize.
export function authInput({ host, protocol }, finish, resetTargets, redraw) {
  let field, blocked, ended = false;
  let username = '', value = [], cursor = 0;
  let offset = 0, pageSize, prefix, visible = [], start = 0;
  function change(next) {
    field = next;
    value = [];
    cursor = 0;
    resetTargets();
  }
  function layout(cols) {
    const http = protocol === 'http:';
    const warning = http ? '[HTTP] ' : '';
    const room = cols - warning.length;
    const pause = room < 14; // "Password > ", a wide glyph and the caret.
    if (pause !== blocked) {
      if (blocked !== undefined) resetTargets();
      blocked = pause;
    }
    if (blocked || ended) return;
    const label = field === 'password' ? 'Password > ' : 'User > ';
    // Reserve eight cells plus the caret independently of the typed length.
    const space = room - label.length - 9;
    const showHost = host.length + 2 <= space;
    field ??= showHost ? 'user' : 'confirm';
    prefix = warning;
    if (field === 'confirm') {
      // URL.host is ASCII. Anchor the page by byte offset across resizes.
      pageSize = Math.min(host.length, room - 4);
      offset = Math.floor(offset / pageSize) * pageSize;
      return;
    }
    if (host.length + (http ? 8 : 10) <= space) prefix = http ? '[Basic HTTP] ' : '[Basic] ';
    if (showHost) prefix += host + '  ';
    prefix += label;
  }
  function line(cols) {
    layout(cols);
    if (ended || blocked) return padEndByWidth(ended ? 'Esc - Authentication ended' : 'Resize or Esc', cols);
    if (field === 'confirm') {
      const part = host.slice(offset, offset + pageSize);
      const text = pageSize === host.length ? host + (prefix.length + host.length + 9 <= cols ? '  [Enter]' : '  ↵')
        : (offset ? '< ' : '  ') + part + (offset + pageSize < host.length ? ' >' : '  ');
      return padEndByWidth(prefix + text, cols);
    }
    const display = field === 'password' ? Array(value.length).fill('*') : value;
    const room = cols - prefix.length;
    // Draw our own caret because frame placements also move the cursor.
    const caret = display[cursor] || ' ';
    let left = room - textWidth(caret);
    start = cursor;
    while (start && textWidth(display[start - 1]) <= left) left -= textWidth(display[--start]);
    let end = cursor + 1;
    while (end < display.length && textWidth(display[end]) <= left) left -= textWidth(display[end++]);
    visible = display.slice(start, end);
    return prefix + display.slice(start, cursor).join('') + '\x1b[7m' + caret + '\x1b[27m' +
      display.slice(cursor + 1, end).join('') + ' '.repeat(left);
  }
  function insert(text) {
    // Bound segmentation work for oversized terminal clipboard replies.
    if (!editable() || text.length > 65536 || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(text) ||
        (field === 'user' && text.includes(':'))) return;
    const before = value.slice(0, cursor).join('') + text;
    const next = before + value.slice(cursor).join('');
    if (next.length > 65536) return;
    value = characters(next);
    cursor = characters(before).length;
    redraw();
  }
  function editable() {
    return !ended && !blocked && (field === 'user' || field === 'password');
  }
  function key(str) {
    if (ended || blocked || !field) return;
    const enter = str === '\r' || str === '\n';
    const left = str === '\x1b[D' || str === '\x1bOD';
    const right = str === '\x1b[C' || str === '\x1bOC';
    if (field === 'confirm') {
      if (left) offset = Math.max(0, offset - pageSize);
      else if ((enter || right) && offset + pageSize < host.length) offset += pageSize;
      else if (enter) change('user');
    } else if (enter) {
      if (field === 'password') return finish({ username, password: value.join('') });
      username = value.join('');
      change('password');
    } else if (left) cursor = Math.max(0, cursor - 1);
    else if (right) cursor = Math.min(value.length, cursor + 1);
    else if (str === '\x7f' || str === '\b') {
      if (cursor) value.splice(--cursor, 1);
    } else if (str === '\x1b[3~') value.splice(cursor, 1);
    else if (str === '\x15') { value = []; cursor = 0; }
    else return insert(str);
    redraw();
  }
  function click(col) {
    if (!editable()) return;
    let x = col - prefix.length - 1;
    cursor = start;
    for (const ch of visible) {
      x -= textWidth(ch);
      if (x < 0) break;
      cursor++;
    }
    redraw();
  }
  function clear() {
    ended = true;
    username = '';
    visible = value = [];
  }
  return { line, insert, key, click, editable, clear };
}
