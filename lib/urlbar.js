// Address bar / search bar (always visible)
// Line 1 of the terminal always shows the current URL
// Alt+L to enter edit mode → Enter to navigate, Escape to cancel

import { showCursor, hideCursor, setImeCursor } from './kitty.js';
import { loadConfig } from './config.js';
import { findBookmarkUrl } from './bookmarks.js';
import { completePath, pathCandidates } from './upload.js';
import { stripControls } from './terminal-text.js';
export { stripControls };

const COMMANDS = new Map([
  ['/b', 'Open or search bookmarks'],
  ['/zoom', 'Show or change zoom'],
  ['/reload', 'Reload page'],
  ['/reload!', 'Reload without cache'],
  ['/stop', 'Stop loading'],
  ['/touch', 'Toggle touch input'],
  ['/drop', 'Choose a file drop target'],
  ['/pdf', 'Save PDF'],
  ['/shot', 'Save PNG'],
  ['/mhtml', 'Save page archive'],
  ['/bookmark', 'Bookmark current page'],
]);
const COMMAND_NAMES = [...COMMANDS.keys()];
export const ZOOM_LEVELS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
const ZOOM_OPTIONS = ['+', '-', 'reset', ...ZOOM_LEVELS].map(value => '/zoom ' + value);

// Schemes that are usable without "//" (anything else needs "scheme://")
const OPAQUE_SCHEMES = /^(?:about|mailto|view-source|blob):\S*$/i;

export function toURL(input) {
  // Never send an explicit web address to search, even with pasted spaces.
  if (/^https?:\/\//i.test(input)) {
    if (!URL.canParse(input)) throw new Error('Invalid web address');
    return /\s/.test(input) ? new URL(input).href : input;
  }
  // Infer a scheme only for a recognizable host. Let URL validate IPs, IDNs and ports.
  const host = input.split(/[/?#]/, 1)[0];
  const local = /^(?:localhost|[\w-]+:\d+|\d+(?:\.\d+){3}|\[[\da-f:.]+\])(?::\d+)?$/i.test(host);
  const domain = /^(?:[\p{L}\p{M}\d-]+\.)+(?:[\p{L}\p{M}]{2,}|xn--[a-z\d-]+)(?::\d+)?$/iu.test(host);
  if (local || domain) {
    const url = (local ? 'http://' : 'https://') + input;
    try { new URL(url); return url; } catch {}
  }
  // "note: something" is a search, not a URL
  // file: and data: URLs may legitimately contain spaces
  if (/^(?:file|data):/i.test(input)) return input;
  if (!/^javascript:/i.test(input) && (/^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(input) || OPAQUE_SCHEMES.test(input))) return input;

  // /b [query] → bookmark search
  const bm = input.match(/^\/b(?:\s+(.+))?$/);
  if (bm) {
    if (!bm[1]) return 'casty://bookmarks';
    return findBookmarkUrl(bm[1]);
  }

  const config = loadConfig();
  return config.searchUrl + encodeURIComponent(input);
}

// Display width per code point (UAX #11 wide = 2, zero-width = 0), as
// terminals draw it. Emoji with default emoji presentation are wide.
const WIDE_FLAT = new Int32Array([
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
].flat());
function inWide(cp) {
  let lo = 0, hi = WIDE_FLAT.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const base = mid * 2;
    if (cp < WIDE_FLAT[base]) hi = mid - 1;
    else if (cp > WIDE_FLAT[base + 1]) lo = mid + 1;
    else return true;
  }
  return false;
}
export function charWidth(cp) {
  if (cp < 0x7f) return cp < 32 ? 0 : 1;
  if (cp < 0xa0 || (cp >= 0x1160 && cp <= 0x11ff) || /[\p{Mn}\p{Me}\p{Cf}]/u.test(String.fromCodePoint(cp))) return 0;
  return inWide(cp) ? 2 : 1;
}

const MAX_CACHED_EDIT = 4096;
const NON_ASCII = /[^\x00-\x7f]/;
// Only for whole strings of printable ASCII, ellipses and these CJK
// ranges. Each UTF-16 unit is one grapheme of width one or two.
const NON_SIMPLE = /[^\x20-\x7e\u2026\u3000-\u3002\u3041-\u3096\u30a1-\u30ff\u4e00-\u9fff\uff01-\uff5e]/;
const unitWidth = code => code < 0x3000 ? 1 : 2;
const singleUnits = text => !NON_ASCII.test(text) || !NON_SIMPLE.test(text);
let _segmenter = null;
function getSegmenter() {
  return _segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
}
function characterCount(text) {
  if (singleUnits(text)) return text.length;
  const { start, end } = unicodeSpan(text);
  let count = start + text.length - end;
  for (const _ of getSegmenter().segment(text.slice(start, end))) count++;
  return count;
}
export function characters(text) {
  if (!NON_ASCII.test(text)) return text.split('');
  const { start, end } = unicodeSpan(text);
  const chars = [];
  for (let i = 0; i < start; i++) chars.push(text[i]);
  for (const { segment } of getSegmenter().segment(text.slice(start, end))) chars.push(segment);
  for (let i = end; i < text.length; i++) chars.push(text[i]);
  return chars;
}

const WIDE_GRAPHEME = /[\uFE0F\u20E3]|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}.*[\u200D\p{Emoji_Modifier}]/u;
function cellWidth(ch) {
  if (ch.length > 1 && WIDE_GRAPHEME.test(ch)) return 2;
  return charWidth(ch.codePointAt(0));
}

function editMetrics(text, cursor, maxW) {
  const offsets = [0];
  if (!NON_SIMPLE.test(text)) {
    // Every unit takes at least one cell. For an uncached paste, only
    // characters within maxW of the cursor can affect the visible row.
    let chars = text, base = 0;
    if (text.length > MAX_CACHED_EDIT) {
      cursor = Math.min(cursor, text.length);
      base = Math.max(0, cursor - maxW);
      chars = text.slice(base, cursor + maxW);
    }
    for (let i = 0; i < chars.length; i++) offsets.push(offsets[i] + unitWidth(chars.charCodeAt(i)));
    return { text, chars, offsets, base, count: text.length, sanitized: false };
  }

  const chars = characters(text);
  const sanitized = stripControls(text) !== text;
  for (let i = 0; i < chars.length; i++) {
    // Preserve the original grapheme count even when replacing controls.
    if (sanitized) chars[i] = stripControls(chars[i]).replace(/ {2,}/g, ' ');
    offsets.push(offsets[i] + cellWidth(chars[i]));
  }
  return { text, chars, offsets, base: 0, count: chars.length, sanitized };
}

// Keep a neighbor at either edge for graphemes spanning the ASCII boundary.
function unicodeSpan(text) {
  const start = Math.max(0, text.search(/[^\x20-\x7e]/) - 1);
  let end = text.length;
  while (end > start) {
    const code = text.charCodeAt(end - 1);
    if (code < 32 || code > 126) break;
    end--;
  }
  return { start, end: Math.min(end + 1, text.length) };
}

export function textWidth(text) {
  return measureWidth(text, Infinity);
}

function measureWidth(text, limit) {
  if (!NON_ASCII.test(text)) return text.length;
  const { start, end } = unicodeSpan(text);
  let width = start + text.length - end;
  if (width > limit) return width;
  for (const { segment } of getSegmenter().segment(text.slice(start, end))) {
    width += cellWidth(segment);
    if (width > limit) break;
  }
  return width;
}

// Truncate and pad by display width without splitting wide characters.
export function padEndByWidth(str, totalW, ellipsis = false) {
  if (totalW <= 0) return '';
  if (!NON_ASCII.test(str)) {
    if (str.length > totalW)
      str = ellipsis ? str.slice(0, totalW - 1).trimEnd() + '…' : str.slice(0, totalW);
    return str.padEnd(totalW);
  }
  // Remember where an ellipsis would fit, but only use it on overflow.
  let width = 0, cut = 0, cutWidth = 0, index = 0;
  const simple = !NON_SIMPLE.test(str);
  for (const part of simple ? str : getSegmenter().segment(str)) {
    const segment = simple ? part : part.segment;
    const next = width + (simple ? unitWidth(segment.charCodeAt(0)) : cellWidth(segment));
    if (next > totalW) {
      if (ellipsis) {
        const label = str.slice(0, cut).trimEnd();
        if (!/[^\x20-\x7e]/.test(label)) return (label + '…').padEnd(totalW);
        // A break before a control can disappear when replaced with an ellipsis.
        if (label.length === cut && cutWidth + 1 <= totalW && !/^[\p{C}\p{Zl}\p{Zp}]/u.test(str.slice(cut)))
          return label + '…' + ' '.repeat(totalW - cutWidth - 1);
        return padEndByWidth(label + '…', totalW);
      }
      return str.slice(0, index) + ' '.repeat(totalW - width);
    }
    width = next;
    index += segment.length;
    if (ellipsis && totalW > 1 && width < totalW) {
      cut = index;
      cutWidth = width;
    }
  }
  return str + ' '.repeat(totalW - width);
}

// String offsets for consecutive, non-overlapping pages on the dialog row.
function dialogPageStarts(text, bodyWidth) {
  const starts = [0];
  // Dialog text is sanitized. Skip whole pages of printable ASCII.
  const step = Math.max(1, bodyWidth);
  if (!NON_ASCII.test(text)) {
    for (let i = step; i < text.length; i += step) starts.push(i);
    return starts;
  }
  const { start, end } = unicodeSpan(text);
  for (let i = step; i < start; i += step) starts.push(i);
  let used = start - starts.at(-1);
  for (const { segment, index } of getSegmenter().segment(text.slice(start, end))) {
    const width = cellWidth(segment);
    if (used && width && used + width > bodyWidth) {
      starts.push(start + index);
      used = 0;
    }
    used += width;
  }
  const remaining = Math.max(0, step - used);
  for (let i = end + remaining; i < text.length; i += step) starts.push(i);
  return starts;
}

// Minimum message space beside the pager, from full to compact action labels.
const DIALOG_LABELS = [
  { alert: '[Enter/Esc]  ', ok: '[Enter]', gap: ' ', cancel: '[Esc]  ', body: 8 },
  { alert: '[Esc] ', ok: '↵', gap: ' ', cancel: 'Esc ', body: 4 },
  { alert: 'Esc ', ok: '↵', gap: ' ', cancel: 'Esc ', body: 2 },
].map(layout => ({ ...layout, confirm: layout.ok + layout.gap + layout.cancel }));

const MEDIA_LABELS = [['[F2] Allow', '[Esc] Deny'], ['F2 Yes', 'Esc No'], ['F2', 'Esc']]
  .map(([ok, cancel]) => ({ ok, gap: ' ', confirm: ok + ' ' + cancel + ' ', body: 4 }));

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const HOME_KEYS = new Set(['\x1b[H', '\x1bOH', '\x1b[1~', '\x1b[7~']);
const END_KEYS = new Set(['\x1b[F', '\x1bOF', '\x1b[4~', '\x1b[8~']);
const MENU_ACTIONS = ['back', 'forward', 'reload', 'home'];
const MENU_LABELS = ['Back', 'Forward', 'Reload', 'Home'];
// Page text must fit on one line and never reach the terminal as controls.
const dialogText = message => message.replace(/(?!\u200d)[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().normalize('NFC');
let lastSearch = ''; // Shared by the window's tabs, recalled by Ctrl+S on an empty search

// One terminal window shares a bounded list across its tabs. Never persist it.
export class AddressHistory {
  #entries = [];

  visit(address) {
    if (!/^https?:\/\//i.test(address) || address.length > 8192) return;
    let url;
    try { url = new URL(address); } catch { return; }
    if (url.username || url.password) return;
    const { origin, pathname } = url;
    const href = origin + pathname;
    if (href.length > 2048 || this.#entries[0]?.href === href) return;
    const index = this.#entries.findIndex(entry => entry.href === href);
    if (index >= 0) this.#entries.splice(index, 1);
    this.#entries.unshift({ origin, href });
    if (this.#entries.length > 100) this.#entries.pop();
  }

  // Settings only needs the origin. Preserve recency across duplicate paths.
  origins() {
    return [...new Set(this.#entries.map(entry => entry.origin))];
  }

  suggest(text) {
    if (text.length < 2 || text.length > 2048 || /[\s?#@]/.test(text)) return;
    const scheme = /^https?:\/\//i.exec(text)?.[0] ?? '';
    const rest = text.slice(scheme.length);
    // Wait for a path prefix before revealing any part of a visited path.
    if (!rest || rest.startsWith('/') || rest.endsWith('/')) return;
    const slash = rest.indexOf('/');
    const host = slash < 0 ? rest : rest.slice(0, slash);
    const prefix = (scheme + host).toLowerCase() + rest.slice(host.length);
    for (const { origin, href } of this.#entries) {
      const address = slash < 0 ? origin + '/' : href;
      const match = scheme ? address : address.slice(address.indexOf('//') + 2);
      if (match.startsWith(prefix) && match.length > prefix.length) {
        return { address, suffix: match.slice(prefix.length) };
      }
    }
  }
}

export class UrlBar {
  constructor(history) {
    this.history = history;
    this.currentUrl = '';
    this.editing = false;
    this._loading = false;
    this._spinIdx = 0;
    this._status = null;
    this._clipboardReads = 0;
    this._dialog = null;
    this.menuIndex = -1;
    this.text = '';
    this.cursor = 0;
    this._editMetrics = null;
    this._scrollStart = 0; // Grapheme index of the first visible character
    this.selectAll = false; // Select-all state
    this._commandIndex = -1;
    this.search = null;     // Page search: append-only editing with a drawn caret
    this._resolve = null;
    this._dirty = true;     // Needs re-render
    this._spinTimer = null;
    this._pulse = false;
    this._statusTimer = null;
  }

  get loading() { return this._loading; }
  set loading(value) {
    if (this._loading === value) return;
    this._loading = value;
    this.render();
  }

  get hasDialog() { return !!this._dialog; }

  get clipboardReads() { return this._clipboardReads; }
  set clipboardReads(count) {
    const changed = !!count !== !!this._clipboardReads;
    this._clipboardReads = count;
    if (changed) this.render();
  }

  get clipboardNotice() {
    if (this.clipboardReads) return 'Waiting for clipboard…';
    return this._status === 'Copied' || this._status === 'Clipboard unavailable' ? this._status : '';
  }

  setHidden(hidden) {
    if (this.editing && !this.search && hidden !== this.hidden) (hidden ? hideCursor : showCursor)();
    this.hidden = hidden;
    if (hidden) {
      clearInterval(this._spinTimer);
      this._spinTimer = null;
    }
  }

  // Update current URL and re-render (if not editing)
  setUrl(url, loading = this.loading) {
    this._loading = loading;
    this.currentUrl = url;
    // A passing message (e.g. "Bookmark not found") must not hide where we went
    if (this._statusTimer) {
      clearTimeout(this._statusTimer);
      this._statusTimer = this._status = null;
    }
    this._dirty = true;
    if (!this.editing) this.render();
  }

  // Status message (downloads, etc.)
  setStatus(msg) {
    clearTimeout(this._statusTimer);
    this._statusTimer = null;
    this._status = stripControls(msg);
    this.render();
  }
  clearStatus() {
    clearTimeout(this._statusTimer);
    this._statusTimer = null;
    this._status = null;
    this.render();
  }
  // Temporary message; a newer status cancels the pending clear
  flash(msg, ms) {
    this.setStatus(msg);
    this._statusTimer = setTimeout(() => this.clearStatus(), ms).unref();
  }

  setDialog(type, message, defaultPrompt = '', authLine) {
    if (this._dialog?.type === 'prompt') {
      this.editing = false;
      if (!this.hidden) hideCursor();
    }
    this._dialog = null;
    this.completePath = false; // Tab completes a file path (upload dialog)
    this._completion = null;
    if (type) {
      this.menuIndex = -1;
      this._dialog = { type, text: dialogText(message), width: null, page: 0 };
      if (type === 'auth') this._dialog.line = authLine;
      if (type === 'prompt') {
        this.editing = this.selectAll = true;
        this.text = stripControls(defaultPrompt);
        this.cursor = characterCount(this.text);
        this._scrollStart = 0;
        if (!this.hidden) showCursor();
      }
    }
    this.render();
  }

  // Replace the question of an open dialog, keeping the text being edited
  setDialogMessage(message) {
    if (!this._dialog) return;
    this._setQuestion(message);
    this.render();
  }

  setMenu(index) {
    if (index >= 0 && this.menuIndex < 0) this.menuTarget = Symbol('address menu');
    this.menuIndex = index;
    if (this.editing && !this.search && !this.hidden) (index < 0 ? showCursor : hideCursor)();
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

  _dialogHeader(cols) {
    const { type, text } = this._dialog;
    // Prompts display only the start of the question. If the full controls fit
    // even with one page per code unit, pagination cannot change the label.
    const controls = DIALOG_LABELS[0];
    if (type === 'prompt' && cols >= controls.confirm.length + controls.body + 2 * String(text.length).length + 2)
      return { type, text, controls, label: controls.confirm };
    return this._layoutDialog(cols);
  }

  _layoutDialog(cols) {
    const dialog = this._dialog;
    if (dialog.cols === cols) return dialog;
    // For overflowing messages only a lower bound is needed. Recheck on enlargement.
    if (dialog.width == null || (dialog.width > dialog.cols && cols >= dialog.width))
      dialog.width = measureWidth(dialog.text, cols);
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

  // Keep the indicator outside the message, editor and click targets.
  // Very narrow terminals need these cells for the HTTP warning and input.
  get dialogInset() {
    return this.hasDialog && this.menuIndex < 0 && (process.stdout.columns || 80) >= 24 ? 3 : 0;
  }

  dialogActionAt(col) {
    col -= this.dialogInset;
    if (!this._dialog || col < 1) return;
    const { type, label, controls } = this._dialogHeader((process.stdout.columns || 80) - this.dialogInset);
    if (!controls || col > label.trimEnd().length) return;
    if (type === 'alert' || col <= controls.ok.length) return 'accept';
    if (col > controls.ok.length + controls.gap.length) return 'cancel';
  }

  scrollDialog(str) {
    const dialog = this._layoutDialog((process.stdout.columns || 80) - this.dialogInset);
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

  refreshDialogWidth() {
    if (this._dialog && this._dialog.terminalCols !== (process.stdout.columns || 80)) this.render();
  }

  setPagePosition(row, col) {
    this.pageRow = row;
    this.pageCol = col;
    if (!this.hidden && !this.editing && !this.hasDialog && this.menuIndex < 0) {
      const move = setImeCursor(row, col, true);
      if (move) process.stdout.write(move);
    }
  }

  // Render on line 1
  render() {
    if (this._editMetrics && (!this.editing || this._editMetrics.text !== this.text)) this._editMetrics = null;
    if (this.hidden) return;
    this._dirty = false;
    if (this._dialog) this._dialog.terminalCols = process.stdout.columns || 80;
    const inset = this.dialogInset;
    this._updateSpinTimer(inset);
    const cols = (process.stdout.columns || 80) - inset;
    const marker = inset ? this._displayStyle() + ' ' + this._attention() + this._displayStyle() + ' ' : '';
    const home = '\x1b[1;1H' + marker;
    if (!this.editing || this.menuIndex >= 0) {
      const move = setImeCursor(this.hasDialog || this.menuIndex >= 0 ? 0 : this.pageRow, this.pageCol);
      process.stdout.write(home + this._displayLine(cols) + '\x1b[0m' + move);
      return;
    }
    const view = this._editView(cols);
    // Composition replaces the selection, even if the URL ends at the right edge.
    const col = (this.selectAll ? view.prefixWidth + 1 : view.cursorCol) + inset;
    process.stdout.write(home + this._editLine(cols, view) + '\x1b[0m' + setImeCursor(1, col));
  }

  _attention() {
    return this._pulse ? '\x1b[38;5;16;48;5;220m!' : this._displayStyle() + '!';
  }

  // Share the spinner cell. Only refresh that cell, saving the edit cursor.
  _updateSpinTimer(inset) {
    const spinning = this.loading && !this.editing && !this.hasDialog && this.menuIndex < 0;
    const interval = inset ? 600 : spinning ? 100 : 0;
    if (this._spinTimer && this._interval === interval) return;
    if (this._spinTimer) clearInterval(this._spinTimer);
    this._spinTimer = null;
    if (!interval) return;
    this._interval = interval;
    this._pulse = !!inset;
    this._spinTimer = setInterval(() => {
      if (this.hidden || process.stdout.columns < 3 || this.dialogInset !== inset) return;
      if (inset) this._pulse = !this._pulse;
      const glyph = inset ? this._attention() : this._displayStyle() + SPINNER[++this._spinIdx % SPINNER.length];
      process.stdout.write('\x1b7\x1b[1;2H' + glyph + '\x1b[0m\x1b8');
    }, interval).unref();
  }

  _displayStyle() {
    return this.scheme === 'light' ? '\x1b[38;5;235m\x1b[48;5;254m' : '\x1b[38;5;250m\x1b[48;5;236m';
  }

  _displayLine(cols) {
    const style = this._displayStyle();
    if (this._dialog?.type === 'auth') return style + this._dialog.line(cols);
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
    // Keep the error out of the editable URL and restore it after transient notices.
    const notice = this.clipboardNotice || this._status;
    const error = !notice && this.loadFailure?.url === this.currentUrl ? this.loadFailure.error + '  ' : '';
    const content = notice || (error + stripControls(this.currentUrl.slice(0, cols * 8)));
    const body = (this.mediaActivity || '') + content;
    // A steady warning shares the spinner cell. Only input prompts pulse.
    if (error && !this.loading && cols >= 3)
      return style + ' \x1b[38;5;231;48;5;160m!' + style + ' ' + padEndByWidth(body, cols - 3);
    const prefix = this.loading ? ' ' + SPINNER[this._spinIdx % SPINNER.length] + ' ' : '   ';
    return style + padEndByWidth(prefix + body, cols);
  }

  // Cursor movement and resizing reuse the same grapheme boundaries and widths.
  _measureEdit(maxW = this.text.length) {
    const text = this.text;
    if (this._editMetrics?.text === text) return this._editMetrics;
    const metrics = editMetrics(text, this.cursor, maxW);
    // Avoid retaining a large paste and its arrays in each tab.
    this._editMetrics = text.length <= MAX_CACHED_EDIT ? metrics : null;
    return metrics;
  }

  _editCount() {
    if (this._editMetrics?.text === this.text) return this._editMetrics.chars.length;
    if (this.hidden || this.text.length > MAX_CACHED_EDIT) return characterCount(this.text);
    if (!NON_ASCII.test(this.text)) return this.text.length;
    return this._measureEdit().chars.length;
  }

  _graphemeAt(cursor) {
    const metrics = this._editMetrics;
    // Sanitizing a CRLF can change its length. Use only unmodified segments.
    if (metrics?.text === this.text && !metrics.sanitized) {
      const { chars } = metrics;
      const segment = chars[cursor];
      if (!segment) return;
      if (cursor === chars.length - 1) return { index: this.text.length - segment.length, segment };
      let index = 0;
      for (let i = 0; i < cursor; i++) index += chars[i].length;
      return { index, segment };
    }
    for (const part of getSegmenter().segment(this.text)) {
      if (cursor-- === 0) return part;
    }
  }

  _beforeCursor() {
    if (singleUnits(this.text)) return this.text.slice(0, this.cursor);
    const part = this._graphemeAt(this.cursor);
    return part ? this.text.slice(0, part.index) : this.text;
  }

  _removeCharacter(index) {
    const text = this.text;
    if (singleUnits(text)) return text.slice(0, index) + text.slice(index + 1);
    const part = this._graphemeAt(index);
    return part ? text.slice(0, part.index) + text.slice(part.index + part.segment.length) : text;
  }

  // Keep scrolling on character boundaries and share geometry with mouse input.
  _editView(cols) {
    const notice = this.clipboardNotice;
    const label = this.search ? (this.search.failed ? ' Failing I-search: ' : ' I-search: ')
      : notice && cols >= notice.length + 10 ? ` ${notice} > ` : ' > ';
    let prefix = label.slice(0, Math.max(0, cols - 1));
    let prefixWidth = prefix.length;
    if (this._dialog?.type === 'prompt' && cols > 8) {
      const { label, text } = this._dialogHeader(cols);
      const room = Math.max(0, Math.min(Math.floor(cols / 3), cols - label.length - 5));
      const question = padEndByWidth(notice || text, room).trimEnd();
      prefix = label.length + 3 <= cols ? label + question + '> ' : '> ';
      prefixWidth = textWidth(prefix);
    }
    const maxW = cols - prefixWidth;
    if (/^[\x20-\x7e]*$/.test(this.text)) {
      const cursor = Math.min(this.cursor, this.text.length);
      const start = this._scrollStart = Math.max(0, cursor - maxW + 1,
        Math.min(this._scrollStart, cursor, this.text.length - maxW + 1));
      const display = this.text.slice(start, start + maxW);
      return {
        prefix, prefixWidth, start, display, count: this.text.length,
        width: display.length, cursorCol: prefixWidth + cursor - start + 1,
      };
    }
    const { chars, offsets, count, base } = this._measureEdit(maxW);
    const cursor = Math.min(this.cursor, count) - base;
    let start = Math.max(0, Math.min(this._scrollStart - base, cursor));
    // Reveal more text after deletion or enlargement, leaving room for the cursor.
    while (start > 0 && offsets.at(-1) - offsets[start - 1] < maxW) start--;
    const cursorWidth = cursor < chars.length ? offsets[cursor + 1] - offsets[cursor] : 1;
    while (start < cursor && offsets[cursor] - offsets[start] > Math.max(0, maxW - cursorWidth)) start++;
    this._scrollStart = start + base;

    let end = start;
    while (end < chars.length && offsets[end + 1] - offsets[start] <= maxW) end++;
    return {
      prefix, prefixWidth, start: this._scrollStart, count,
      display: typeof chars === 'string' ? chars.slice(start, end) : chars.slice(start, end).join(''),
      width: offsets[end] - offsets[start],
      cursorCol: prefixWidth + offsets[cursor] - offsets[start] + 1,
    };
  }

  _commands() {
    // Command and zoom completions are ASCII, so a matching prefix has one code unit per grapheme.
    if (this._dialog || this.search || this.selectAll || this.cursor !== this.text.length ||
        NON_ASCII.test(this.text) || !this.text.startsWith('/')) return [];
    if (this.text.startsWith('/zoom ')) return ZOOM_OPTIONS.filter(value => value.startsWith(this.text));
    // Keep the 80-column overview compact. Show the variant under /r.
    return COMMAND_NAMES.filter(value => value.startsWith(this.text) &&
      (value !== '/reload!' || this.text !== '/'));
  }

  // Keep suggestions in the address row so Kitty placements never obscure them.
  _commandLine(cols, space) {
    const items = this._commands();
    const names = items.map(item => item.startsWith('/zoom ') ? item.slice(6) : item);
    // Keep the full command list and keyboard hint visible at 80 columns.
    const gap = this.text === '/' ? ' ' : '  ';
    let first = Math.max(0, this._commandIndex);
    let used = (names[first]?.length ?? 0) + gap.length;
    const detail = COMMANDS.get(items[this._commandIndex] ?? (items.length === 1 ? items[0] : ''));
    const reserved = detail && used + detail.length + gap.length <= space ? detail.length + gap.length : 0;
    while (first > 0 && used + names[first - 1].length + gap.length <= space - reserved) {
      first--;
      used += names[first].length + gap.length;
    }

    let line = '';
    this._commandHits = [];
    for (let i = first; i < names.length; i++) {
      const name = names[i];
      if (name.length + gap.length > space - reserved) break;
      const start = cols - space + gap.length + 1;
      this._commandHits.push({ start, end: start + name.length, item: items[i] });
      line += gap + (i === this._commandIndex ? '\x1b[7m' + name + '\x1b[27m' : name);
      space -= name.length + gap.length;
    }
    if (!this._commandHits.length) this._commandIndex = -1;
    const hint = detail ?? 'Up/Down Tab';
    if (this._commandHits.length && hint.length + gap.length <= space) {
      line += gap + '\x1b[38;5;153m' + hint;
      space -= hint.length + gap.length;
    }
    return line + ' '.repeat(space);
  }

  _completeCommand(item) {
    this.text = item === '/zoom' ? '/zoom ' : item;
    this.cursor = characterCount(this.text);
    this._commandIndex = -1;
    this.render();
  }

  _editLine(cols, { prefix, prefixWidth, display, width, count } = this._editView(cols)) {
    if (this._commandIndex >= 0 && (this._commandText !== this.text || this.selectAll || this.cursor !== count)) {
      this._commandIndex = -1;
    }
    this._commandHits = null;
    const space = cols - prefixWidth - width;
    this._suggestion = null;
    let pad = ' '.repeat(space);
    if (!this.search && !this._dialog && !this.selectAll && this.cursor === count) {
      if (this.text.startsWith('/')) pad = this._commandLine(cols, space);
      else if (space > 1) {
        this._suggestion = this.history?.suggest(this.text);
        if (this._suggestion) {
          const { suffix } = this._suggestion;
          pad = '\x1b[38;5;153m' + (suffix.length > space ? suffix.slice(0, space - 1) + '…' : suffix.padEnd(space));
        }
      }
    }
    if (this.selectAll) {
      return `\x1b[48;5;24m\x1b[97m${prefix}\x1b[7m${display}\x1b[27m${pad}`;
    }
    // Search uses a reverse-video caret with the hardware cursor hidden.
    const caret = this.search && pad ? '\x1b[7m \x1b[27m' : '';
    return `\x1b[97m\x1b[48;5;24m${prefix}${display}${caret}${pad.slice(caret ? 1 : 0)}`;
  }

  // col is a 1-based terminal column; either half of a wide character selects it.
  handleClick(col) {
    if (!this.editing || this.search) return;
    col -= this.dialogInset;
    if (col < 1 && this.dialogInset) return;
    const cols = (process.stdout.columns || 80) - this.dialogInset;
    const hit = this._commandHits?.find(hit => col >= hit.start && col < hit.end);
    if (hit) return this._completeCommand(hit.item);
    this._commandIndex = -1;
    const { prefixWidth, start, display } = this._editView(cols);
    const target = Math.max(0, Math.min(cols, col) - prefixWidth - 1);
    this.cursor = start;
    let width = 0;
    for (const ch of characters(display)) {
      const cw = cellWidth(ch);
      if (width + cw > target) break;
      width += cw;
      this.cursor++;
    }
    this._deselect();
    this.render();
  }

  // Start editing mode (returns URL via Promise)
  startEditing() {
    this._commandIndex = -1;
    this.editing = true;
    this.selectAll = true;
    this.text = stripControls(this.currentUrl);
    this.cursor = characterCount(this.text);
    this._scrollStart = 0;
    if (!this.hidden) showCursor();
    this.render();
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    this._resolve = resolve;
    return promise;
  }

  // Incremental page search. run(text, step) searches: 0 from the current
  // match, 1 the next, -1 the previous. Resolves true when the user cancels
  // (the page returns to where it was) and false when the match is kept.
  startSearch(run) {
    this.cancelEditing();
    this.editing = true;
    this.selectAll = false;
    this.text = '';
    this.cursor = this._scrollStart = 0;
    const promise = new Promise(resolve => { this.search = { run, resolve, failed: false }; });
    this.render();
    return promise;
  }

  setSearchFailed(failed) {
    if (!this.search || this.search.failed === failed) return;
    this.search.failed = failed;
    this.render();
  }

  _finishSearch(restore) {
    const { resolve } = this.search;
    if (this.text) lastSearch = this.text;
    this.search = null;
    this.editing = false;
    this.render();
    resolve(restore);
  }

  _searchChanged() {
    this.cursor = this._editCount();
    this.search.run(this.text, 0);
    this.render();
  }

  _searchInput(str) {
    if (str === '\r' || str === '\n') this._finishSearch(false);
    else if (str === '\x1b' || str === '\x07' || str === '\x03') this._finishSearch(true);
    else if (str === '\x13' || str === '\x12') {
      if (!this.text) this.text = lastSearch;
      this.cursor = characterCount(this.text);
      if (this.text) this.search.run(this.text, str === '\x13' ? 1 : -1);
      this.render();
    } else if (str === '\x7f' || str === '\x08') {
      if (this.cursor) this.text = this._removeCharacter(this.cursor - 1);
      this._searchChanged();
    } else if (str === '\x15') {
      this.text = '';
      this._searchChanged();
    } else if (str && !/^[\x00-\x1f\x7f-\x9f]/.test(str)) this._insert(str);
  }

  // An implicit end (page click, tab switch, navigation) keeps a search's match
  cancelEditing() {
    if (this.search) this._finishSearch(false);
    else if (this.editing) this._finishEditing(null);
  }

  // End editing mode
  _finishEditing(result) {
    this.editing = false;
    if (this._status === 'Copied' || this._status === 'Clipboard unavailable') this.clearStatus();
    if (!this.hidden) hideCursor();

    let url = null;
    try {
      if (result) {
        const zoom = /^\/zoom(?:\s+([+-]|reset|\d+%?))?$/i.exec(result);
        if (zoom) url = { command: 'zoom', value: zoom[1]?.toLowerCase() };
        else if (COMMANDS.has(result) && result !== '/b') url = { command: result.slice(1) };
        else url = toURL(result);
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
    if (this.editing) this._insert(str, true);
  }

  _insert(str, paste = false) {
    this._commandIndex = -1;
    this.cancelCompletion();
    str = stripControls(str);
    if (paste && this._dialog?.type !== 'prompt') str = str.trim();
    if (!str) return;
    this._clearIfSelected();
    // Only reuse the old boundary. The new suffix may join its preceding grapheme.
    const atEnd = this.cursor === this.text.length ||
      (this._editMetrics?.text === this.text && this.cursor === this._editMetrics.chars.length);
    const left = atEnd ? this.text : this._beforeCursor();
    const before = left + str;
    this.text = before + this.text.slice(left.length);
    if (this.search) return this._searchChanged();
    this.cursor = atEnd ? this._editCount() : characterCount(before);
    this.render();
  }

  // Tab completes as far as the matches agree and lists them in place of the
  // question; further Tabs step through them (the bar has one line)
  async _completePath() {
    let menu = this._completion;
    if (menu?.shown === this.text) {
      menu.index = (menu.index + 1) % menu.names.length;
      this.text = menu.prefix + menu.names[menu.index];
      this._setQuestion(`${menu.index + 1}/${menu.names.length}`);
    } else {
      this.cancelCompletion();
      const dialog = this._dialog, text = this.text;
      const request = this._pathRequest = {};
      const found = await pathCandidates(text);
      const completed = await completePath(text, found);
      if (dialog !== this._dialog || request !== this._pathRequest || this.text !== text) return;
      this._pathRequest = null;
      this.text = completed;
      if (found.names.length > 1) {
        menu = this._completion = { ...found, index: -1, question: this._dialog.text };
        this._setQuestion(`${found.names.length}: ${found.names.join(' ')}`);
      } else if (!found.names.length) return;
    }
    if (menu) menu.shown = this.text;
    this.cursor = characterCount(this.text);
    this._deselect();
    this.render();
  }

  _setQuestion(message) {
    const text = dialogText(message);
    Object.assign(this._dialog, { text, width: null, page: 0, cols: 0 });
  }

  cancelCompletion() {
    this._pathRequest = null;
    if (!this._completion) return;
    if (this._dialog) this._setQuestion(this._completion.question);
    this._completion = null;
  }

  // Handle key input during editing (returns true if consumed)
  handleInput(str) {
    if (!this.editing) return false;
    if (this.search) { this._searchInput(str); return true; }
    if (this.completePath) {
      if (str === '\t') return this._completePath().then(() => true);
      this.cancelCompletion();
    }

    if (!this._dialog && this._suggestion && (str === '\t' || str === '\x1b[C' || str === '\x1bOC')) {
      this.text = this._suggestion.address;
      this.cursor = characterCount(this.text);
      this.render();
      return true;
    }
    const selected = this._commandIndex;
    if (!this._dialog && this.text.startsWith('/')) {
      const items = this._commands();
      const up = str === '\x1b[A' || str === '\x1bOA' || str === '\x1b[Z';
      if (items.length && (up || str === '\x1b[B' || str === '\x1bOB')) {
        this._commandText = this.text;
        const start = selected < 0 && up ? 0 : selected;
        this._commandIndex = (start + (up ? -1 : 1) + items.length) % items.length;
        this.render();
        return true;
      }
      if (items.length && str === '\t') {
        this._completeCommand(items[selected] ?? items[0]);
        return true;
      }
      if (items[selected] && (str === '\r' || str === '\n')) {
        this._finishEditing(items[selected]);
        return true;
      }
    }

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
      this.cursor = this._editCount();
      this.render();
      return true;
    }

    // Ctrl+E → move to end
    if (str === '\x05') {
      this._deselect();
      this.cursor = this._editCount();
      this.render();
      return true;
    }

    // Ctrl+W → delete word
    if (str === '\x17') {
      this._clearIfSelected();
      const before = this._beforeCursor();
      const trimmed = before.replace(/\S+\s*$/, '');
      this.text = trimmed + this.text.slice(before.length);
      this.cursor = characterCount(trimmed);
      this.render();
      return true;
    }

    // Backspace
    if (str === '\x7f' || str === '\x08') {
      if (this.selectAll) {
        this._clearIfSelected();
      } else if (this.cursor > 0) {
        this.cursor--;
        this.text = this._removeCharacter(this.cursor);
      }
      this.render();
      return true;
    }

    // Delete
    if (str === '\x1b[3~') {
      if (this.selectAll) {
        this._clearIfSelected();
      } else if (this.cursor < this.text.length) {
        this.text = this._removeCharacter(this.cursor);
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
      else if (this.cursor < this._editCount()) this.cursor++;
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
      this.cursor = this._editCount();
      this.render();
      return true;
    }

    // Normal character input → replace all if selected
    if (str && !/^[\x00-\x1f\x7f-\x9f]/.test(str)) {
      this._insert(str);
      return true;
    }

    return true; // Consume all input while editing
  }
}
