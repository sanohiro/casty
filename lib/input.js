// Input event handling
// Receives keyboard/mouse events via stdin raw mode and forwards them to Chrome via CDP

import { cancelChooser, pasteText } from './page-events.js';
import { watchNavigationErrors } from './navigation-errors.js';
import { enableHttpAuth } from './http-auth.js';
import { authInput } from './auth-input.js';
import { diagnostic } from './terminal-text.js';
import { keyboardReport, modifierKey } from './kitty-keyboard.js';
import { toKeyName } from './keys.js';
import { AddressHistory, toURL, UrlBar } from './urlbar.js';
import { HistorySwipe, WheelAxis, observeHorizontalWheel } from './swipe.js';
import { MAX_CLIPBOARD_CHARS } from './page-copy.js';
import { HintMode, isHintLabel, isHintBackspace } from './hints.js';
import { saveMhtml, savePdf, saveShot } from './save-page.js';
import { resolveUploads } from './upload.js';
import { loadConfig } from './config.js';
import { mouseTraceFile, traceMouse } from './trace.js';
import { noteImeText, tmux, wrapKitty } from './kitty.js';

import { imageShiftX, pixelMouseSupported, cancelClipboardReads, discardPaste, hasInputReceiver, MOUSE_REPORT, pendingPasteTarget, readClipboard, setInputReceiver } from './terminal-input.js';
export { deferResizeDuringPaste, imagesUseGridMargin, setImageShift } from './terminal-input.js';

// SGR mouse button codes
const MOUSE_BTN_LEFT    = 0;
const MOUSE_BTN_MOTION  = 35;  // Motion without button (mode 1003)
const MOUSE_BUTTONS = [
  { name: 'left', mask: 1 },
  { name: 'middle', mask: 4 },
  { name: 'right', mask: 2 },
];
const MOUSE_SCROLL_UP   = 64;
const MOUSE_SCROLL_DOWN = 65;
const MOUSE_SCROLL_LEFT = 66;
const MOUSE_SCROLL_RIGHT = 67;
const MOUSE_BACK = 128;
const MOUSE_FORWARD = 129;
// A host report that came before its tab saw the download starting
const earlyDownloads = new Map();
const DOWNLOAD_REPORT_WAIT = 2000;
export function downloadSaved(result, tabs) {
  // Every tab that knows the download takes the report
  if (tabs.map(tab => tab.downloadSaved(result)).includes(true)) return;
  earlyDownloads.set(result.guid, result);
  setTimeout(() => earlyDownloads.delete(result.guid), 10_000).unref();
}
const SCROLL_DELTA      = 100; // px per wheel report (one mouse wheel notch)
const WHEEL_MAX_DELTA   = 300; // px: bound on queued same-direction reports merged into one

// Status message display duration
const STATUS_DISPLAY_MS = 2000;

// 1003 reports motion without a pressed button, which browser hover requires.
// Override via config.json: "mouseMode": 1002 or 1003
const TERM_PROGRAM = (process.env.TERM_PROGRAM || '').toLowerCase();
const pixelMouse = () => !tmux && (pixelMouseSupported ?? TERM_PROGRAM === 'ghostty');
const mouseCell = (position, size) => pixelMouse() ? Math.ceil(position / size) : position;

// Repeated wheel ticks usually carry the same coordinate. Pixel reports can also share a cell.
const sameMouseCell = (a, b, size) => a === b || mouseCell(+a, size) === mouseCell(+b, size);

function detectMouseMode() {
  const config = loadConfig();
  return Number(config.mouseMode) === 1002 ? 1002 : 1003;
}

export const mouseMode = detectMouseMode();
export const mouseFormat = () => pixelMouse() ? 'pixels' : 'cells';

// Enable mouse events (SGR 1006 format)
export function enableMouse() {
  traceMouse('mouse-mode', { tracking: mouseMode, format: mouseFormat(), termProgram: TERM_PROGRAM, tmux });
  process.stdout.write(`\x1b[?2004h\x1b[?${mouseMode}h\x1b[?1006h${pixelMouse() ? '\x1b[?1016h' : ''}`);
}

// Disable mouse events
export function disableMouse() {
  process.stdout.write(`\x1b[?2004l\x1b[?${mouseMode}l\x1b[?1006l${pixelMouse() ? '\x1b[?1016l' : ''}`);
}

// Aim at the cell centre. Row 1 is the address bar.
export function cellToPixel(col, row, cellWidth, cellHeight, zoom = 1) {
  return {
    x: ((col - 0.5) * cellWidth + imageShiftX) / zoom,
    y: (row - 1.5) * cellHeight / zoom,
  };
}

// SGR-pixel coordinates are relative to the terminal grid, including the URL bar.
export function pixelToViewport(x, y, cellHeight, zoom = 1) {
  return { x: x / zoom, y: (y - cellHeight) / zoom };
}

// Send mouse event via CDP
async function dispatchMouse(client, type, x, y, button = 'left', clickCount = 0, buttons = 0, modifiers = 0, via) {
  const event = { type, x, y, button, clickCount, buttons, ...(modifiers && { modifiers }) };
  try {
    if (via && (via.x !== x || via.y !== y)) {
      const first = { ...event, ...via };
      traceMouse('pointer-send', first);
      traceMouse('pointer-send', event);
      await client.sendMousePair(first, event);
      traceMouse('pointer-done', { type });
    } else {
      traceMouse('pointer-send', event);
      await client.send('Input.dispatchMouseEvent', event);
    }
    traceMouse('pointer-done', { type });
  } catch (err) {
    traceMouse('pointer-error', { type, message: err.message });
    throw err;
  }
}

// Evaluated in the document so modified link clicks also work in shadow roots.
function webLinkAt(x, y) {
  let element = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const child = element.shadowRoot.elementFromPoint(x, y);
    if (!child || child === element) break;
    element = child;
  }
  const link = element?.closest('a[href],area[href]');
  if (!link) return '';
  const url = URL.parse(link.href?.baseVal ?? link.href, link.baseURI);
  return /^https?:$/.test(url?.protocol) ? url.href : '';
}

// Send scroll event via CDP
async function dispatchScroll(client, x, y, deltaX, deltaY, modifiers = 0, extra = 0) {
  traceMouse('pointer-send', { type: 'mouseWheel', x, y, deltaX, deltaY });
  const wheel = { type: 'mouseWheel', x, y, deltaX, deltaY, ...(modifiers && { modifiers }) };
  if (extra) {
    const next = { ...wheel, deltaX: Math.sign(deltaX) * extra, deltaY: Math.sign(deltaY) * extra };
    traceMouse('pointer-send', next);
    await client.sendMousePair(wheel, next);
    traceMouse('pointer-done', { type: 'mouseWheel' });
  } else await client.send('Input.dispatchMouseEvent', wheel);
  traceMouse('pointer-done', { type: 'mouseWheel' });
}

// CDP modifiers bitmask: Alt=1, Ctrl=2, Meta=4, Shift=8
function modifierBits({ alt = false, ctrl = false, meta = false, shift = false } = {}) {
  return (alt ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
}

// Event 0 is a legacy tap. Kitty sends press (1), repeat (2) and release (3).
export async function dispatchKey(client, { key, code, keyCode, text, modifiers = 0, location }, event = 0) {
  const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
  if (location) base.location = location;
  if (event === 3) return client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  if (event === 2) base.autoRepeat = true;
  // Blink generates keypress from keyDown with text. Keep multi-unit
  // commits on insertText and pipeline the remaining phases in CDP order.
  // macOS Blink reserves U+F700..F7FF on keyDown. Preserve the explicit
  // char event for that range on every platform.
  const separate = text?.length === 1 && (text.charCodeAt(0) >>> 8) === 0xf7;
  const down = !separate && text?.length === 1 ? { type: 'keyDown', ...base, text } : { type: 'rawKeyDown', ...base };
  await Promise.all([
    client.send('Input.dispatchKeyEvent', down),
    separate ? client.send('Input.dispatchKeyEvent', { type: 'char', text, key, code, modifiers, ...(event === 2 && { autoRepeat: true }) })
      : text?.length > 1 && client.send('Input.insertText', { text }),
    !event && client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }),
  ]);
}

// ── Key mapping (terminal escape sequences → CDP key info) ──

const SPECIAL_KEYS = {
  __proto__: null,
  '\x1b[A':  { key: 'ArrowUp',    code: 'ArrowUp',    keyCode: 38 },
  '\x1b[B':  { key: 'ArrowDown',  code: 'ArrowDown',  keyCode: 40 },
  '\x1b[C':  { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  '\x1b[D':  { key: 'ArrowLeft',  code: 'ArrowLeft',  keyCode: 37 },
  '\x1b[H':  { key: 'Home',       code: 'Home',       keyCode: 36 },
  '\x1b[F':  { key: 'End',        code: 'End',        keyCode: 35 },
  '\x1b[5~': { key: 'PageUp',     code: 'PageUp',     keyCode: 33 },
  '\x1b[6~': { key: 'PageDown',   code: 'PageDown',   keyCode: 34 },
  '\x1b[2~': { key: 'Insert',     code: 'Insert',     keyCode: 45 },
  '\x1b[3~': { key: 'Delete',     code: 'Delete',     keyCode: 46 },
  '\x7f':    { key: 'Backspace',  code: 'Backspace',  keyCode: 8,  text: '\x08' },
  '\x08':    { key: 'Backspace',  code: 'Backspace',  keyCode: 8,  text: '\x08' },
  '\r':      { key: 'Enter',      code: 'Enter',      keyCode: 13, text: '\r' },
  '\n':      { key: 'Enter',      code: 'Enter',      keyCode: 13, text: '\r' },
  '\t':      { key: 'Tab',        code: 'Tab',        keyCode: 9,  text: '\t' },
  '\x1b[Z':  { key: 'Tab',        code: 'Tab',        keyCode: 9,  modifiers: modifierBits({ shift: true }) },
  '\x1b':    { key: 'Escape',     code: 'Escape',     keyCode: 27 },
  ' ':       { key: ' ',          code: 'Space',      keyCode: 32, text: ' ' },
  '\x1bOP':   { key: 'F1',  code: 'F1',  keyCode: 112 },
  '\x1bOQ':   { key: 'F2',  code: 'F2',  keyCode: 113 },
  '\x1bOR':   { key: 'F3',  code: 'F3',  keyCode: 114 },
  '\x1bOS':   { key: 'F4',  code: 'F4',  keyCode: 115 },
  '\x1b[15~': { key: 'F5',  code: 'F5',  keyCode: 116 },
  '\x1b[17~': { key: 'F6',  code: 'F6',  keyCode: 117 },
  '\x1b[18~': { key: 'F7',  code: 'F7',  keyCode: 118 },
  '\x1b[19~': { key: 'F8',  code: 'F8',  keyCode: 119 },
  '\x1b[20~': { key: 'F9',  code: 'F9',  keyCode: 120 },
  '\x1b[21~': { key: 'F10', code: 'F10', keyCode: 121 },
  '\x1b[23~': { key: 'F11', code: 'F11', keyCode: 122 },
  '\x1b[24~': { key: 'F12', code: 'F12', keyCode: 123 },
};

// Ctrl+Key (0x01-0x1A) → exclude collisions with Backspace/Tab/Enter
const CTRL_KEYS = {};
const CTRL_EXCLUDE = new Set([7, 8, 12]); // H (Backspace), I (Tab), M (Enter)
for (let i = 0; i < 26; i++) {
  if (CTRL_EXCLUDE.has(i)) continue;
  const char = String.fromCharCode(i + 1);
  const letter = String.fromCharCode(i + 97);
  const upper = letter.toUpperCase();
  CTRL_KEYS[char] = {
    key: letter,
    code: `Key${upper}`,
    keyCode: upper.charCodeAt(0),
    modifiers: modifierBits({ ctrl: true }),
  };
}

// Base key info for modifier+key combinations
const MOD_SUFFIX = {
  'A': { key: 'ArrowUp',    code: 'ArrowUp',    keyCode: 38 },
  'B': { key: 'ArrowDown',  code: 'ArrowDown',  keyCode: 40 },
  'C': { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  'D': { key: 'ArrowLeft',  code: 'ArrowLeft',  keyCode: 37 },
  'H': { key: 'Home',       code: 'Home',       keyCode: 36 },
  'F': { key: 'End',        code: 'End',        keyCode: 35 },
};

// Printable ASCII typed as real key presses (keydown/keyup), so page
// shortcuts work (YouTube k/f, GitHub /). US layout: the virtual key code of
// punctuation is the OEM code, never the char code ("." is 46 = Delete).
const SHIFTED_DIGITS = ')!@#$%^&*(';
const PUNCTUATION = {
  '-': ['Minus', 189], '=': ['Equal', 187], '[': ['BracketLeft', 219], ']': ['BracketRight', 221],
  '\\': ['Backslash', 220], ';': ['Semicolon', 186], "'": ['Quote', 222], ',': ['Comma', 188],
  '.': ['Period', 190], '/': ['Slash', 191], '`': ['Backquote', 192],
};
const SHIFTED_PUNCTUATION = { '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`' };
const SHIFTED_KEYS = Object.fromEntries([
  ...Object.entries(SHIFTED_PUNCTUATION).map(([shifted, base]) => [base, shifted]),
  ...Array.from(SHIFTED_DIGITS, (shifted, digit) => [digit, shifted]),
]);
export function printableKey(ch) {
  if (ch.length !== 1 || ch < '!' || ch > '~') return null;
  const shift = modifierBits({ shift: true });
  if (/[a-z]/.test(ch)) return { key: ch, code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch, modifiers: 0 };
  if (/[A-Z]/.test(ch)) return { key: ch, code: `Key${ch}`, keyCode: ch.charCodeAt(0), text: ch, modifiers: shift };
  if (/[0-9]/.test(ch)) return { key: ch, code: `Digit${ch}`, keyCode: ch.charCodeAt(0), text: ch, modifiers: 0 };
  const d = SHIFTED_DIGITS.indexOf(ch);
  if (d >= 0) return { key: ch, code: `Digit${d}`, keyCode: 48 + d, text: ch, modifiers: shift };
  const base = SHIFTED_PUNCTUATION[ch];
  const [code, keyCode] = PUNCTUATION[base ?? ch];
  return { key: ch, code, keyCode, text: ch, modifiers: base ? shift : 0 };
}

// macOS Option+char → base char map (US keyboard layout)
const MAC_OPTION_MAP = {
  'å': 'a', '∫': 'b', 'ç': 'c', '∂': 'd',
  'ƒ': 'f', '©': 'g', '˙': 'h', '∆': 'j',
  '˚': 'k', '¬': 'l', 'µ': 'm', 'ø': 'o',
  'π': 'p', 'œ': 'q', '®': 'r', 'ß': 's', '†': 't',
  '√': 'v', '∑': 'w', '≈': 'x', '¥': 'y', 'Ω': 'z',
};

function modBitsFromParam(p) {
  const n = p - 1;
  return modifierBits({ shift: !!(n & 1), alt: !!(n & 2), ctrl: !!(n & 4), meta: !!(n & (8 | 32)) });
}

for (const [suffix, info] of Object.entries(MOD_SUFFIX)) SPECIAL_KEYS['\x1bO' + suffix] = info;
for (const [i, suffix] of [...'PQRS'].entries()) {
  const info = SPECIAL_KEYS['\x1bO' + suffix];
  // F3 uses CSI 13 ~ because CSI row ; col R is a cursor position report.
  if (suffix !== 'R') {
    MOD_SUFFIX[suffix] = info;
    SPECIAL_KEYS['\x1b[' + suffix] = info;
  }
  SPECIAL_KEYS['\x1b[' + (11 + i) + '~'] = info;
}
for (const n of [1, 7]) SPECIAL_KEYS['\x1b[' + n + '~'] = MOD_SUFFIX.H;
for (const n of [4, 8]) SPECIAL_KEYS['\x1b[' + n + '~'] = MOD_SUFFIX.F;
for (const [i, ch] of [' ', '\\', ']', '^', '_'].entries()) {
  const info = printableKey(ch) || SPECIAL_KEYS[ch];
  CTRL_KEYS[String.fromCharCode(i ? 27 + i : 0)] = {
    ...info, text: undefined, modifiers: (info.modifiers || 0) | modifierBits({ ctrl: true }),
  };
}

// tmux can also emit xterm modifyOtherKeys.
const RE_XTERM_KEY = /^\x1b\[27;(\d+);(\d+)~$/;
// Kitty keypad codes start at 57399 (KP_0). Map them to the existing editor keys.
const KEYPAD = [...'0123456789./*-+', '\r', '=', ',', '\x1b[D', '\x1b[C', '\x1b[A', '\x1b[B', '\x1b[5~', '\x1b[6~',
  '\x1b[H', '\x1b[F', '\x1b[2~', '\x1b[3~'];
function extendedKey(point, param, report) {
  if (param < 1 || param > 256 || point > 0x10ffff) return;
  if ((param - 1) & 16) return; // CDP has no Hyper modifier.
  const modifiers = modBitsFromParam(param);
  const modifier = modifierKey(point, modifiers, report?.event);
  if (modifier) return modifier;
  if (point === 0 && report?.text) return { sequence: report.text, textOnly: true };
  const ch = KEYPAD[point - 57399] ?? String.fromCodePoint(point);
  let base = SPECIAL_KEYS[ch] || printableKey(ch);
  if (!base) {
    // Unicode shortcuts have no reliable physical key on an unknown layout.
    if (/\p{C}/u.test(ch)) return;
    base = { key: ch, code: '', keyCode: 0, text: ch };
  }
  const physical = report?.layout && printableKey(report.layout);
  if (physical) base = { ...base, code: physical.code, keyCode: physical.keyCode };
  // Reuse editor controls without collapsing Ctrl+H/I/J/M into Backspace, Tab or Enter.
  let sequence;
  if (!modifiers || (modifiers === 8 && ch === '\x7f')) sequence = ch;
  else if (modifiers === 2 && /^[a-z]$/i.test(physical?.key ?? ch)) {
    const ctrl = String.fromCharCode((physical?.key ?? ch).charCodeAt(0) & 31);
    if (!SPECIAL_KEYS[ctrl]) sequence = ctrl;
  }
  // All-key reports can lack associated text. Prefer the terminal's shifted
  // value, then reconstruct a single character using Caps Lock and Shift.
  let key = base.key;
  const shift = !!(modifiers & 8);
  const caps = !!((param - 1) & 64);
  if (shift && report?.shifted) key = report.shifted;
  else if (shift && !KEYPAD[point - 57399]) key = SHIFTED_KEYS[key] ?? key;
  if (base.text && key === base.key && (shift !== caps)) {
    const upper = key.toUpperCase();
    if ([...upper].length === 1) key = upper;
  }
  if (caps && shift && report?.shifted && key.toLowerCase() === base.key) key = base.key;
  let text;
  if (!(modifiers & 7) && !(modifiers && key === 'Tab')) {
    text = report?.text ?? (key !== base.key ? key : base.text);
    if (text && base.text && [...base.key].length === 1) {
      sequence = text;
      if ([...text].length === 1) key = text;
    }
  }
  // Option can compose text (German Option+L is "@"). Some terminals report
  // the plain letter for Alt shortcuts, which is not composed text.
  const plain = [base.key, key, report?.shifted, SHIFTED_KEYS[base.key]];
  const composed = (modifiers & 7) === 1 && report?.text && !plain.includes(report.text) &&
    report.text.toLowerCase() !== base.key.toLowerCase() ? report.text : undefined;
  return { ...base, key, text, modifiers, sequence, composed, layout: physical?.key };
}

// Parse escape sequence into key info (with modifiers)
function parseInput(str) {
  // Exact match for special keys
  const special = SPECIAL_KEYS[str];
  if (special) return { modifiers: 0, ...special };

  // Ctrl+Key (0x01-0x1A)
  if (str.length === 1 && CTRL_KEYS[str]) return CTRL_KEYS[str];

  const xterm = str.match(RE_XTERM_KEY);
  if (xterm) return extendedKey(+xterm[2], +xterm[1]);
  const report = keyboardReport(str);
  if (report) {
    const { point, param, suffix, event } = report;
    let info;
    if (suffix === 'u') info = extendedKey(point, param, report);
    else {
      const sequence = suffix === '~' ? '\x1b[' + point + '~' : '\x1b[' + suffix;
      const base = suffix === '~' ? SPECIAL_KEYS[sequence] : point === 1 && MOD_SUFFIX[suffix];
      if (base) info = { ...base, modifiers: modBitsFromParam(param), sequence: (param - 1) & 63 ? undefined : sequence }; // Ignore Caps Lock and Num Lock
    }
    if (info) return { ...info, event, id: suffix === 'u' ? point : info.code };
    return;
  }

  // Alt+char, including an ambiguous introducer after its key timeout.
  if (str.length === 2 && str[0] === '\x1b') {
    const ch = str[1];
    const base = printableKey(ch) || SPECIAL_KEYS[ch] || CTRL_KEYS[ch];
    if (base) return { ...base, text: undefined, modifiers: (base.modifiers || 0) | modifierBits({ alt: true }) };
    return { key: ch, code: '', keyCode: 0, modifiers: modifierBits({ alt: true }) };
  }

  // macOS Option+char arrives as a Unicode char. Bound ones are resolved via
  // rawBindings; anything else (ß, ç, å, ... on any layout) is typed text.

  // Normal characters
  if (!str.startsWith('\x1b') && str.length >= 1) return 'text';

  return undefined;
}

// ── OSC 52 clipboard ──

// Write to clipboard via OSC 52. tmux ignores it by default
// (set-clipboard external), so in tmux it also goes through passthrough to
// the outer terminal; the plain copy still fills a tmux buffer if enabled.
function clipboardWrite(text) {
  const osc = `\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`;
  process.stdout.write(tmux ? wrapKitty(osc) + osc : osc);
}

// Get selected text via CDP (bounded to prevent OOM on huge selections)
async function getSelection(client) {
  try {
    const { result } = await client.send('Runtime.evaluate', {
      expression: `(() => {
        let doc = document;
        while (doc.activeElement?.contentDocument) doc = doc.activeElement.contentDocument;
        return doc.getSelection()?.toString() || '';
      })().slice(0, ${MAX_CLIPBOARD_CHARS})`,
    });
    return result.value || '';
  } catch { return ''; }
}

// ── Main ──

// One stdin per window. A physical key can outlive the tab that received it.
const physicalKeys = new Map();

// Each terminal owns one input process, separate from the shared Chrome host.
const addressHistory = new AddressHistory();
// bindings: { "ctrl+q": "quit", "alt+left": "back", "alt+l": "url_bar", ... }
// noteMotion: any page input (keys, clicks, scroll, drag, pointer movement); frames come from the screencast meanwhile
// macOption: Option+char (¬) and Option+arrow (ESC b/f) come from a Mac keyboard
export function startInputHandling(client, cellWidth, cellHeight, zoom, bindings, pauseRender, forceCapture, noteMotion = () => {}, { keyboardFlags = 0, macOption = process.platform === 'darwin', lineScroll = false, tabs, pages, initiallyActive = !hasInputReceiver(), ready = true, queryingSize = () => false, streamingMotion = () => false } = {}) {
  // Mutable cell dimensions (updated on resize via updateCellSize)
  let _cellW = cellWidth;
  let _cellH = cellHeight;
  let _zoom = zoom;
  // A Mac trackpad arrives as many reports, each one terminal line of travel
  // (Ghostty sends ~300/s on a flick): move the page one row per report.
  // Elsewhere a report is a mouse wheel notch.
  const queuedWheelLimit = lineScroll ? WHEEL_MAX_DELTA : 2 * WHEEL_MAX_DELTA;
  const wheelStep = () => lineScroll ? _cellH / _zoom : SCROLL_DELTA;
  const wheelDelta = count => Math.min(count * wheelStep(), Math.max(WHEEL_MAX_DELTA, wheelStep()));
  let wheelAxis = new WheelAxis();

  const keyToAction = bindings;
  const urlBar = new UrlBar(addressHistory);
  let pageCaret;
  urlBar.setPageCaret = point => {
    pageCaret = point;
    if (!point) return urlBar.setPagePosition(0, 0);
    const col = 1 + Math.floor((point[0] * _zoom - imageShiftX) / _cellW);
    const row = 2 + Math.floor(point[1] * _zoom / _cellH);
    if (col < 1 || col > process.stdout.columns || row < 2 || row >= (tabs?.row() || process.stdout.rows + 1))
      return urlBar.setPagePosition(0, 0);
    urlBar.setPagePosition(row, col);
  };
  let copyEpoch = 0;
  function cancelClipboard() {
    copyEpoch++;
    cancelClipboardReads(urlBar);
    urlBar.clipboardReads = 0;
  }
  let pageTarget = {}, uiTarget = {}, documentToken = {};
  // Only keys actually sent to this page may produce repeats and releases.
  const heldKeys = new Map();
  function releaseKeys() {
    for (const key of heldKeys.values()) {
      void dispatchKey(client, { ...key, modifiers: 0 }, 3).catch(() => {});
    }
    heldKeys.clear();
  }
  function resetInputTargets() {
    releaseKeys();
    const token = pendingPasteTarget()?.pasteOwner;
    if (token === pageTarget || token === uiTarget) discardPaste();
    pageTarget = {};
    uiTarget = {};
    cancelClipboard();
  }
  let swipe = new HistorySwipe();
  let interruptWheel;
  let swipeEpoch = 0;
  function invalidateSwipe() {
    // Discard old edge results without unlocking an already completed gesture.
    swipeEpoch++;
    swipe.ticks = 0;
    interruptWheel?.(false);
  }
  let barButtons = 0;
  let tabPress = null;
  let linkPress = null;
  // Do not block the input queue on buttons that never copy anything.
  async function takePageCopy(epoch) {
    if (!client.takePageCopy || epoch !== copyEpoch || urlBar.hidden) return;
    const text = await client.takePageCopy().catch(() => null);
    if (epoch !== copyEpoch || urlBar.hidden || keyOwner() !== pageTarget ||
        typeof text !== 'string' || !text || text.length > MAX_CLIPBOARD_CHARS) return;
    clipboardWrite(text);
    urlBar.flash('Copied', 1500);
  }
  const hintMode = new HintMode(forceCapture, noteMotion, () => { void takePageCopy(copyEpoch); });

  // Capture after user input — immediate + delayed for Chrome rendering lag
  const INPUT_CAPTURE_DELAY = 150; // ms
  let _captureTimer = null;
  let _hoverTimer = null;
  let _hoverSettleTimer = null;
  function captureAfterInput() {
    if (streamingMotion()) return;
    forceCapture();
    clearTimeout(_captureTimer);
    _captureTimer = setTimeout(forceCapture, INPUT_CAPTURE_DELAY).unref();
  }

  function scheduleHoverCapture() {
    if (streamingMotion()) return;
    // Refresh during motion, then again after the final pointer update settles.
    clearTimeout(_hoverSettleTimer);
    _hoverSettleTimer = setTimeout(() => {
      _hoverSettleTimer = null;
      traceMouse('hover-capture', { phase: 'settled' });
      forceCapture();
    }, INPUT_CAPTURE_DELAY).unref();
    if (_hoverTimer) return;
    _hoverTimer = setTimeout(() => {
      _hoverTimer = null;
      traceMouse('hover-capture', { phase: 'motion' });
      forceCapture();
    }, 80).unref();
  }

  function cancelHoverCapture() {
    clearTimeout(_hoverTimer);
    clearTimeout(_hoverSettleTimer);
    _hoverTimer = null;
    _hoverSettleTimer = null;
  }

  // Throttled mouse motion (mode 1003 generates events for every pixel)
  let pendingMotion = null;
  let motionInFlight = false;
  let pointerEpoch = 0;
  let pressedButtons = 0;
  let choosingDrop = false;
  function cancelDrop() {
    if (choosingDrop) urlBar.clearStatus();
    choosingDrop = false;
    if (pageDialog?.drop) answerDialog(false);
  }
  let touchMode = false, touching = false;
  function touch(type, point) {
    return client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  }
  function cancelTouch() {
    if (!touching) return;
    touching = false;
    const mask = MOUSE_BUTTONS[MOUSE_BTN_LEFT].mask;
    pressedButtons &= ~mask;
    forgetRelease(mask);
    void touch('touchCancel').catch(() => {});
  }
  let lastClickButton = null;
  let lastClickTime = 0, lastClickX = 0, lastClickY = 0, lastClickCount = 0;
  let _motionTimer = null;
  let lastMotionSent = 0;
  // Give a short flick one early follow-up. Keep sustained motion at
  // ~60 Hz and keep one throttled hover in flight.
  let motionInterval = 16;
  function scheduleMotion() {
    if (!pendingMotion || _motionTimer || motionInFlight) return;
    const elapsed = Date.now() - lastMotionSent;
    if (elapsed >= motionInterval) flushMotion();
    else _motionTimer = setTimeout(flushMotion, motionInterval - elapsed).unref();
  }
  function flushMotion() {
    _motionTimer = null;
    if (pendingMotion && !motionInFlight) {
      const { x, y, modifiers } = pendingMotion;
      const epoch = pointerEpoch;
      pendingMotion = null;
      motionInFlight = true;
      const now = Date.now();
      motionInterval = now - lastMotionSent >= 100 ? 8 : 16;
      lastMotionSent = now;
      dispatchMouse(client, 'mouseMoved', x, y, 'none', 0, 0, modifiers)
        .then(() => { if (epoch === pointerEpoch) scheduleHoverCapture(); }, () => {})
        .finally(() => { motionInFlight = false; scheduleMotion(); });
    }
  }

  // Track current URL locally
  let currentUrl = '';
  function showUrl(url, loading, error, loaderId) {
    currentUrl = pages ? pages.display(url) : url;
    urlBar.loadFailure = error && { url: currentUrl, error, loaderId };
    urlBar.setUrl(currentUrl, loading);
  }
  let mainFrameId = null;
  const errors = watchNavigationErrors(client, () => mainFrameId, urlBar);

  // Build rawBindings for the Mac Option key (Mac keyboard only: elsewhere
  // ESC b is Alt+B, and ¬ or ç can be plain typed characters)
  const rawBindings = Object.create(null);
  if (macOption) {
    const MAC_OPTION_ARROWS = { 'alt+left': '\x1bb', 'alt+right': '\x1bf' };
    for (const [keyName, action] of Object.entries(bindings)) {
      const m = keyName.match(/^alt\+([a-z])$/);
      if (m) {
        const optChar = Object.entries(MAC_OPTION_MAP).find(([, v]) => v === m[1]);
        if (optChar) rawBindings[optChar[0]] = action;
      }
      if (MAC_OPTION_ARROWS[keyName]) {
        rawBindings[MAC_OPTION_ARROWS[keyName]] = action;
      }
    }
  }

  // Get initial URL from navigation history
  urlBar.loading = !tabs;
  if (!tabs) client.send('Page.getNavigationHistory').then(({ currentIndex, entries }) => {
    if (!currentUrl && entries[currentIndex]) {
      showUrl(entries[currentIndex].url);
    }
  }).catch(() => {});

  urlBar.setFrame = frame => {
    mainFrameId = frame.id;
    showUrl(frame.url + (frame.urlFragment ?? ''), false);
  };

  let crashed = false;
  const crashMessage = 'Page crashed. Use /reload to retry';
  client.on('Inspector.targetCrashed', () => {
    choosingDrop = false;
    crashed = true;
    invalidateSwipe();
    touching = false;
    navigation = null;
    heldKeys.clear();
    documentToken = {};
    resetInputTargets();
    discardQueuedInput();
    pendingMotion = null;
    pointerEpoch++;
    pressedButtons = 0;
    urlBar.releaseOwnership();
    hintMode.cancel();
    if (ownDialog()) answerDialog(false);
    else if (pageDialog) closeDialog();
    urlBar.waitForDocument(false);
    urlBar.setUrl(currentUrl, false);
    urlBar.setStatus(crashMessage);
  });

  // Update URL bar on page navigation (CDP events)
  client.on('Page.frameNavigated', ({ frame, certificateError }) => {
    // Frame without parentId = main frame
    if (!frame.parentId) {
      if (crashed) {
        crashed = false;
        urlBar.clearStatus();
      }
      cancelDrop();
      cancelTouch();
      heldKeys.clear(); // The previous document is gone.
      documentToken = {};
      if (urlBar.search) urlBar.cancelEditing();
      if (pageDialog?.type === 'file') answerDialog(false);
      if (urlBar.editing && !pageDialog) pageTarget = {};
      else resetInputTargets();
      hintMode.cancel();
      invalidateSwipe();
      mainFrameId = frame.id;
      const failed = frame.unreachableUrl && frame.url === 'chrome-error://chromewebdata/';
      const reason = failed && (errors.take(frame.loaderId) ||
        (/^ERR_[A-Z0-9_]+$/.test(certificateError) ? certificateError : 'Load failed'));
      showUrl(frame.unreachableUrl || frame.url + (frame.urlFragment ?? ''), true, reason, frame.loaderId);
      if (!frame.unreachableUrl) addressHistory.visit(currentUrl);
    }
  });

  client.on('Page.documentOpened', ({ frame }) => {
    if (!frame.parentId) {
      copyEpoch++;
      documentToken = {};
      if (urlBar.search) urlBar.cancelEditing();
      invalidateSwipe();
      cancelDrop();
    }
  });

  // Loading complete
  client.on('Page.loadEventFired', () => {
    urlBar.loading = false;
  });
  // window.stop() never fires the load event.
  client.on('Page.frameStoppedLoading', ({ frameId }) => {
    if (frameId === mainFrameId) urlBar.loading = false;
  });
  client.on('Page.navigatedWithinDocument', ({ frameId, url }) => {
    if (frameId !== mainFrameId) return;
    pointerEpoch++; // Invalidate in-flight drop checks even if the same DOM node survives.
    cancelDrop();
    showUrl(url, false); // Same-document navigation never fires loadEventFired
    addressHistory.visit(currentUrl);
  });

  // Download handling (CDP events)
  // The host renames finished downloads (they may outlive this tab) and
  // reports the saved name. Its report and the page's events come over
  // different sockets, in any order, and the report may never come.
  const downloads = new Map(); // guid -> { name, done, result, timer }
  client.on('close', () => {
    copyEpoch++;
    clearTimeout(_motionTimer);
    clearTimeout(_captureTimer);
    clearTimeout(stallTimer);
    cancelHoverCapture();
    pendingMotion = null;
    for (const download of downloads.values()) clearTimeout(download.timer);
    downloads.clear();
  });
  function reportDownload(guid) {
    const download = downloads.get(guid);
    if (!download?.done || !download.result) return;
    clearTimeout(download.timer);
    downloads.delete(guid);
    const { name, error } = download.result;
    if (error) urlBar.flash(`Download kept as ${guid}: ${error}`, 5000);
    else urlBar.flash(`Download complete: ${name}`, 3000);
  }
  client.on('Browser.downloadWillBegin', ({ guid, suggestedFilename }) => {
    if (downloads.has(guid)) return;
    downloads.set(guid, { name: suggestedFilename, result: earlyDownloads.get(guid) });
    urlBar.setStatus(`Downloading: ${suggestedFilename}`);
    // A download replaces navigation: no load event follows
    urlBar.loading = false;
  });
  client.on('Browser.downloadProgress', ({ guid, state }) => {
    const download = downloads.get(guid);
    if ((state !== 'completed' && state !== 'canceled') || !download) return;
    if (state === 'canceled') {
      clearTimeout(download.timer);
      downloads.delete(guid);
      urlBar.flash('Download canceled', 3000);
      return;
    }
    if (download.done) return;
    download.done = true;
    // A slow rename: say it finished now, and show the outcome when it comes
    download.timer = setTimeout(() => {
      urlBar.flash('Download complete', 3000);
      download.timer = setTimeout(() => downloads.delete(guid), 60_000).unref();
    }, DOWNLOAD_REPORT_WAIT).unref();
    reportDownload(guid);
  });
  urlBar.downloadSaved = result => {
    const download = downloads.get(result.guid);
    if (!download) return false;
    download.result = result;
    reportDownload(result.guid);
    return true;
  };

  // Navigation that never commits a new document must stop the spinner
  let navigation;
  async function navigate(method, params) {
    const request = navigation = {};
    const address = method === 'Page.navigate';
    if (address) urlBar.setUrl(pages ? pages.display(params.url) : params.url, true);
    else urlBar.loading = true;
    try {
      if (address && pages) params = { ...params, url: await pages.resolve(params.url) };
      const result = await client.send(method, params, 120_000);
      if (address && result.errorText) errors.record(result.loaderId, result.errorText);
      if (request === navigation && (result.errorText || (address && (!result.loaderId || result.isDownload)))) {
        if (address && (result.errorText || result.isDownload)) urlBar.setUrl(currentUrl, false);
        else urlBar.loading = false;
      }
      return result;
    } catch (err) {
      if (request === navigation) {
        pageDialog?.authFinish?.();
        urlBar.setUrl(currentUrl, false);
      }
      throw err;
    }
  }
  urlBar.navigateTo = url => navigate('Page.navigate', { url });

  async function navigateHistory(delta, epoch) {
    const { currentIndex, entries } = await client.send('Page.getNavigationHistory');
    const entry = entries[currentIndex + delta];
    if (!entry || (epoch !== undefined && epoch !== swipeEpoch)) return false;
    await noteMotion();
    if (epoch !== undefined && epoch !== swipeEpoch) return false;
    await navigate('Page.navigateToHistoryEntry', { entryId: entry.id });
    return true;
  }

  // window.find() moves the selection to each match and scrolls it into view.
  // A query with a capital letter is case-sensitive, as in Emacs.
  function findInPage(query, step, origin) {
    const selection = getSelection();
    if (origin) {
      selection.removeAllRanges();
      return scrollTo(...origin);
    }
    if (query === null) {
      // Search from the top of the viewport unless the user selected a start
      const top = selection.rangeCount ? null : document.caretRangeFromPoint(innerWidth / 2, 1);
      if (top) selection.addRange(top);
      return [scrollX, scrollY];
    }
    if (!query) return true;
    const match = selection.rangeCount && selection.getRangeAt(0).cloneRange();
    if (!step && match) selection.collapseToStart();
    const found = find(query, /\p{Lu}/u.test(query), step < 0, true);
    // A failing search stays on the last match
    if (!found && match) selection.setBaseAndExtent(match.startContainer, match.startOffset, match.endContainer, match.endOffset);
    return found;
  }
  let searchToken;
  async function startSearch() {
    const token = searchToken = {}, doc = documentToken;
    const current = () => searchToken === token && documentToken === doc;
    const evaluate = (...args) => client.send('Runtime.evaluate', {
      expression: `(${findInPage})(${JSON.stringify(args).slice(1, -1)})`, returnByValue: true,
    }).then(({ result }) => result?.value);
    // One at a time, in typing order
    let pending = evaluate(null).catch(() => null);
    const origin = pending;
    let latest;
    const restore = await urlBar.startSearch((text, step) => {
      latest = text;
      pending = pending.then(async () => {
        // Skip superseded text, but not the last query when Enter came first
        if (!current() || latest !== text) return;
        noteMotion();
        const found = await evaluate(text, step);
        if (!current()) return;
        if (latest === text) urlBar.setSearchFailed(found === false);
        captureAfterInput();
      }).catch(e => diagnostic('casty: search error:', e.message));
    });
    if (!restore) return;
    latest = undefined; // Skip queued queries while waiting to restore the viewport.
    const position = await origin;
    await pending;
    if (!current()) return;
    if (position) await evaluate(null, 0, position).catch(() => {});
    if (current()) captureAfterInput();
  }

  // The address bar and a running /shot each pause rendering
  const setPaused = pauseRender;
  let pauses = 0;
  pauseRender = (paused = true) => {
    pauses = Math.max(0, pauses + (paused ? 1 : -1));
    setPaused(pauses > 0);
  };

  // Save commands in the address bar
  let saving = false;
  async function savePage(kind) {
    if (saving || kind !== 'shot') forceCapture({ redraw: true });
    if (saving) return;
    saving = true;
    urlBar.setStatus({ pdf: 'Saving PDF…', shot: 'Saving screenshot…', mhtml: 'Saving archive…' }[kind]);
    try {
      if (kind === 'pdf') {
        const { name, pages } = await savePdf(client, { paper: loadConfig().pdfPaper });
        urlBar.flash(`Saved: ${name} (${pages} page${pages === 1 ? '' : 's'})`, 5000);
      } else if (kind === 'mhtml') {
        const { name } = await saveMhtml(client);
        urlBar.flash(`Saved: ${name}`, 5000);
      } else {
        // The capture lays the page out at its full size: show none of it
        pauseRender();
        let shot;
        try { shot = await saveShot(client, { zoom: _zoom }); }
        finally { pauseRender(false); forceCapture({ redraw: true }); }
        urlBar.flash(`Saved: ${shot.name} (${shot.width}×${shot.height})`, 5000);
      }
    } catch (e) {
      urlBar.flash(`Save failed: ${e.message}`, 5000);
    } finally { saving = false; }
  }

  let awaitingDocument = false;
  let hintsStarting = false; // Alt+F evaluate in flight: Ctrl+C or Esc cancels it

  // Execute action
  async function execAction(action, input) {
    if (action === 'quit') { process.emit('SIGINT'); return true; }
    if (action?.startsWith('zoom_')) {
      await tabs?.zoom?.({ zoom_in: '+', zoom_out: '-', zoom_reset: 'reset' }[action]);
      return true;
    }
    if (action === 'url_bar') {
      resetInputTargets();
      pointerEpoch++;
      pendingMotion = null;
      cancelHoverCapture();
      pauseRender();
      // Editing must not block the input queue that supplies its keystrokes.
      urlBar.startEditing().then(async (url) => {
        pauseRender(false);
        // Navigation: the screencast shows the new page as it paints
        if (!url) return forceCapture({ redraw: true });
        if (url.command === 'zoom') return tabs?.zoom?.(url.value);
        if (url.command === 'bookmark') {
          try {
            const added = await tabs.bookmark(currentUrl);
            urlBar.flash(added ? 'Bookmark saved' : 'Already bookmarked', 2500);
          } catch (err) {
            urlBar.flash('Bookmark failed: ' + err.message, 3500);
          }
          return forceCapture({ redraw: true });
        }
        if (url.command === 'drop') {
          if (!urlBar.hidden && !pageDialog && !crashed && !pressedButtons) {
            choosingDrop = true;
            urlBar.setStatus('Click the drop target or press Esc to cancel');
          }
          return forceCapture({ redraw: true });
        }
        if (url.command === 'touch') {
          cancelTouch();
          const enabled = !touchMode;
          try {
            await client.send('Emulation.setTouchEmulationEnabled', { enabled, maxTouchPoints: 1 });
            touchMode = enabled;
            urlBar.flash(enabled ? 'Touch on' : 'Touch off', 2000);
          } catch (err) {
            urlBar.flash('Touch unavailable: ' + err.message, 3000);
          }
          return forceCapture({ redraw: true });
        }
        if (url.command === 'stop') {
          const request = navigation;
          await client.send('Page.stopLoading');
          if (request === navigation) {
            navigation = null;
            urlBar.setUrl(currentUrl, false);
          }
          return forceCapture({ redraw: true });
        }
        if (url.command === 'reload' || url.command === 'reload!') return execAction(url.command);
        if (url.command) return savePage(url.command);
        // A screencast started while the navigation is under way never
        // delivers frames: have the stream running first
        await noteMotion();
        await urlBar.navigateTo(url);
      }).catch(e => diagnostic('casty: navigate error:', e.message));
      return true;
    }
    if (action === 'back' || action === 'forward') {
      await navigateHistory(action === 'back' ? -1 : 1);
      return true;
    }
    if (action === 'reload' || action === 'reload!' || action === 'home') {
      if (!crashed) await noteMotion();
      if (action !== 'home') await navigate('Page.reload', action === 'reload!' ? { ignoreCache: true } : {});
      else void urlBar.navigateTo(toURL(loadConfig().homeUrl)).catch(err => diagnostic('casty: navigate error:', err.message));
      return true;
    }
    // A crashed renderer answers no evaluation until it is reloaded.
    if (crashed && ['copy', 'search', 'hints'].includes(action)) return true;
    if (action === 'copy') {
      copyEpoch++;
      const text = await getSelection(client);
      if (text && !input?.abandoned) {
        clipboardWrite(text);
        const chars = [...text.slice(0, 160)];
        urlBar.flash(`Copied: ${chars.slice(0, 40).join('')}${chars.length > 40 || text.length > 160 ? '...' : ''}`, STATUS_DISPLAY_MS);
      }
      return true;
    }
    if (action === 'paste') {
      pasteFromClipboard();
      return true;
    }
    if (action === 'search') {
      resetInputTargets();
      // Searching must not block the input queue that supplies its keystrokes.
      startSearch().catch(e => diagnostic('casty: search error:', e.message));
      return true;
    }
    if (action === 'hints') {
      resetInputTargets();
      hintsStarting = true;
      try { await hintMode.start(client); }
      finally { hintsStarting = false; }
      return true;
    }
    return false;
  }

  const inputQueue = [];
  // A reversal resets edge ticks. Keep the current probe if it could navigate.
  function reversesSwipe(current, next) {
    return next?.kind === 'horizontal' && next.cb !== current.cb && next.report[4] === 'M' &&
      +next.report[2] > 0 && +next.report[3] > 0 && !onTabRow(+next.report[3]) &&
      !swipe.reachesThreshold(current.count);
  }
  function swipeInterrupted(current) {
    return reversesSwipe(current, inputQueue[0]) ||
      inputQueue.some(item => item.kind !== 'horizontal' && !item.hover);
  }
  let processingInput = false;
  let running = null, stallTimer; // The input being handled: { input, since, abandon }
  const INPUT_STALL = 1000;
  let switchingTab = null;
  let interruptClose = null;
  let quitRequested = false;
  const CONTINUOUS_MAX_AGE = 150; // Discard reports delayed by a busy renderer.

  let pageDialog = null;
  urlBar.receivePageRelease = str => {
    if (pageDialog) deferDialogRelease(str);
    else { inputQueue.push({ ...decodeInput(str), pageRelease: true }); void drainInput(); }
  };
  function forgetRelease(mask) {
    if (tabs?.releaseOwners?.get(mask) === urlBar) tabs.releaseOwners.delete(mask);
  }
  urlBar.cancelPress = mask => {
    if (mask === MOUSE_BUTTONS[MOUSE_BTN_LEFT].mask) cancelTouch();
    if (pressedButtons & mask) {
      const cb = MOUSE_BUTTONS.findIndex(button => button.mask === mask);
      // Stay outside the emulated screen even at fractional DPR. The page
      // suppresses clicks synthesized by pointer capture at this release.
      if (pageDialog) deferDialogRelease(`\x1b[<${cb};-1;-1m`);
      else void dispatchMouse(client, 'mouseReleased', -16, -16, MOUSE_BUTTONS[cb].name, 0, pressedButtons & ~mask).catch(() => {});
      pressedButtons &= ~mask;
    }
    if (linkPress && MOUSE_BUTTONS[linkPress.cb]?.mask === mask) linkPress = null;
    forgetRelease(mask);
  };
  urlBar.releaseOwnership = () => {
    for (const button of MOUSE_BUTTONS) forgetRelease(button.mask);
  };
  // Pair a press already sent to Chrome with its first real release, even if
  // the release was in the same terminal read as the press that opened the dialog.
  function deferDialogRelease(str) {
    const release = str.match(/^\x1b\[<(\d+);-?\d+;-?\d+m$/);
    if (!release) return;
    const mask = MOUSE_BUTTONS[+release[1] & ~28]?.mask;
    if (pageDialog.heldButtons & mask) {
      pageDialog.heldButtons &= ~mask;
      forgetRelease(mask);
      pageDialog.releases.push({ ...decodeInput(str), pageRelease: true });
    }
  }

  function expireQueuedPaste(queue = inputQueue) {
    const pending = pendingPasteTarget();
    if (pending && queue.some(input => input.bind === pending)) discardPaste();
  }
  function discardQueuedInput() {
    expireQueuedPaste();
    inputQueue.length = 0;
  }

  const BROWSER_COMMANDS = new Set(['url_bar', 'back', 'forward', 'reload', 'home']);
  function isBrowserCommand({ action, report, cb }) {
    if (action) return BROWSER_COMMANDS.has(action) || (!!tabs && action.startsWith('tab_'));
    return report?.[4] === 'M' && cb === MOUSE_BTN_LEFT && (onTabRow(+report[3]) || mouseCell(+report[3], _cellH) === 1);
  }
  // A page that blocks its renderer holds up its own input, but not a later
  // browser command. Input still waiting for that page is dropped with it.
  function interruptStall() {
    clearTimeout(stallTimer);
    if (!running) return;
    const index = inputQueue.findIndex(isBrowserCommand);
    if (index < 0) return;
    // A pending link release still finishes its handoff in handleInput's finally.
    const wait = running.since + INPUT_STALL - Date.now();
    if (wait > 0) {
      stallTimer = setTimeout(interruptStall, wait).unref();
      return;
    }
    const dropped = inputQueue.splice(0, index);
    // Markers belong to a key or paste that is still arriving, maybe the command.
    inputQueue.unshift(...dropped.filter(input => input.bind));
    releaseKeys();
    for (const { report, cb } of dropped) {
      const mask = report?.[4] === 'm' && MOUSE_BUTTONS[cb]?.mask;
      if (mask && pressedButtons & mask) urlBar.cancelPress(mask);
    }
    hintMode.cancel();
    running.input.abandoned = true;
    running.abandon();
  }

  // A prompt and the upload dialog edit text in the address bar
  const editsText = dialog => dialog?.type === 'prompt' || dialog?.type === 'file';
  function openDialog(type, message, defaultPrompt, resolve, details) {
    if (choosingDrop) urlBar.clearStatus();
    choosingDrop = false;
    hintMode.cancel();
    resetInputTargets();
    pageDialog = { type, resolve, replying: false, heldButtons: pressedButtons, releases: [], ...details };
    invalidateSwipe();
    barButtons = 0;
    for (const input of inputQueue) if (input.str) deferDialogRelease(input.str);
    discardQueuedInput();
    pointerEpoch++;
    if (pageDialog.drop) pageDialog.drop.pointerEpoch = pointerEpoch;
    pendingMotion = null;
    cancelHoverCapture();
    urlBar.cancelEditing();
    urlBar.setDialog(type === 'file' ? 'prompt' : type, type === 'beforeunload' ? 'Leave this page? Unsaved changes may be lost.' : message, defaultPrompt, pageDialog.auth?.line);
    urlBar.completePath = type === 'file';
    tabs?.dialogChanged?.();
  }
  function closeDialog() {
    resetInputTargets();
    inputQueue.push(...pageDialog.releases);
    pageDialog = null;
    urlBar.setDialog(null);
    tabs?.dialogChanged?.();
    void drainInput();
    captureAfterInput();
  }
  // Page.navigate can still be pending here. Like a JS dialog, handle the
  // input immediately, but answer only the Fetch session that requested it.
  urlBar.enableAuth = () => enableHttpAuth(client, () => mainFrameId, (origin, finish) => {
    if (pageDialog || urlBar.editing || crashed || switchingTab) return null;
    const auth = authInput(origin, credentials => {
      pageDialog.finishedByUser = true;
      finish(credentials);
    }, resetInputTargets, () => urlBar.render());
    openDialog('auth', '', '', null, { auth, authFinish: finish });
    return () => {
      auth.clear();
      if (pageDialog?.auth !== auth) return;
      pageDialog.authFinish = null;
      if (pageDialog.finishedByUser || urlBar.hidden) closeDialog();
      else {
        // A server timeout must not turn the rest of a password into page keys.
        resetInputTargets();
        urlBar.render();
      }
    };
  });
  urlBar.cancelAuth = () => {
    if (!pageDialog?.auth) return;
    if (pageDialog.authFinish) {
      pageDialog.finishedByUser = true;
      pageDialog.authFinish();
    } else closeDialog();
  };

  // Dialogs casty opened itself: Chrome is not waiting for an answer
  const ownDialog = () => pageDialog?.type === 'media' || pageDialog?.type === 'file';
  urlBar.cancelMedia = () => {
    if (ownDialog()) answerDialog(false);
  };
  // Without interception headless cancels every file chooser
  client.on('Page.fileChooserOpened', ({ mode, backendNodeId }) => {
    if (urlBar.hidden) return;
    urlBar.cancelMedia();
    if (pageDialog) return;
    const multiple = mode === 'selectMultiple';
    openDialog('file', multiple ? 'Upload files' : 'Upload file', '', null, { multiple, backendNodeId });
  });
  urlBar.requestMedia = (origin, kinds) => {
    if (urlBar.hidden || pageDialog || urlBar.editing) return false;
    const devices = kinds.map(kind => kind === 'audio' ? 'microphone' : 'camera').join(' and ');
    return new Promise(resolve => openDialog('media', origin + ' requests ' + devices, '', resolve));
  };
  client.on('Page.javascriptDialogOpening', ({ type, message, defaultPrompt }) => {
    // A page prompt must never take over an in-progress password.
    if (pageDialog?.auth) {
      client.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
      return;
    }
    urlBar.cancelMedia();
    openDialog(type, message, defaultPrompt);
  });
  client.on('Page.javascriptDialogClosed', ({ result } = {}) => {
    if (pageDialog?.type === 'beforeunload' && result === false) urlBar.setUrl(currentUrl, false);
    if (pageDialog && !pageDialog.auth && !ownDialog()) closeDialog();
  });

  function ignoresHintLabel(input) {
    return input.key?.event === 3 || input.key?.location;
  }
  function isHintKey(input) {
    return ignoresHintLabel(input) || (!input.action && (isHintLabel(input.str) || isHintBackspace(input.str)));
  }
  function isPageKey(input) {
    return input.key && !input.action && input.str !== '\x1b' && input.str !== '\x03';
  }

  async function drainInput() {
    if (!ready) return;
    if (processingInput) {
      // A single terminal read can contain a whole stalled burst.
      const next = inputQueue[0];
      if (!lineScroll && running && (next?.kind === 'wheel' || next?.kind === 'horizontal') &&
          next.str === running.input.str) {
        running.firstWheelTime ??= next.time;
      }
      return;
    }
    processingInput = true;
    try {
      while (inputQueue.length && ready) {
        const first = inputQueue[0];
        if (awaitingDocument && !urlBar.hidden && keyOwner() === pageTarget) {
          // A new tab's placeholder cannot receive the intended keystrokes.
          // Let a subsequent browser command (e.g. Alt+L) interrupt the wait.
          const hints = first.action === 'hints';
          if (hints || isPageKey(first)) {
            const continues = hints ? isHintKey : isPageKey;
            const next = inputQueue.findIndex((e, i) => i > 0 && !e.bind && !e.hover && !continues(e));
            if (next < 0) break;
            for (const entry of inputQueue.splice(0, next)) if (entry.bind) bindInputTarget(entry);
            if (hints && ['\x03', '\x1b'].includes(inputQueue[0].str)) inputQueue.shift();
            continue;
          }
        }
        const input = inputQueue.shift();
        if (input.keyTarget && input.keyTarget.keyOwner !== keyOwner()) continue;
        if (urlBar.hidden && tabs && !input.pageRelease) {
          if (input.str) tabs.forward(input.press ? input : input.token ?? input.str);
          continue;
        }
        if (!acceptPress(input)) continue;
        if ((input.kind === 'wheel' || input.kind === 'horizontal') && Date.now() - input.time > CONTINUOUS_MAX_AGE) {
          traceMouse('input-discarded', { kind: input.kind, age: Date.now() - input.time });
          continue;
        }
        try {
          if (input.bind) { bindInputTarget(input); continue; }
          await new Promise((resolve, reject) => {
            running = { input, since: Date.now(), abandon: resolve };
            (input.paste !== undefined ? insertPaste(input.paste, input.target.pasteOwner) : handleInput(input)).then(resolve, reject);
            if (inputQueue.length) interruptStall(); // A command can arrive in the same read.
          });
          // Only drain overflow from a live stream behind a matching wheel.
          // Keep isolated bursts and stalled renderers at the single-event cap.
          if (running.firstWheelTime !== undefined && inputQueue.length === 1 && !input.abandoned) {
            const next = inputQueue[0];
            const overflow = next.count * SCROLL_DELTA - WHEEL_MAX_DELTA;
            if (overflow > 0 && next.str === input.str && running.firstWheelTime < next.time &&
                Date.now() - running.since <= CONTINUOUS_MAX_AGE && client.sendMousePair) {
              next.extra = Math.min(overflow, WHEEL_MAX_DELTA);
            }
          }
        }
        catch (e) {
          // Chrome can hold the initiating event until the user answers the dialog.
          if (!pageDialog || !/^CDP timeout: Input\.dispatch(?:Mouse|Key)Event$/.test(e.message))
            diagnostic('casty: input error:', e.message);
        } finally { running = null; }
      }
    } finally { clearTimeout(stallTimer); processingInput = false; }
  }

  function onTabRow(row) {
    const last = tabs?.row();
    return last && mouseCell(row, _cellH) === last;
  }

  function choosesTab({ action, report, cb }) {
    if (action === 'tab_new' || action === 'tab_next' || action === 'tab_previous') return true;
    if (report?.[4] !== 'M' || cb !== 0 || !onTabRow(+report[3])) return false;
    const hit = tabs.hit(mouseCell(+report[2], _cellW), false);
    return hit?.name === 'tab_select' || hit?.name === 'tab_new';
  }

  async function dropFile(drop, files) {
    const { x, y } = drop;
    const current = () => !urlBar.hidden && !pageDialog && drop.documentToken === documentToken && drop.pointerEpoch === pointerEpoch;
    // Drag coordinates are CSS pixels even with an emulated viewport scale.
    const data = { items: [], files, dragOperationsMask: 1 };
    let entered = false;
    try {
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        if (type !== 'dragOver') {
          const node = await client.send('DOM.getNodeForLocation', { x, y });
          if (node.backendNodeId !== drop.node) throw new Error('Drop target changed');
        }
        if (!current()) throw new Error('Page changed');
        await client.send('Input.dispatchDragEvent', { type, x, y, data });
        entered = type !== 'drop';
      }
      if (current()) captureAfterInput();
    } catch (err) {
      if (entered) void client.send('Input.cancelDragging').catch(() => {});
      if (current()) urlBar.flash('Drop failed: ' + err.message, 3000);
    }
  }

  function userAnswer(accept) {
    const chooser = pageDialog?.type === 'file' && pageDialog.backendNodeId;
    if (!accept && chooser) void cancelChooser(client, chooser).catch(() => {});
    return answerDialog(accept);
  }

  async function answerDialog(accept) {
    const dialog = pageDialog;
    if (dialog.replying) {
      if (!accept && dialog.type === 'file') closeDialog();
      return;
    }
    dialog.replying = true;
    if (dialog.type === 'media') {
      closeDialog();
      dialog.resolve(accept);
      return;
    }
    if (dialog.type === 'file') {
      const text = urlBar.text;
      urlBar.cancelCompletion();
      const { files, error } = accept ? await resolveUploads(text, dialog.multiple) : {};
      if (dialog !== pageDialog) return;
      if (text !== urlBar.text) { dialog.replying = false; return; }
      if (error) {
        dialog.replying = false;
        urlBar.setDialogMessage(error);
        return;
      }
      // A wildcard can match more than intended, and some pages upload at once
      if (files?.length > 1 && dialog.confirmed !== urlBar.text) {
        dialog.confirmed = urlBar.text;
        dialog.replying = false;
        urlBar.setDialogMessage(`Upload ${files.length} files? Enter again`);
        return;
      }
      closeDialog();
      if (files && dialog.drop) return void dropFile(dialog.drop, files);
      if (files) client.send('DOM.setFileInputFiles', { files, backendNodeId: dialog.backendNodeId }).then(() => {
        urlBar.flash(`Selected: ${files.length === 1 ? files[0].slice(files[0].lastIndexOf('/') + 1) : files.length + ' files'}`, 3000);
        captureAfterInput();
      }, e => urlBar.flash(`Upload failed: ${e.message}`, 5000));
      return;
    }
    const params = dialog.type === 'prompt' && accept ? { accept, promptText: urlBar.text } : { accept };
    client.send('Page.handleJavaScriptDialog', params)
      .catch(e => diagnostic('casty: dialog error:', e.message))
      .finally(() => { dialog.replying = false; });
  }

  function decodeInput(token) {
    const report = token.match(MOUSE_REPORT);
    let key = report ? null : parseInput(token);
    // Arrow and function key presses can omit both the event and modifiers.
    if ((keyboardFlags & 2) && key?.code && !key.event && token.startsWith('\x1b[')) {
      key = { ...key, event: 1, id: key.code };
    }
    let str = key?.event === 3 ? token : (key?.sequence ?? token);
    if (key?.textOnly) key = 'text';
    let action;
    if (!report && key?.event !== 3) {
      if (key && key !== 'text') {
        action = keyToAction[toKeyName(key)];
        if (!action && key.layout) action = keyToAction[toKeyName({ ...key, key: key.layout })];
      }
      // Text needed on this layout ([, @, {) wins, as in legacy input. Other
      // composed characters (©, ∞) still allow an Alt binding on their key.
      if (key?.composed && (!action || /^[ -~]$/.test(key.composed))) {
        str = key.composed;
        key = 'text';
        action = undefined;
      }
      action ??= rawBindings[str];
    }
    return { token, str, report, cb: report ? +report[1] & ~28 : -1, key, action };
  }

  // Bind in queue order, after earlier inputs may have switched focus.
  function acceptPress({ press, key }) {
    if (!press || key.event === 3) return true;
    if (key.event === 1) press.owner = keyOwner();
    return press.owner === keyOwner();
  }

  function queueInput(token, keyTarget, forwarded) {
    if (quitRequested || (keyTarget && !ownsKey(keyTarget))) return;
    // Ignore other terminated OSC replies and Kitty
    // graphics reply (a late transport probe answer). A lone "\x1b]" or
    // "\x1b_" is Alt+] / Alt+_ and stays a key.
    if (token.length > 2 && (token.startsWith('\x1b]') || token.startsWith('\x1b_'))) return;
    const input = forwarded ?? decodeInput(token);
    const { key } = input;
    if (!forwarded && token === '\x1b[O') physicalKeys.clear();
    // Without flag 8 these three keys need not have matching releases.
    const tap = !(keyboardFlags & 8) && ['Enter', 'Tab', 'Backspace'].includes(key?.key);
    if (!forwarded && (keyboardFlags & 2) && key?.event && !tap) {
      const press = physicalKeys.get(key.id);
      if (key.event === 3) {
        physicalKeys.delete(key.id);
        input.press = press;
      } else if (press) {
        // Ghostty and WezTerm can repeat a press without marking it as a repeat.
        if (press.shortcut || input.action) return;
        key.event = 2;
        input.press = press;
      } else {
        if (key.event === 2) return;
        input.press = { shortcut: !!input.action };
        physicalKeys.set(key.id, input.press);
      }
    }
    if (input.key?.event === 3) {
      if (!(keyboardFlags & 2) || pageDialog) return;
      // A page key must not stay down while an edge listener waits for a wheel.
      if (interruptWheel && heldKeys.has(key.id)) interruptWheel(false);
      (switchingTab || inputQueue).push(input);
      return;
    }
    if (input.key?.event === 2 && input.action) return;
    if (keyTarget) input.keyTarget = keyTarget;
    const { str, report: mouse, cb, action } = input;
    const focusChange = input.key?.key === 'Tab' || (mouse?.[4] === 'M' && cb >= 0 && cb <= 2);
    if (focusChange || str === '\x1b' || str === '\x1b]' || str === '\x03') {
      cancelClipboard();
      for (let i = inputQueue.length - 1; i >= 0; i--) {
        if (inputQueue[i].action === 'paste') inputQueue.splice(i, 1);
      }
    }
    // A wheel release carries no distance. Drop it before it can replace
    // a queued reverse tick or add to a same-direction burst.
    if ((cb === MOUSE_SCROLL_UP || cb === MOUSE_SCROLL_DOWN) && mouse[4] === 'm') return;
    const horizontal = cb === MOUSE_SCROLL_LEFT || cb === MOUSE_SCROLL_RIGHT;
    if ((horizontal || cb === MOUSE_SCROLL_UP || cb === MOUSE_SCROLL_DOWN) && mouse[4] === 'M'
      && !wheelAxis.accept(horizontal, Date.now())) {
      traceMouse('wheel-off-axis', { cb });
      return;
    }
    const hover = cb === MOUSE_BTN_MOTION || (cb >= 32 && cb <= 34 && !pressedButtons && !tabs?.releaseOwners?.size);
    if (!horizontal && !hover) interruptWheel?.(false);
    // Quitting must work even while Chrome is stalled. Ctrl+C cancels the
    // address bar or hint mode instead (handled in order via the queue),
    // also one still queued or starting (Ctrl+Q always quits).
    const mode = action === 'hints' || action === 'url_bar' || action === 'search';
    const cancelUI = str === '\x03' && (switchingTab || urlBar.editing || urlBar.menuIndex >= 0 || hintMode.active
      || choosingDrop || pageDialog || hintsStarting || inputQueue.some(i => i.mode));
    if (cancelUI && !switchingTab) input.cancelOnly = true;
    if (action === 'quit' && !cancelUI) {
      quitRequested = true;
      discardQueuedInput();
      pendingMotion = null;
      process.emit('SIGINT');
      return;
    }
    // The queue waits for the Alt+F evaluate, so cancel it from here
    if ((hintsStarting || hintMode.selecting) && !pageDialog && (str === '\x03' || str === '\x1b')) {
      void hintMode.cancel();
      return;
    }
    const owners = tabs?.releaseOwners;
    const mask = MOUSE_BUTTONS[cb]?.mask;
    const owner = owners?.get(mask);
    if (str === '\x1b[O') {
      copyEpoch++;
      wheelAxis = new WheelAxis();
      // A drag can still belong to a hidden tab or a blocked dialog.
      if (owners) for (const [button, tab] of owners) tab.cancelPress(button);
      if (pageDialog) {
        pageDialog.pressedAction = null;
        return;
      }
    } else if (mouse?.[4] === 'm') {
      if (owner) {
        owners.delete(mask);
        owner.receivePageRelease(str);
        return;
      }
    } else if (cb === MOUSE_BTN_MOTION && owners?.size) {
      // The terminal reports no buttons down, including presses from a different tab.
      for (const [button, tab] of owners) tab.cancelPress(button);
    } else if (owner) {
      owner.cancelPress(mask); // A new press also proves the previous release was lost.
    }
    if (switchingTab) {
      // Drop hover motion and cap queued events so a stalled tab_close cannot grow unboundedly.
      if (hover) return;
      if (switchingTab.length < 1024 || choosesTab(input)) {
        switchingTab.push(input);
        if (interruptClose && choosesTab(input)) interruptClose(switchingTab.length - 1);
      }
      return;
    }
    // SIGWINCH can precede the debounced viewport update. Invalidate the
    // old input target before a key or click can use the previous layout.
    if (pageDialog?.auth) urlBar.refreshDialogWidth();
    if (pageDialog && !acceptPress(input)) return;
    if (pageDialog?.auth && !mouse && !action?.startsWith('tab_')) {
      if (str === '\x1b' || str === '\x03') urlBar.cancelAuth();
      else if (action === 'paste') pasteFromClipboard();
      else if (!action && !(key?.event === 2 && (str === '\r' || str === '\n'))) pageDialog.auth.key(str);
      return;
    }
    // A dialog can block the CDP input command already being processed.
    if (pageDialog?.type === 'media' && input.key?.key === 'F2' && !input.key.modifiers) {
      answerDialog(true);
      return;
    }
    if (pageDialog?.type === 'media' && (str === '\r' || str === '\n')) return;
    if (pageDialog && (str === '\r' || str === '\n' || str === '\x1b' || str === '\x03')) {
      userAnswer(pageDialog.type === 'alert' || str === '\r' || str === '\n');
      return;
    }
    // A same-site tab can share the renderer blocked by another tab’s dialog.
    const editWord = urlBar.editing && str === '\x17';
    if (editWord && editsText(pageDialog)) { urlBar.handleInput(str); return; }
    if (!editWord && action?.startsWith('tab_') && tabs && (pageDialog || (processingInput && tabs.hasDialog()))) {
      void switchTab(action).catch(e => diagnostic('casty: tab input error:', e.message));
      return;
    }
    if (pageDialog) {
      if (!mouse) {
        if (editsText(pageDialog)) {
          if (action === 'paste') {
            pasteFromClipboard();
          } else if (action === 'copy') copyEditor();
          else if (!rawBindings[str]) urlBar.handleInput(str);
        } else urlBar.scrollDialog(str);
        return;
      }
      const button = +mouse[1] & ~28, row = +mouse[3], release = mouse[4] === 'm';
      if (pageDialog.heldButtons & MOUSE_BUTTONS[button]?.mask) {
        deferDialogRelease(str);
        return;
      }
      if (pageDialog.auth && mouseCell(row, _cellH) === 1) {
        const col = mouseCell(+mouse[2], _cellW) - urlBar.dialogInset;
        if (!release && button === MOUSE_BTN_LEFT && col > 0) pageDialog.auth.click(col);
        return;
      }
      if (button === MOUSE_BTN_LEFT) {
        const hit = mouseCell(row, _cellH) === 1 && urlBar.dialogActionAt(mouseCell(+mouse[2], _cellW));
        if (!release && !hit && editsText(pageDialog) && mouseCell(row, _cellH) === 1)
          urlBar.handleClick(mouseCell(+mouse[2], _cellW));
        const pressed = pageDialog.pressedAction;
        pageDialog.pressedAction = release ? null : hit;
        if (release) barButtons &= ~1;
        else if (hit) barButtons |= 1;
        if (release && hit && hit === pressed) { userAnswer(hit === 'accept'); return; }
      }
      if (onTabRow(row) || (tabPress && release)) {
        void handleInput(input).catch(e => diagnostic('casty: tab input error:', e.message));
      }
      return;
    }
    const kind = horizontal ? 'horizontal' : cb === 64 || cb === 65 ? 'wheel' : cb >= 32 && cb <= 35 ? 'motion' : null;
    input.kind = kind;
    input.mode = mode;
    input.hover = hover;
    input.time = Date.now();
    input.count = 1;
    // Keep the latest continuous report. Same-direction wheel reports add up
    // so fast scrolling travels the full distance; a reversal replaces them.
    // Presses, releases, and keys remain ordered and are never coalesced.
    if (horizontal) {
      if (interruptWheel && !inputQueue.length && running && reversesSwipe(running.input, input)) {
        interruptWheel(false);
      }
      const last = inputQueue.at(-1);
      if (last?.kind === kind && last.report[1] === mouse[1] && last.report[4] === mouse[4] &&
          sameMouseCell(mouse[2], last.report[2], _cellW) && sameMouseCell(mouse[3], last.report[3], _cellH) &&
          input.time - last.time <= CONTINUOUS_MAX_AGE) {
        last.str = str;
        last.report = mouse;
        last.count += 1;
        last.time = input.time;
        return;
      }
    } else if (kind) {
      let targets = 0, releases = 0;
      for (let i = inputQueue.length - 1; i >= 0; i--) {
        const previous = inputQueue[i];
        // Under pressure, let plain letter releases through identical wheel
        // ticks. Keep all key events in order and never cross a press.
        if (processingInput && kind === 'wheel' && previous.key?.event === 3 && !targets && releases < 4 &&
            cb === +mouse[1] && previous.press && !previous.press.shortcut &&
            !previous.key.modifiers && previous.key.code?.startsWith('Key')) {
          releases++;
          continue;
        }
        if (!previous.kind || previous.kind === 'horizontal') break;
        if (previous.kind === kind) {
          if (kind === 'wheel' && mouse[1] !== previous.report[1] && ((+mouse[1] ^ +previous.report[1]) & 28)) break;
          if (releases && previous.str !== str) break;
          if (kind === 'motion' && mouse[1] !== previous.report[1]) break;
          // Keep one real intermediate point for a left drag. Never carry it
          // across another action or build a backlog of motion reports.
          if (cb === 32 && !hover && i === inputQueue.length - 1 && mouse[4] === 'M' && previous.report[4] === 'M') {
            if (previous.via && previous.via.time !== input.time) input.via = previous.via;
            else if (previous.time < input.time) input.via = previous;
            else if (previous.time === input.time) {
              // In one tick keep report 2, 4, 8, ... once a later endpoint
              // exists. Blink exposes both through getCoalescedEvents().
              // Never link an unbounded chain of earlier samples.
              const n = previous.count;
              input.count = n + 1;
              input.via = n > 1 && !(n & (n - 1))
                ? { report: previous.report, time: previous.time } : previous.via;
            }
          }
          if (kind === 'wheel' && (targets || !sameMouseCell(mouse[2], previous.report[2], _cellW) ||
              !sameMouseCell(mouse[3], previous.report[3], _cellH))) {
            // Avoid carrying deltas between scrollers. Keep at most three
            // recent targets even when the pointer moves throughout a stall.
            if (++targets < 3) continue;
            inputQueue.splice(i, 1);
            break;
          }
          if (kind === 'wheel' && cb === previous.cb && input.time - previous.time <= CONTINUOUS_MAX_AGE) {
            // Bounded (wheelDelta): a stalled renderer must not cause one huge jump later
            input.count = Math.min(previous.count + 1, Math.ceil(queuedWheelLimit / wheelStep()));
          }
          if (i === inputQueue.length - 1) inputQueue.pop();
          else inputQueue.splice(i, 1);
          break;
        }
      }
    }
    // While labels are still unavailable, correct the draft before a
    // one-letter match gets a chance to click the wrong element.
    if (awaitingDocument && !action && isHintBackspace(str) && inputQueue[0]?.action === 'hints') {
      const index = inputQueue.findLastIndex(entry => !entry.hover && !entry.bind && !ignoresHintLabel(entry));
      if (index === 0) return;
      const entry = inputQueue[index];
      if (isHintLabel(entry.str)) {
        entry.str = entry.str.slice(0, -1);
        if (!entry.str) inputQueue.splice(index, 1);
        return;
      }
    }
    inputQueue.push(input);
    if (running && isBrowserCommand(input)) interruptStall();
  }

  // Earlier input may still be opening an editor or selecting a tab.
  function incomingInputTarget() {
    const target = {};
    if (switchingTab || inputQueue.length || !ready) {
      receiveTargetedInput({ bind: target });
    } else { target.keyOwner = keyOwner(); target.pasteOwner = pasteTarget(); }
    return target;
  }

  function bindInputTarget(input) {
    const owner = keyOwner();
    input.bind.keyOwner = owner === pageTarget && input.document !== documentToken ? null : owner;
    input.bind.pasteOwner = input.bind.keyOwner && pasteTarget();
    if (!input.bind.pasteOwner && pendingPasteTarget() === input.bind) discardPaste();
  }

  function receiveTargetedInput(input) {
    if (switchingTab) { switchingTab.push(input); return; }
    if (input.bind) input.document = documentToken;
    if (pageDialog) {
      if (input.bind) bindInputTarget(input);
      else if (input.target.pasteOwner && input.target.pasteOwner === pasteTarget()) {
        if (pageDialog.auth) pageDialog.auth.insert(input.paste);
        else urlBar.insertText(input.paste);
      }
    } else {
      if (input.paste) interruptWheel?.(false);
      inputQueue.push(input);
      void drainInput();
    }
  }

  async function switchTab(name, id) {
    const held = [];
    for (const input of inputQueue.splice(0)) {
      if (input.pageRelease) inputQueue.push(input);
      else held.push(input);
    }
    switchingTab = held;
    function selected(destination) {
      if (switchingTab !== held) return;
      switchingTab = null;
      interruptClose = null;
      if (destination === null) {
        // A canceled handoff must not replay earlier input into a dialog.
        expireQueuedPaste(held);
        held.length = 0;
        return;
      }
      for (const input of held) {
        const event = input.keyTarget || input.press ? input : input.token ?? input.str ?? input;
        if (destination) destination.receive(event);
        else tabs.forward(event);
      }
      held.length = 0;
    }
    let result;
    try { result = await tabs.act(name, id, selected); }
    catch (err) { selected(null); throw err; }
    if (result === 'closing') {
      if (switchingTab !== held) return;
      // A deliberate tab change supersedes typeahead for the eventual successor.
      interruptClose = index => {
        expireQueuedPaste(held.splice(0, index));
        selected();
      };
      const index = held.findIndex(choosesTab);
      if (index >= 0) interruptClose(index);
    } else if (result === false) {
      selected(null);
      if (!urlBar.hidden) urlBar.flash('Tab switch failed', STATUS_DISPLAY_MS);
    } else {
      selected();
    }
  }

  function keyOwner() {
    if (pageDialog || hintsStarting || hintMode.active) return uiTarget;
    if (urlBar.menuIndex >= 0) return urlBar.menuTarget;
    return urlBar.editing ? uiTarget : pageTarget;
  }

  function ownsKey(target) {
    if (!target) return false;
    if (target.keyOwner !== undefined) return target.keyOwner === keyOwner();
    // A bind marker follows the input through an explicit tab handoff.
    return (switchingTab || inputQueue).some(entry => entry.bind === target);
  }

  function pasteTarget() {
    if (urlBar.hidden || hintMode.active || urlBar.menuIndex >= 0) return null;
    if (pageDialog?.auth) {
      urlBar.refreshDialogWidth();
      return pageDialog.auth.editable() ? uiTarget : null;
    }
    if (pageDialog && (!editsText(pageDialog) || pageDialog.replying)) return null;
    return urlBar.editing ? uiTarget : pageTarget;
  }

  async function insertPaste(text, target) {
    if (!text || !target || target !== pasteTarget()) return;
    if (urlBar.editing) urlBar.insertText(text);
    else if (!crashed) {
      noteMotion();
      const doc = documentToken;
      await pasteText(client, mainFrameId, text, () => doc === documentToken && target === pasteTarget() && !crashed);
      captureAfterInput();
    }
  }

  function pasteFromClipboard() {
    const target = pasteTarget();
    if (!target) return;
    urlBar.clipboardReads++;
    readClipboard(urlBar, text => {
      urlBar.clipboardReads--;
      if (target !== pasteTarget()) return;
      if (text === null) urlBar.flash('Clipboard unavailable', STATUS_DISPLAY_MS);
      else enqueuePaste(text, { pasteOwner: target });
    });
  }

  function enqueuePaste(text, target = incomingInputTarget()) {
    if (!text || !target) return;
    receiveTargetedInput({ paste: text, target });
  }

  function copyEditor() {
    if (!urlBar.text) return;
    clipboardWrite(urlBar.text);
    if (!pageDialog) urlBar.flash('Copied', 1500);
  }

  const terminal = {
    encodedEscape: !!(keyboardFlags & (1 | 8)),
    key: queueInput, paste: enqueuePaste, destination: incomingInputTarget, currentTarget: pasteTarget, ownsKey, knownKey: parseInput,
    flush: drainInput, editing: () => urlBar.editing, authenticating: () => !!pageDialog?.auth, queryingSize,
  };
  urlBar.ready = (value = true) => { ready = value; if (ready) void drainInput(); };
  urlBar.waitForDocument = value => { awaitingDocument = value; if (!value) void drainInput(); };
  urlBar.receive = event => {
    if (typeof event === 'string') queueInput(event);
    else if (event.keyTarget || event.press) queueInput(event.token ?? event.str, event.keyTarget, event);
    else return receiveTargetedInput(event);
    void drainInput();
  };
  urlBar.setActive = active => {
    urlBar.setHidden(!active);
    if (!active) urlBar.cancelAuth();
    else if (pageDialog?.auth) urlBar.render();
    if (active && crashed) urlBar.setStatus(crashMessage);
    if (!active) {
      invalidateSwipe();
      choosingDrop = false;
      cancelTouch();
      expireQueuedPaste();
      if (!ready || awaitingDocument) {
        // The destination never became ready. Only releases for an existing
        // page press still belong to it when the transition rolls back.
        const releases = inputQueue.filter(input => input.pageRelease);
        inputQueue.length = 0;
        inputQueue.push(...releases);
      }
      urlBar.cancelMedia();
      resetInputTargets();
    }
    setInputReceiver(terminal, active);
    clearTimeout(_motionTimer);
    _motionTimer = null;
    if (!active) {
      if (pageDialog?.type !== 'prompt') urlBar.cancelEditing();
      urlBar.setMenu(-1);
      urlBar.clearStatus();
      clearTimeout(_captureTimer);
      cancelHoverCapture();
      pointerEpoch++;
      pendingMotion = null;
      barButtons = 0;
      tabPress = linkPress = null;
      if (pageDialog) pageDialog.pressedAction = null;
      hintMode.cancel();
    }
  };

  function viewportPoint(col, row) {
    return pixelMouse() ? pixelToViewport(col, row, _cellH, _zoom) : cellToPixel(col, row, _cellW, _cellH, _zoom);
  }

  async function handleInput(input) {
    const epoch = copyEpoch;
    const { str, count = 1, time = Date.now(), report, cb, key, action, press: keyPress, pageRelease: ownedRelease, cancelOnly } = input;
    if (str === '\x1b[O') {
      swipe = new HistorySwipe();
      // A press in the same read may only now have reached Chrome.
      for (const { mask } of MOUSE_BUTTONS) if (pressedButtons & mask) urlBar.cancelPress(mask);
      lastClickButton = tabPress = linkPress = pendingMotion = null;
      barButtons = 0;
      releaseKeys();
      return;
    }
    if (key?.event === 3) {
      const down = heldKeys.get(key.id);
      if (!down) return;
      heldKeys.delete(key.id);
      noteMotion();
      await dispatchKey(client, { ...down, modifiers: key.modifiers }, 3);
      if (down.key === ' ') void takePageCopy(epoch);
      captureAfterInput();
      return;
    }
    if (!report && noteImeText(key === 'text' ? str : key?.text) && pageCaret) urlBar.setPageCaret(pageCaret);
    const mask = MOUSE_BUTTONS[cb]?.mask || 0;
    const col = +report?.[2], row = +report?.[3];
    const release = report?.[4] === 'm';
    const press = report?.[4] === 'M';
    const onBar = col > 0 && mouseCell(row, _cellH) === 1;
    const barCol = mouseCell(col, _cellW);
    if (report && mouseTraceFile) {
      traceMouse('mouse-report', { button: +report[1], x: col, y: row, release, editing: urlBar.editing, hints: hintMode.active });
    }
    if (choosingDrop && (!report || (press && mask && (onBar || onTabRow(row) || cb !== MOUSE_BTN_LEFT)))) {
      cancelDrop();
      if (str === '\x1b' || str === '\x03') return;
    }
    const pageRelease = release && (ownedRelease || (pressedButtons & mask));
    const onTabs = report && onTabRow(row);
    // A drag that began on the page stays the page's over the tab row
    const pageDrag = !pageDialog && cb >= 32 && cb <= 34 && (pressedButtons & MOUSE_BUTTONS[cb & 3]?.mask);
    if ((onTabs || (tabPress && release)) && !pageRelease && !pageDrag) {
      if (press) linkPress = null;
      const item = onTabs && tabs.hit(barCol, cb === 1);
      if (press && (cb === 0 || cb === 1)) tabPress = item;
      if (release) {
        const chosen = tabPress;
        tabPress = null;
        if (chosen && item && chosen.name === item.name && chosen.id === item.id) {
          await switchTab(item.name, item.id);
        }
      }
      return;
    }
    if (urlBar.editing && str === '\x17') { urlBar.handleInput(str); return; }
    if (tabs && action?.startsWith('tab_')) { await switchTab(action); return; }
    // Hint mode active → route all input to hint mode
    if (hintMode.active && !pageRelease) {
      const target = pageTarget;
      const rest = await hintMode.handleInput(str);
      if (rest && pageTarget === target && !urlBar.hidden) inputQueue.unshift(decodeInput(rest));
      return;
    }

    if (release && (barButtons & mask) && !pageRelease) {
      barButtons &= ~mask;
      return;
    }
    if (press && mask) barButtons &= ~mask;
    if (onBar && cb === 2 && press) {
      barButtons |= mask;
      releaseKeys();
      urlBar.setMenu(urlBar.menuIndex < 0 ? 0 : -1);
      return;
    }
    // The bar row is not page area: its release is swallowed above too
    if (onBar && cb === 1 && press) {
      barButtons |= mask;
      return;
    }
    if (urlBar.menuIndex >= 0 && !pageRelease) {
      let action;
      if (!report) action = urlBar.menuKey(str);
      else if (press && mask) {
        barButtons |= mask;
        if (onBar && cb === MOUSE_BTN_LEFT) action = urlBar.menuAt(barCol);
        urlBar.setMenu(-1);
      }
      if (action) {
        if (urlBar.menuIndex >= 0) urlBar.setMenu(-1);
        urlBar.cancelEditing();
        await execAction(action);
      }
      return;
    }
    // A page click leaves address editing and continues to the browser.
    if (urlBar.editing && cb === MOUSE_BTN_LEFT && press && !onBar && col > 0 && row > 0) {
      urlBar.cancelEditing();
    }

    // URL bar editing → handle copy/paste here, rest goes to URL bar
    if (urlBar.editing && !pageRelease) {
      if (report) {
        if (cb === MOUSE_BTN_LEFT && press && onBar) urlBar.handleClick(barCol);
        return;
      }
      if (action === 'paste') {
        pasteFromClipboard();
        return;
      }
      if (action === 'copy') {
        copyEditor();
        return;
      }
      // The search key, wherever it is bound, also finds the next match
      if (urlBar.search && action === 'search') urlBar.handleInput('\x13');
      else if (!rawBindings[str]) urlBar.handleInput(str);
      return;
    }

    if (crashed && report && !onBar && cb !== MOUSE_BACK && cb !== MOUSE_FORWARD) return;
    if (report) {
      let captureMouseInput = false;
      const motion = cb >= 32 && cb <= 35;
      if (onBar && !pressedButtons && (motion || cb === MOUSE_SCROLL_UP || cb === MOUSE_SCROLL_DOWN)) return;
      const { x, y } = viewportPoint(col, row);
      if (!motion) {
        // CDP serializes pointer commands. Queue the last throttled move
        // before a page press without waiting for another timer or reply.
        if (pendingMotion && press && mask && !onBar && !touchMode && !choosingDrop) {
          const move = pendingMotion;
          void dispatchMouse(client, 'mouseMoved', move.x, move.y, 'none', 0, 0, move.modifiers).catch(() => {});
        }
        pendingMotion = null;
        clearTimeout(_motionTimer);
        _motionTimer = null;
        cancelHoverCapture();
      }

      let modifiers = modifierBits({ shift: !!(+report[1] & 4), alt: !!(+report[1] & 8), ctrl: !!(+report[1] & 16) });
      if (choosingDrop && !onBar && press && cb === MOUSE_BTN_LEFT) {
        const drop = { x: Math.floor(x), y: Math.floor(y), documentToken, pointerEpoch };
        choosingDrop = false;
        urlBar.clearStatus();
        const node = await client.send('DOM.getNodeForLocation', { x: drop.x, y: drop.y }).catch(() => null);
        if (urlBar.hidden || pageDialog || drop.documentToken !== documentToken || drop.pointerEpoch !== pointerEpoch) return;
        if (!node?.backendNodeId) return urlBar.flash('No drop target', 2000);
        openDialog('file', 'Drop file', '', null, { drop: { ...drop, node: node.backendNodeId } });
        return;
      }
      if (!onBar && press && MOUSE_BUTTONS[cb]) {
        let pickerOpen;
        try { pickerOpen = await client.nativePickerOpen?.(); } catch {}
        if (input.abandoned) return; // Its release is gone.
        if (pickerOpen) {
          noteMotion();
          await dispatchKey(client, { key: 'Escape', code: 'Escape', keyCode: 27 });
          captureAfterInput();
          return;
        }
      }
      if (tabs && !onBar && press && (cb === 1 || (cb === 0 && (modifiers & 2)))) {
        // On macOS Chrome uses Command for a new tab and Control for a context menu.
        let macLink = false;
        if (cb === 0 && process.platform === 'darwin') {
          const { result } = await client.send('Runtime.evaluate', {
            expression: `(${webLinkAt})(${x}, ${y})`, returnByValue: true,
          }).catch(() => ({}));
          if (urlBar.hidden || pageDialog || input.abandoned) return;
          macLink = !!result?.value;
        }
        if (cb === 1 || process.platform !== 'darwin' || macLink) linkPress = { cb, macLink, background: !(modifiers & 8) };
      }
      if (linkPress?.cb === cb && linkPress.macLink) modifiers = (modifiers & ~2) | 4;

      // Click on line 1 → open address bar
      if (onBar && cb === MOUSE_BTN_LEFT && press) {
        barButtons |= mask;
        await execAction('url_bar');
        return;
      }

      if (cb === MOUSE_BACK || cb === MOUSE_FORWARD) {
        if (!release) await execAction(cb === MOUSE_BACK ? 'back' : 'forward');
        return;
      }
      const extra = modifiers ? 0 : input.extra;
      if (cb === MOUSE_SCROLL_LEFT || cb === MOUSE_SCROLL_RIGHT) {
        if (release || col <= 0 || row <= 0) return;
        const direction = cb === MOUSE_SCROLL_LEFT ? -1 : 1;
        swipe.update(time, direction, onBar ? 'bar' : 'page');
        if (swipe.navigated) return;
        const gesture = swipeEpoch;
        let atEdge = onBar;
        if (!onBar) {
          noteMotion();
          // Skip the page listener if a queued action already rules out history navigation.
          if (modifiers || swipe.vertical || swipeInterrupted(input)) {
            await dispatchScroll(client, x, y, direction * wheelDelta(count), 0, modifiers, extra);
            atEdge = false;
          } else {
            const edge = observeHorizontalWheel(client, x, y, direction, !!extra);
            const interrupted = new Promise(resolve => { interruptWheel = resolve; });
            try {
              await dispatchScroll(client, x, y, direction * wheelDelta(count), 0, modifiers, extra);
              atEdge = !swipeInterrupted(input) && await Promise.race([edge, interrupted]);
            } finally { interruptWheel = null; }
          }
          captureMouseInput = true;
        }
        if (gesture === swipeEpoch && !pageDialog && swipe.accumulate(!modifiers && atEdge, count)) {
          swipe.navigated = await navigateHistory(direction, gesture);
        }
      } else if (cb === MOUSE_SCROLL_UP || cb === MOUSE_SCROLL_DOWN) {
        swipe.update(time, 0, onBar ? 'bar' : 'page');
        noteMotion();
        await dispatchScroll(client, x, y, 0, (cb === MOUSE_SCROLL_UP ? -1 : 1) * wheelDelta(count), modifiers, extra);
        captureMouseInput = true;
      } else if (MOUSE_BUTTONS[cb]) {
        // Before dispatching: no new capture may start and queue ahead of the
        // release (on an animating page captures run back to back)
        noteMotion();
        const { name: button, mask } = MOUSE_BUTTONS[cb];
        if (cb === MOUSE_BTN_LEFT && (touching || (touchMode && press && !modifiers && !pressedButtons))) {
          if (release) {
            touching = false;
            pressedButtons &= ~mask;
            forgetRelease(mask);
            await touch('touchEnd');
            void takePageCopy(epoch);
          } else if (!touching) {
            touching = true;
            pressedButtons |= mask;
            tabs?.releaseOwners?.set(mask, urlBar);
            try { await touch('touchStart', { x, y }); }
            catch (err) { cancelTouch(); throw err; }
          }
          captureAfterInput();
          return;
        }
        if (release) {
          forgetRelease(mask);
          const held = pressedButtons & mask;
          pressedButtons &= ~mask;
          const link = linkPress?.cb === cb ? linkPress : null;
          // A press casty swallowed (hints, editor, dialog) has no page
          // release; a deferred or handed-over one was already accounted for
          if (!held && !link && !pageRelease) return;
          let linked = false;
          try {
            // A failed handoff must still release the button in Chrome
            if (link) linked = await tabs?.beginLink?.(link.background).then(() => true, e => diagnostic('casty: link handoff failed:', e.message));
            await dispatchMouse(client, 'mouseReleased', x, y, button, cb === MOUSE_BTN_LEFT ? lastClickCount : 1, pressedButtons, modifiers);
            if (cb === MOUSE_BTN_LEFT && held) void takePageCopy(epoch);
          } finally {
            if (linked) await tabs?.endLink?.();
            if (link === linkPress) linkPress = null;
          }
        } else {
          // Detect double/triple click by timing and position
          const MULTI_CLICK_MS = 400;
          const MULTI_CLICK_PX = 5;
          if (cb === MOUSE_BTN_LEFT && cb === lastClickButton && time - lastClickTime < MULTI_CLICK_MS
              && Math.abs(x - lastClickX) < MULTI_CLICK_PX
              && Math.abs(y - lastClickY) < MULTI_CLICK_PX) {
            lastClickCount = Math.min(lastClickCount + 1, 3);
          } else {
            lastClickCount = 1;
          }
          lastClickTime = time;
          lastClickButton = cb;
          lastClickX = x;
          lastClickY = y;
          pressedButtons |= mask;
          tabs?.releaseOwners?.set(mask, urlBar);
          try {
            await dispatchMouse(client, 'mousePressed', x, y, button, lastClickCount, pressedButtons, modifiers);
          } catch (err) {
            if (!pageDialog) {
              pressedButtons &= ~mask;
              forgetRelease(mask);
              lastClickButton = linkPress = null;
            }
            throw err;
          }
        }
        captureMouseInput = true;
      } else if (motion) {
        if (cb === MOUSE_BTN_MOTION && pressedButtons) {
          for (const { mask } of MOUSE_BUTTONS) if (pressedButtons & mask) urlBar.cancelPress(mask);
        }
        const held = MOUSE_BUTTONS[cb & 3];
        // Only a press received by casty can start a browser drag. Terminals
        // can report motion with a stale button state after focus changes.
        if (held && (pressedButtons & held.mask)) {
          noteMotion();
          if (touching && held.name === 'left') await touch('touchMove', { x, y });
          else {
            const via = input.via;
            const first = via && client.sendMousePair && Date.now() - via.time <= CONTINUOUS_MAX_AGE
              ? viewportPoint(+via.report[2], +via.report[3]) : null;
            await dispatchMouse(client, 'mouseMoved', x, y, held.name, 0, pressedButtons, modifiers, first);
          }
          captureMouseInput = true;
        } else {
          noteMotion();
          pendingMotion = { x, y, modifiers };
          scheduleMotion();
        }
      }
      if (captureMouseInput) captureAfterInput();
      return;
    }

    if (cancelOnly) return;
    if (action && await execAction(action, input)) return;
    if (crashed) return;

    // Not a casty action → pass through to Chrome
    if (key === 'text') {
      noteMotion();
      // One ASCII character is a key press; other text (Japanese, pastes,
      // several keys in one read) is inserted as is
      const key = printableKey(str);
      if (key) await dispatchKey(client, key);
      else await client.send('Input.insertText', { text: str });
      captureAfterInput();
    } else if (key) {
      const event = keyPress ? key.event : 0;
      if (event === 2 && !heldKeys.has(key.id)) return;
      if (event === 1) heldKeys.set(key.id, key);
      noteMotion();
      await dispatchKey(client, key, event);
      if (key.key === 'Enter' || (!event && key.key === ' ')) void takePageCopy(epoch);
      // Leaving fullscreen with Esc is browser UI, which headless lacks
      if (event !== 2 && key.key === 'Escape' && !key.modifiers) {
        void client.send('Runtime.evaluate', {
          expression: 'document.fullscreenElement && document.exitFullscreen()',
        }).catch(() => {});
      }
      captureAfterInput();
    }
  }

  // Allow updating cell dimensions after resize
  urlBar.updateCellSize = (w, h, nextZoom) => {
    traceMouse('mouse-geometry', { cellWidth: w, cellHeight: h, zoom: nextZoom });
    cancelTouch();
    cancelDrop();
    // Hint letters left in a read must not become page keys
    if (hintMode.active) pageTarget = {};
    hintMode.cancel();
    pointerEpoch++;
    for (let i = inputQueue.length - 1; i >= 0; i--) {
      if (inputQueue[i].kind) inputQueue.splice(i, 1);
    }
    pendingMotion = null;
    cancelHoverCapture();
    _cellW = w;
    _cellH = h;
    _zoom = nextZoom;
    urlBar.setPageCaret(pageCaret);
  };

  urlBar.setActive(initiallyActive);
  return urlBar;
}
