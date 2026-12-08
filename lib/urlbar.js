import { stripControls } from './terminal-text.js';
export { stripControls };
// Address bar / search bar (always visible)
// Line 1 of the terminal always shows the current URL
// Alt+L to enter edit mode → Enter to navigate, Escape to cancel

import { showCursor, hideCursor } from './kitty.js';
import { loadConfig } from './config.js';
import { searchBookmarks } from './bookmarks.js';

function isLocalAddress(str) {
  return /^(?:localhost|127(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]|$)/i.test(str)
    || /^\[::1\](?::\d+)?(?:[/?#]|$)/i.test(str);
}

// Schemes that are usable without "//" (anything else needs "scheme://")
const OPAQUE_SCHEMES = /^(?:about|mailto|view-source|blob):\S*$/i;

export function toURL(input) {
  if (isLocalAddress(input)) return 'http://' + input;
  // Private-network IPv4 and bare host:port (e.g. "nas:5000") are plain HTTP.
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/?#]|$)/.test(input)) return 'http://' + input;
  if (/^[a-z0-9-]+:\d+(?:[/?#]|$)/i.test(input)) return 'http://' + input;
  // Check host:port before schemes: a dotted hostname is also a valid scheme token.
  if (/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}(?::\d+)?(?:[/?#]|$)/.test(input)) return 'https://' + input;
  // "note: something" is a search, not a URL
  // file: and data: URLs may legitimately contain spaces
  if (/^(?:file|data):/i.test(input)) return input;
  if (/^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(input) || OPAQUE_SCHEMES.test(input)) return input;

  // /b [query] → bookmark search
  const bm = input.match(/^\/b(?:\s+(.+))?$/);
  if (bm) {
    if (!bm[1]) return 'casty://bookmarks';
    const results = searchBookmarks(bm[1]);
    if (results.length > 0) return results[0].url;
    return null; // No match
  }

  const config = loadConfig();
  return config.searchUrl + encodeURIComponent(input);
}

// Display width per code point (UAX #11 wide = 2, zero-width = 0), as
// terminals draw it. Emoji with default emoji presentation are wide.
const WIDE = [
  [0x1100, 0x115F], [0x231A, 0x231B], [0x2329, 0x232A], [0x23E9, 0x23EC], [0x23F0, 0x23F0],
  [0x23F3, 0x23F3], [0x25FD, 0x25FE], [0x2614, 0x2615], [0x2648, 0x2653], [0x267F, 0x267F],
  [0x2693, 0x2693], [0x26A1, 0x26A1], [0x26AA, 0x26AB], [0x26BD, 0x26BE], [0x26C4, 0x26C5],
  [0x26CE, 0x26CE], [0x26D4, 0x26D4], [0x26EA, 0x26EA], [0x26F2, 0x26F3], [0x26F5, 0x26F5],
  [0x26FA, 0x26FA], [0x26FD, 0x26FD], [0x2705, 0x2705], [0x270A, 0x270B], [0x2728, 0x2728],
  [0x274C, 0x274C], [0x274E, 0x274E], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797],
  [0x27B0, 0x27B0], [0x27BF, 0x27BF], [0x2B1B, 0x2B1C], [0x2B50, 0x2B50], [0x2B55, 0x2B55],
  [0x2E80, 0x303E], [0x3040, 0x33BF], [0x3400, 0x4DBF], [0x4E00, 0xA4CF], [0xAC00, 0xD7FF],
  [0xF900, 0xFAFF], [0xFE30, 0xFE6F], [0xFF01, 0xFF60], [0xFFE0, 0xFFE6],
  [0x1F004, 0x1F004], [0x1F0CF, 0x1F0CF], [0x1F18E, 0x1F18E], [0x1F191, 0x1F19A],
  [0x1F200, 0x1F202], [0x1F210, 0x1F23B], [0x1F240, 0x1F248], [0x1F250, 0x1F251],
  [0x1F260, 0x1F265], [0x1F300, 0x1F320], [0x1F32D, 0x1F335], [0x1F337, 0x1F37C],
  [0x1F37E, 0x1F393], [0x1F3A0, 0x1F3CA], [0x1F3CF, 0x1F3D3], [0x1F3E0, 0x1F3F0],
  [0x1F3F4, 0x1F3F4], [0x1F3F8, 0x1F43E], [0x1F440, 0x1F440], [0x1F442, 0x1F4FC],
  [0x1F4FF, 0x1F53D], [0x1F54B, 0x1F54E], [0x1F550, 0x1F567], [0x1F57A, 0x1F57A],
  [0x1F595, 0x1F596], [0x1F5A4, 0x1F5A4], [0x1F5FB, 0x1F64F], [0x1F680, 0x1F6C5],
  [0x1F6CC, 0x1F6CC], [0x1F6D0, 0x1F6D2], [0x1F6D5, 0x1F6D7], [0x1F6DC, 0x1F6DF],
  [0x1F6EB, 0x1F6EC], [0x1F6F4, 0x1F6FC], [0x1F7E0, 0x1F7EB], [0x1F7F0, 0x1F7F0],
  [0x1F90C, 0x1F93A], [0x1F93C, 0x1F945], [0x1F947, 0x1F9FF], [0x1FA70, 0x1FAFF],
  [0x20000, 0x2FFFD], [0x30000, 0x3FFFD],
];
const ZERO = [
  [0x0300, 0x036F], [0x200B, 0x200F], [0x20D0, 0x20FF], [0xFE00, 0xFE0F], [0xE0100, 0xE01EF],
];
const inRanges = (cp, ranges) => ranges.some(([a, b]) => cp >= a && cp <= b);
export function charWidth(cp) {
  if (cp < 0x300) return 1;
  if (inRanges(cp, ZERO)) return 0;
  return inRanges(cp, WIDE) ? 2 : 1;
}

// Truncate and pad by display width without splitting wide characters.
export function padEndByWidth(str, totalW) {
  let text = '', width = 0;
  for (const ch of str) {
    const cw = charWidth(ch.codePointAt(0));
    if (width + cw > totalW) break;
    text += ch;
    width += cw;
  }
  return text + ' '.repeat(Math.max(0, totalW - width));
}

// String offsets for consecutive, non-overlapping pages on the dialog row.
function dialogPageStarts(text, bodyWidth) {
  const starts = [0];
  let offset = 0, used = 0;
  for (const ch of text) {
    const width = charWidth(ch.codePointAt(0));
    if (used && width && used + width > bodyWidth) {
      starts.push(offset);
      used = 0;
    }
    used += width;
    offset += ch.length;
  }
  return starts;
}

// Minimum message space beside the pager, from full to compact action labels.
const DIALOG_LABELS = [
  { alert: '[Enter/Esc] Close  ', ok: '[Enter] OK', gap: '  ', cancel: '[Esc] Cancel  ', body: 8 },
  { alert: '↵/Esc Close ', ok: '↵OK', gap: ' ', cancel: 'Esc:No ', body: 6 },
  { alert: '↵Close ', ok: '↵OK', gap: ' ', cancel: 'Esc× ', body: 4 },
  { alert: 'Close ', ok: 'OK', gap: '/', cancel: 'No ', body: 2 },
].map(layout => ({ ...layout, confirm: layout.ok + layout.gap + layout.cancel }));

const MEDIA_LABELS = [['[F2] Allow', '[Esc] Deny'], ['F2 Yes', 'Esc No'], ['F2', 'Esc']]
  .map(([ok, cancel]) => ({ ok, gap: ' ', confirm: ok + ' ' + cancel + ' ', body: 4 }));

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const HOME_KEYS = new Set(['\x1b[H', '\x1bOH', '\x1b[1~', '\x1b[7~']);
const END_KEYS = new Set(['\x1b[F', '\x1bOF', '\x1b[4~', '\x1b[8~']);
const MENU_ACTIONS = ['back', 'forward', 'reload', 'home'];
const MENU_LABELS = ['Back', 'Forward', 'Reload', 'Home'];

export class UrlBar {
  constructor() {
    this.currentUrl = '';
    this.editing = false;
    this.loading = false;
    this._spinIdx = 0;
    this._status = null;
    this._dialog = null;
    this.menuIndex = -1;
    this.text = '';
    this.cursor = 0;
    this._scrollStart = 0; // Code-point index of the first visible character
    this.selectAll = false; // Select-all state
    this._resolve = null;
    this._dirty = true;     // Needs re-render
    this._spinTimer = null; // Spinner update interval
    this._statusTimer = null;
  }

  get hasDialog() { return !!this._dialog; }

  setHidden(hidden) {
    if (this._dialog?.type === 'prompt' && hidden !== this.hidden) (hidden ? hideCursor : showCursor)();
    this.hidden = hidden;
    if (hidden) {
      clearInterval(this._spinTimer);
      this._spinTimer = null;
    }
  }

  // Update current URL and re-render (if not editing)
  setUrl(url) {
    this.currentUrl = url;
    // A passing message (e.g. "Bookmark not found") must not hide where we went
    if (this._statusTimer) this.clearStatus();
    this._dirty = true;
    if (!this.editing) this.render();
  }

  // Status message (downloads, etc.)
  setStatus(msg) {
    clearTimeout(this._statusTimer);
    this._statusTimer = null;
    this._status = stripControls(msg);
    this._dirty = true;
  }
  clearStatus() {
    clearTimeout(this._statusTimer);
    this._statusTimer = null;
    this._status = null;
    this._dirty = true;
  }
  // Temporary message; a newer status cancels the pending clear
  flash(msg, ms) {
    this.setStatus(msg);
    this._statusTimer = setTimeout(() => this.clearStatus(), ms);
  }

  setDialog(type, message, defaultPrompt = '') {
    if (this._dialog?.type === 'prompt') {
      this.editing = false;
      if (!this.hidden) hideCursor();
    }
    // Page text must fit on one line and never reach the terminal as controls.
    this._dialog = null;
    if (type) {
      this.menuIndex = -1;
      const text = message.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().normalize('NFC');
      let width = 0;
      for (const ch of text) width += charWidth(ch.codePointAt(0));
      this._dialog = { type, text, width, page: 0 };
      if (type === 'prompt') {
        this.editing = this.selectAll = true;
        this.text = stripControls(defaultPrompt);
        this.cursor = [...this.text].length;
        this._scrollStart = 0;
        if (!this.hidden) showCursor();
      }
    }
    this.render();
  }

  setMenu(index) {
    this.menuIndex = index;
    if (this.editing && !this.hidden) (index < 0 ? showCursor : hideCursor)();
    this.render();
  }

  menuKey(str) {
    if (str === '\r' || str === '\n') return MENU_ACTIONS[this.menuIndex];
    const n = MENU_ACTIONS.length;
    if (str === '\x1b[D' || str === '\x1bOD') this.setMenu((this.menuIndex + n - 1) % n);
    else if (str === '\x1b[C' || str === '\x1bOC' || str === '\t') this.setMenu((this.menuIndex + 1) % n);
    else if (str === '\x1b' || str === '\x03') this.setMenu(-1);
    return null;
  }

  _menuItems(cols) {
    const labels = cols >= 29 ? MENU_LABELS : ['←', '→', '↻', '⌂'];
    const pad = cols >= 12 ? ' ' : '';
    let end = 0;
    return labels.map((label, index) => {
      const text = pad + label + pad;
      end += text.length;
      return { text, end, action: MENU_ACTIONS[index] };
    });
  }

  menuAt(col) {
    return this._menuItems(process.stdout.columns || 80).find(item => col > 0 && col <= item.end)?.action;
  }

  _layoutDialog(cols) {
    const dialog = this._dialog;
    if (dialog.cols === cols) return dialog;
    const anchor = dialog.starts?.[dialog.page] ?? 0;
    dialog.cols = cols;
    let digits = 1;
    for (;;) {
      const countWidth = 2 * digits + 2; // "n/N " with room for the largest n
      const layouts = dialog.type === 'media' ? MEDIA_LABELS : DIALOG_LABELS;
      const labels = layouts.find(label =>
        (dialog.type !== 'prompt' || (cols > 8 && label.confirm.length + 3 <= cols)) &&
        label[dialog.type === 'alert' ? 'alert' : 'confirm'].length + Math.min(dialog.width, countWidth + label.body) <= cols);
      dialog.controls = labels;
      const marker = dialog.type === 'alert' ? '!' : '?';
      dialog.label = labels?.[dialog.type === 'alert' ? 'alert' : 'confirm'] ?? (cols >= 1 + Math.min(dialog.width, 2) ? marker : '');
      const room = cols - dialog.label.length;
      dialog.arrows = room >= countWidth + 4 + 4; // "← " and " →", plus two wide characters
      const pagerWidth = dialog.arrows ? countWidth + 4 : room >= countWidth + 2 ? countWidth : 0;
      dialog.starts = dialog.width <= room ? [0] : dialogPageStarts(dialog.text, room - pagerWidth);
      const total = dialog.starts.length;
      // A wider counter can push the total across another power of ten.
      const needed = String(total).length;
      if (pagerWidth && needed > digits) {
        digits = needed;
        continue;
      }
      dialog.pagerWidth = total > 1 ? pagerWidth : 0;
      dialog.bodyWidth = room - dialog.pagerWidth;
      break;
    }
    dialog.page = dialog.starts.findLastIndex(start => start <= anchor);
    return dialog;
  }

  dialogActionAt(col) {
    if (!this._dialog || col < 1) return;
    const { type, label, controls } = this._layoutDialog(process.stdout.columns || 80);
    if (!controls || col > label.trimEnd().length) return;
    if (type === 'alert' || col <= controls.ok.length) return 'accept';
    if (col > controls.ok.length + controls.gap.length) return 'cancel';
  }

  scrollDialog(str) {
    const dialog = this._layoutDialog(process.stdout.columns || 80);
    const last = dialog.starts.length - 1;
    let page = dialog.page;
    if (str === '\x1b[C' || str === '\x1bOC') page = Math.min(last, page + 1);
    else if (str === '\x1b[D' || str === '\x1bOD') page = Math.max(0, page - 1);
    else if (HOME_KEYS.has(str)) page = 0;
    else if (END_KEYS.has(str)) page = last;
    if (page !== dialog.page) {
      dialog.page = page;
      this.render();
    }
  }

  // Render only if content changed (for frame callback)
  renderIfDirty() {
    if (!this._dirty) return;
    this.render();
  }

  // Render on line 1
  render() {
    if (this.hidden) return;
    this._dirty = false;
    this._updateSpinTimer();
    const cols = process.stdout.columns || 80;
    if (!this.editing || this.menuIndex >= 0) {
      process.stdout.write(`\x1b[1;1H${this._displayLine(cols)}\x1b[0m`);
      return;
    }
    const view = this._editView(cols);
    process.stdout.write(`\x1b[1;1H${this._editLine(cols, view)}\x1b[0m\x1b[1;${view.cursorCol}H`);
  }

  // Start/stop spinner timer (100ms interval instead of every frame)
  _updateSpinTimer() {
    if (this.loading && !this._spinTimer) {
      this._spinTimer = setInterval(() => { this._dirty = true; }, 100);
    } else if (!this.loading && this._spinTimer) {
      clearInterval(this._spinTimer);
      this._spinTimer = null;
    }
  }

  _displayLine(cols) {
    const style = '\x1b[38;5;250m\x1b[48;5;236m';
    if (this.menuIndex >= 0) {
      const items = this._menuItems(cols);
      const line = items.map(({ text, end }, i) => {
        const visible = text.slice(0, Math.max(0, cols - end + text.length));
        return i === this.menuIndex ? '\x1b[7m' + visible + '\x1b[27m' : visible;
      }).join('');
      return style + line + ' '.repeat(Math.max(0, cols - items.at(-1).end));
    }
    if (this._dialog) {
      const dialog = this._layoutDialog(cols);
      const text = dialog.text.slice(dialog.starts[dialog.page], dialog.starts[dialog.page + 1]);
      let pager = '';
      if (dialog.pagerWidth) {
        const current = dialog.page + 1, total = dialog.starts.length;
        const left = dialog.arrows && current > 1 ? '← ' : '';
        const right = dialog.arrows && current < total ? ' →' : '';
        pager = `${left}${current}/${total}${right}`.padEnd(dialog.pagerWidth);
      }
      return style + dialog.label + pager + padEndByWidth(text, dialog.bodyWidth);
    }
    let prefix;
    if (this.loading) {
      prefix = ' ' + SPINNER[this._spinIdx++ % SPINNER.length] + ' ';
    } else {
      prefix = '   ';
    }
    const content = this._status || stripControls(this.currentUrl);
    const full = prefix + (this.mediaActivity || '') + content;
    return style + padEndByWidth(full, cols);
  }

  // Keep scrolling on character boundaries and share geometry with mouse input.
  _editView(cols) {
    let prefix = ' > '.slice(0, Math.max(0, cols - 1));
    let prefixWidth = prefix.length;
    if (this._dialog?.type === 'prompt' && cols > 8) {
      const { label, text } = this._layoutDialog(cols);
      const room = Math.max(0, Math.min(Math.floor(cols / 3), cols - label.length - 5));
      const question = padEndByWidth(text, room).trimEnd();
      prefix = label.length + 3 <= cols ? label + question + '> ' : '> ';
      prefixWidth = [...prefix].reduce((width, ch) => width + charWidth(ch.codePointAt(0)), 0);
    }
    const maxW = cols - prefixWidth;
    const chars = [...this.text];
    const offsets = [0];
    for (const ch of chars) offsets.push(offsets.at(-1) + charWidth(ch.codePointAt(0)));

    let start = Math.min(this._scrollStart, this.cursor);
    // Reveal more text after deletion or enlargement, leaving room for the cursor.
    while (start > 0 && offsets.at(-1) - offsets[start - 1] < maxW) start--;
    const cursorWidth = this.cursor < chars.length ? offsets[this.cursor + 1] - offsets[this.cursor] : 1;
    while (start < this.cursor && offsets[this.cursor] - offsets[start] > Math.max(0, maxW - cursorWidth)) start++;
    this._scrollStart = start;

    let end = start;
    while (end < chars.length && offsets[end + 1] - offsets[start] <= maxW) end++;
    return {
      prefix, prefixWidth, start, display: chars.slice(start, end).join(''),
      width: offsets[end] - offsets[start],
      cursorCol: prefixWidth + offsets[this.cursor] - offsets[start] + 1,
    };
  }

  _editLine(cols, { prefix, prefixWidth, display, width } = this._editView(cols)) {
    const pad = ' '.repeat(cols - prefixWidth - width);
    if (this.selectAll) {
      return `\x1b[48;5;24m\x1b[97m${prefix}\x1b[7m${display}\x1b[27m${pad}`;
    }
    return `\x1b[97m\x1b[48;5;24m${prefix}${display}${pad}`;
  }

  // col is a 1-based terminal column; either half of a wide character selects it.
  handleClick(col) {
    if (!this.editing) return;
    const cols = process.stdout.columns || 80;
    const { prefixWidth, start, display } = this._editView(cols);
    const target = Math.max(0, Math.min(cols, col) - prefixWidth - 1);
    this.cursor = start;
    let width = 0;
    for (const ch of display) {
      const cw = charWidth(ch.codePointAt(0));
      if (width + cw > target) break;
      width += cw;
      this.cursor++;
    }
    this._deselect();
    this.render();
  }

  // Start editing mode (returns URL via Promise)
  startEditing() {
    this.editing = true;
    this.selectAll = true;
    this.text = stripControls(this.currentUrl);
    this.cursor = [...this.text].length;
    this._scrollStart = 0;
    showCursor();
    this.render();
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    this._resolve = resolve;
    return promise;
  }

  cancelEditing() {
    if (this.editing) this._finishEditing(null);
  }

  // End editing mode
  _finishEditing(result) {
    this.editing = false;
    hideCursor();

    let url = null;
    try {
      if (result) {
        url = toURL(result);
        if (url === null) this.flash('Bookmark not found', 2000);
      }
    } catch (err) {
      url = null;
      this.flash(`Error: ${err.message}`, 3000);
    } finally {
      // Always resolve: the caller resumes rendering only after this
      this.render();
      if (this._resolve) {
        this._resolve(url);
        this._resolve = null;
      }
    }
  }

  // Clear selection
  _deselect() { this.selectAll = false; }

  // If selected, replace all on input/delete
  _clearIfSelected() {
    if (this.selectAll) {
      this.text = '';
      this.cursor = 0;
      this.selectAll = false;
    }
  }

  // Insert text (for paste)
  insertText(str) {
    if (!this.editing) return;
    str = stripControls(str);
    if (this._dialog?.type !== 'prompt') str = str.trim();
    this._clearIfSelected();
    const chars = [...this.text];
    const input = [...str];
    this.text = chars.slice(0, this.cursor).join('') + str + chars.slice(this.cursor).join('');
    this.cursor += input.length;
    this.render();
  }

  // Handle key input during editing (returns true if consumed)
  handleInput(str) {
    if (!this.editing) return false;

    // Enter → confirm
    if (str === '\r' || str === '\n') {
      this._finishEditing(this.text.trim() || null);
      return true;
    }

    // Escape → cancel
    if (str === '\x1b') {
      this._finishEditing(null);
      return true;
    }

    // Ctrl+C → cancel
    if (str === '\x03') {
      this._finishEditing(null);
      return true;
    }

    // Ctrl+U → clear all
    if (str === '\x15') {
      this.text = '';
      this.cursor = 0;
      this._deselect();
      this.render();
      return true;
    }

    // Ctrl+A → select all
    if (str === '\x01') {
      this.selectAll = true;
      this.cursor = [...this.text].length;
      this.render();
      return true;
    }

    // Ctrl+E → move to end
    if (str === '\x05') {
      this._deselect();
      this.cursor = [...this.text].length;
      this.render();
      return true;
    }

    // Ctrl+W → delete word
    if (str === '\x17') {
      this._clearIfSelected();
      const chars = [...this.text];
      const before = chars.slice(0, this.cursor).join('');
      const after = chars.slice(this.cursor).join('');
      const trimmed = before.replace(/\S+\s*$/, '');
      this.text = trimmed + after;
      this.cursor = [...trimmed].length;
      this.render();
      return true;
    }

    // Backspace
    if (str === '\x7f' || str === '\x08') {
      if (this.selectAll) {
        this._clearIfSelected();
      } else if (this.cursor > 0) {
        const chars = [...this.text];
        chars.splice(this.cursor - 1, 1);
        this.text = chars.join('');
        this.cursor--;
      }
      this.render();
      return true;
    }

    // Delete
    if (str === '\x1b[3~') {
      if (this.selectAll) {
        this._clearIfSelected();
      } else if (this.cursor < [...this.text].length) {
        const chars = [...this.text];
        chars.splice(this.cursor, 1);
        this.text = chars.join('');
      }
      this.render();
      return true;
    }

    // Left arrow → deselect and move to start
    if (str === '\x1b[D' || str === '\x1bOD') {
      if (this.selectAll) { this.cursor = 0; this._deselect(); }
      else if (this.cursor > 0) this.cursor--;
      this.render();
      return true;
    }

    // Right arrow → deselect and move to end
    if (str === '\x1b[C' || str === '\x1bOC') {
      if (this.selectAll) { this._deselect(); }
      else if (this.cursor < [...this.text].length) this.cursor++;
      this.render();
      return true;
    }

    // Home
    if (HOME_KEYS.has(str)) {
      this._deselect();
      this.cursor = 0;
      this.render();
      return true;
    }

    // End
    if (END_KEYS.has(str)) {
      this._deselect();
      this.cursor = [...this.text].length;
      this.render();
      return true;
    }

    // Normal character input → replace all if selected
    if (!str.startsWith('\x1b') && str.charCodeAt(0) >= 32) {
      this._clearIfSelected();
      const chars = [...this.text];
      const input = [...str];
      this.text = chars.slice(0, this.cursor).join('') + str + chars.slice(this.cursor).join('');
      this.cursor += input.length;
      this.render();
      return true;
    }

    return true; // Consume all input while editing
  }
}
