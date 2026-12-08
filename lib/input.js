// Input event handling
// Receives keyboard/mouse events via stdin raw mode and forwards them to Chrome via CDP

import { diagnostic } from './terminal-text.js';
import { toKeyName } from './keys.js';
import { toURL, UrlBar } from './urlbar.js';
import { HistorySwipe, observeHorizontalWheel } from './swipe.js';
import { HintMode } from './hints.js';
import { loadConfig } from './config.js';
import { mouseTraceFile, traceMouse } from './trace.js';
import { wrapKitty } from './kitty.js';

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
const SCROLL_DELTA      = 100; // px
const WHEEL_MAX_COALESCE = 3;  // Max queued same-direction wheel reports merged into one

// OSC 52 clipboard response timeout
const CLIPBOARD_TIMEOUT = 1000; // ms
const ESC_TIMEOUT = 50; // ms to distinguish standalone keys from split terminal replies
const PASTE_IDLE_MS = 1000; // Allow recovery when a terminal never finishes a paste.
const PASTE_RETENTION_MS = 30000;
const MAX_PASTE_SIZE = 16 * 1024 * 1024;
const PASTE_START = '\x1b[200~', PASTE_END = '\x1b[201~';
let terminalPaste;
let pasteExpiry, deferredResize;
export function deferResizeDuringPaste(resize) {
  if (!terminalPaste?.target) return false;
  deferredResize = resize;
  return true;
}
function resumeResize() {
  if (deferredResize) setImmediate(deferredResize);
  deferredResize = null;
}
function finishTerminalPaste() {
  clearTimeout(pasteExpiry);
  pasteExpiry = null;
  terminalPaste = null;
  resumeResize();
}
function expirePasteContents() {
  // An abandoned transfer must not retain megabytes or type a late tail.
  clearTimeout(pasteExpiry);
  terminalPaste.target = null;
  terminalPaste.parts.length = 0;
  pasteExpiry = null;
  resumeResize();
}

// Status message display duration
const STATUS_DISPLAY_MS = 2000;

// 1003 reports motion without a pressed button, which browser hover requires.
// Override via config.json: "mouseMode": 1002 or 1003
const TERM_PROGRAM = (process.env.TERM_PROGRAM || '').toLowerCase();
const PIXEL_MOUSE = TERM_PROGRAM === 'ghostty' && !process.env.TMUX;
const MOUSE_REPORT = /^\x1b\[<(\d+);(-?\d+);(-?\d+)([Mm])$/;
const LEADING_POINTER_MOTION = /^(?:\x1b\[<(?:3[2-9]|[45]\d|6[0-3]);-?\d+;-?\d+M)+/;
const mouseCell = (position, size) => PIXEL_MOUSE ? Math.ceil(position / size) : position;

function detectMouseMode() {
  const config = loadConfig();
  return Number(config.mouseMode) === 1002 ? 1002 : 1003;
}

export const mouseMode = detectMouseMode();
export const mouseFormat = PIXEL_MOUSE ? 'pixels' : 'cells';

// Enable mouse events (SGR 1006 format)
export function enableMouse() {
  traceMouse('mouse-mode', { tracking: mouseMode, format: mouseFormat, termProgram: TERM_PROGRAM, tmux: !!process.env.TMUX });
  process.stdout.write(`\x1b[?2004h\x1b[?${mouseMode}h\x1b[?1006h${PIXEL_MOUSE ? '\x1b[?1016h' : ''}`);
}

// Disable mouse events
export function disableMouse() {
  process.stdout.write(`\x1b[?2004l\x1b[?${mouseMode}l\x1b[?1006l${PIXEL_MOUSE ? '\x1b[?1016l' : ''}`);
}

// Aim at the terminal cell centre, expressed in viewport CSS pixels.
// row=2 is the top of the browser area (row=1 is the URL bar)
export function cellToPixel(col, row, cellWidth, cellHeight, zoom = 1) {
  return {
    x: (col - 0.5) * cellWidth / zoom,
    y: (row - 1.5) * cellHeight / zoom,
  };
}

// SGR-pixel coordinates are relative to the terminal grid, including the URL bar.
export function pixelToViewport(x, y, cellHeight, zoom = 1) {
  return { x: x / zoom, y: (y - cellHeight) / zoom };
}

// Send mouse event via CDP
async function dispatchMouse(client, type, x, y, button = 'left', clickCount = 0, buttons = 0, modifiers = 0) {
  traceMouse('pointer-send', { type, x, y, button, buttons });
  try {
    await client.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount, buttons, ...(modifiers && { modifiers }) });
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
  return /^https?:$/.test(link?.protocol) ? link.href : '';
}

// Send scroll event via CDP
async function dispatchScroll(client, x, y, deltaX, deltaY) {
  traceMouse('pointer-send', { type: 'mouseWheel', x, y, deltaX, deltaY });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY });
  traceMouse('pointer-done', { type: 'mouseWheel' });
}

// CDP modifiers bitmask: Alt=1, Ctrl=2, Meta=4, Shift=8
function modifierBits({ alt = false, ctrl = false, meta = false, shift = false } = {}) {
  return (alt ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
}

// Send key event via CDP
export async function dispatchKey(client, { key, code, keyCode, text, modifiers = 0 }) {
  const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
  // CDP handles a session's commands in order: pipeline instead of paying
  // one renderer round trip per phase of the key press.
  await Promise.all([
    client.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }),
    text && client.send('Input.dispatchKeyEvent', { type: 'char', text, key, code, modifiers }),
    client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }),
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
const CTRL_EXCLUDE = new Set([2, 7, 8, 12]); // C, H(BS), I(Tab), M(Enter)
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

const MOD_TILDE = {
  '3':  { key: 'Delete',   code: 'Delete',   keyCode: 46 },
  '5':  { key: 'PageUp',   code: 'PageUp',   keyCode: 33 },
  '6':  { key: 'PageDown', code: 'PageDown',  keyCode: 34 },
  '15': { key: 'F5',  code: 'F5',  keyCode: 116 },
  '17': { key: 'F6',  code: 'F6',  keyCode: 117 },
  '18': { key: 'F7',  code: 'F7',  keyCode: 118 },
  '19': { key: 'F8',  code: 'F8',  keyCode: 119 },
  '20': { key: 'F9',  code: 'F9',  keyCode: 120 },
  '21': { key: 'F10', code: 'F10', keyCode: 121 },
  '23': { key: 'F11', code: 'F11', keyCode: 122 },
  '24': { key: 'F12', code: 'F12', keyCode: 123 },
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
  return modifierBits({ shift: !!(n & 1), alt: !!(n & 2), ctrl: !!(n & 4), meta: !!(n & 8) });
}

for (const [suffix, info] of Object.entries(MOD_SUFFIX)) SPECIAL_KEYS['\x1bO' + suffix] = info;
for (const n of [1, 7]) SPECIAL_KEYS['\x1b[' + n + '~'] = MOD_SUFFIX.H;
for (const n of [4, 8]) SPECIAL_KEYS['\x1b[' + n + '~'] = MOD_SUFFIX.F;
for (const [i, ch] of [' ', '\\', ']', '^', '_'].entries()) {
  const info = printableKey(ch) || SPECIAL_KEYS[ch];
  CTRL_KEYS[String.fromCharCode(i ? 27 + i : 0)] = {
    ...info, text: undefined, modifiers: (info.modifiers || 0) | modifierBits({ ctrl: true }),
  };
}

// Pre-compiled regexes for parseInput (hot path)
const RE_MOD_ARROW = /^\x1b\[1;(\d+)([A-H])$/;
const RE_MOD_TILDE = /^\x1b\[(\d+);(\d+)~$/;

// Parse escape sequence into key info (with modifiers)
function parseInput(str) {
  // Exact match for special keys
  const special = SPECIAL_KEYS[str];
  if (special) return { modifiers: 0, ...special };

  // Ctrl+Key (0x01-0x1A)
  if (str.length === 1 && CTRL_KEYS[str]) return CTRL_KEYS[str];

  // Modified arrows: ESC [ 1 ; <mod> <A-H>
  let m = str.match(RE_MOD_ARROW);
  if (m) {
    const info = MOD_SUFFIX[m[2]];
    if (info) return { ...info, modifiers: modBitsFromParam(parseInt(m[1], 10)) };
  }

  // Modified special keys: ESC [ <num> ; <mod> ~
  m = str.match(RE_MOD_TILDE);
  if (m) {
    const info = MOD_TILDE[m[1]];
    if (info) return { ...info, modifiers: modBitsFromParam(parseInt(m[2], 10)) };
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
  process.stdout.write(process.env.TMUX ? wrapKitty(osc) + osc : osc);
}

// Read from clipboard via OSC 52
const clipboardQueue = [];
let clipboardReply, clipboardId = 0;
let incomingReply;
const OSC52 = '\x1b]52;';
const KITTY_REPLY = '\x1b_G';
const terminalHeaders = [OSC52, KITTY_REPLY, PASTE_START, PASTE_END];
let lateTail = null, tailTimer;
let possibleHeader;

function clipboardRead(owner) {
  return new Promise(resolve => {
    clipboardQueue.push({ owner, resolve });
    startClipboardRead();
  });
}

function startClipboardRead() {
  if (clipboardReply || !clipboardQueue.length) return;
  const read = clipboardQueue.shift();
  const finish = text => {
    clearTimeout(timer);
    clipboardReply = null;
    read.resolve?.(text);
    read.owner = null;
    read.resolve = null;
    startClipboardRead();
  };
  const timer = setTimeout(() => finish(null), CLIPBOARD_TIMEOUT);
  clipboardReply = Object.assign(read, { id: ++clipboardId, finish, timer });
  process.stdout.write('\x1b]52;c;?\x07');
}

function cancelClipboardReads(owner) {
  // OSC 52 has no request ID. Release the caller immediately, but reserve an
  // outstanding query's place on the wire until its response or timeout.
  if (clipboardReply?.owner === owner) {
    clipboardReply.resolve(null);
    clipboardReply.resolve = null;
    clipboardReply.owner = null;
    if (incomingReply?.receive === clipboardReply) incomingReply.parts.length = 0;
  }
  for (let i = clipboardQueue.length - 1; i >= 0; i--) {
    if (clipboardQueue[i].owner !== owner) continue;
    clipboardQueue.splice(i, 1)[0].resolve(null);
  }
}

// An ambiguous Esc or Alt+] can already have been delivered as a key. Keep
// recognizing its header across reads without delivering that key twice.
function forgetTerminalPrefix() {
  clearTimeout(possibleHeader?.expiry);
  clearTimeout(possibleHeader?.timer);
  possibleHeader = null;
}

function rememberTerminalPrefix(prefix, context, delivered = 0, transferred = false) {
  if (!prefix || (!transferred && !terminalHeaders.some(header => header.startsWith(prefix)))) return;
  forgetTerminalPrefix();
  const shortPrefix = transferred && (prefix === '\x1b[' || prefix === '\x1bO');
  const remaining = shortPrefix ? Math.max(1, context.deadline - Date.now()) : CLIPBOARD_TIMEOUT;
  possibleHeader = { target: context?.target, requestId: context?.requestId, prefix, delivered,
    keyDeadline: transferred ? context.deadline : null,
    afterEscape: prefix === '\x1b' && delivered > 0 };
  possibleHeader.expiry = setTimeout(forgetTerminalPrefix, remaining).unref();
}

function continueTerminalPrefix(str, emitKey) {
  const prefix = possibleHeader;
  clearTimeout(prefix.timer);
  const candidate = prefix.prefix + str;
  if (prefix.keyDeadline && prefix.prefix === '\x1b' &&
      (Date.now() >= prefix.keyDeadline || !'[O]_'.includes(str[0]))) {
    // Only a protocol reply can outlive the original tab's Escape key.
    prefix.delivered = 1;
    prefix.afterEscape = true;
  }
  if (prefix.prefix === '\x1b' && prefix.delivered) {
    // Esc was already a key. Ordinary Vim commands and punctuation are
    // immediate. Only resume an expected clipboard reply or a framed paste.
    const clipboard = prefix.requestId && str.startsWith(']');
    const graphicsReply = /^_Gi=\d+(?:,[^;\x1b]*)?;[^\x1b]*\x1b\\/.test(str);
    const framedPaste = str.startsWith('[20');
    if (!clipboard && !graphicsReply && !framedPaste) { forgetTerminalPrefix(); return { str }; }
  }
  if (prefix.afterEscape && candidate.startsWith(PASTE_START) && !candidate.includes(PASTE_END)) {
    forgetTerminalPrefix();
    return { str: candidate.slice(prefix.delivered) };
  }
  if (terminalHeaders.some(header => candidate.startsWith(header))) {
    forgetTerminalPrefix();
    return { str: candidate, resumed: prefix };
  }
  if (terminalHeaders.some(header => header.startsWith(candidate))) {
    prefix.expiry.refresh();
    prefix.prefix = candidate;
    if (prefix.delivered) {
      const delay = candidate.startsWith('\x1b[20') ? 200 : ESC_TIMEOUT;
      prefix.timer = setTimeout(() => {
        emitKey(candidate.slice(prefix.delivered));
        prefix.delivered = candidate.length;
      }, delay).unref();
    }
    return { str: '' };
  }
  forgetTerminalPrefix();
  return { str: candidate.slice(prefix.delivered), resumed: prefix.delivered ? null : prefix };
}

// Consume terminal replies, including frames split across reads or tabs.
// Only the clipboard request active at the OSC header owns its payload.
function takeTerminalReplies(str, emitKey, resumed) {
  if (lateTail !== null) {
    str = lateTail + str;
    const end = /^[A-Za-z0-9+/=;]*(?:\x07|\x1b\\)/.exec(str);
    if (!end && str && /^[A-Za-z0-9+/=;]*\x1b?$/.test(str)) {
      // A delayed tail and typed ASCII look alike until a terminator arrives.
      // Give split bytes one key interval, then deliver ordinary typing.
      lateTail = str;
      tailTimer ??= setTimeout(() => {
        const keys = lateTail;
        lateTail = tailTimer = null;
        emitKey(keys);
      }, ESC_TIMEOUT);
      return '';
    }
    clearTimeout(tailTimer);
    lateTail = tailTimer = null;
    if (end) str = str.slice(end[0].length);
  }
  let keys = '';
  while (str) {
    if (!incomingReply) {
      const start = str.search(/\x1b(?:\]52;|_G)/);
      if (start < 0) {
        const esc = str.lastIndexOf('\x1b');
        const prefix = esc >= 0 && str.slice(esc);
        if (prefix && prefix.length > 2 && OSC52.startsWith(prefix)) {
          rememberTerminalPrefix(prefix, esc === 0 && resumed ? resumed : { requestId: clipboardReply?.id });
          if (clipboardReply?.owner) clipboardReply.timer.refresh();
          return keys + str.slice(0, esc);
        }
        return keys + str;
      }
      keys += str.slice(0, start);
      const clipboard = str.startsWith(OSC52, start);
      str = str.slice(start + (clipboard ? OSC52.length : KITTY_REPLY.length));
      const timer = setTimeout(() => {
        lateTail = incomingReply.escape ? '\x1b' : '';
        incomingReply = null;
      }, CLIPBOARD_TIMEOUT);
      const receive = resumed && start === 0 && resumed.requestId !== clipboardReply?.id ? null : clipboardReply;
      resumed = null;
      incomingReply = { receive: clipboard ? receive : null, parts: [], length: 0, escape: false, timer };
    }
    const frame = incomingReply;
    frame.timer.refresh();
    if (frame.receive?.owner && frame.receive === clipboardReply) frame.receive.timer.refresh();
    if (frame.escape) { str = '\x1b' + str; frame.escape = false; }
    const end = str.search(/[\x00-\x1f\x7f]/);
    if (frame.receive?.owner && frame.receive === clipboardReply) {
      frame.length += end < 0 ? str.length : end;
      if (frame.length <= MAX_PASTE_SIZE) frame.parts.push(end < 0 ? str : str.slice(0, end));
      else {
        frame.receive.finish(null);
        frame.parts.length = 0;
      }
    }
    if (end < 0) break;
    str = str.slice(end);
    if (str === '\x1b') { frame.escape = true; break; }
    clearTimeout(frame.timer);
    incomingReply = null;
    const terminator = str.startsWith('\x1b\\') ? 2 : str.startsWith('\x07') ? 1 : 0;
    if (terminator && frame.receive && frame.receive === clipboardReply) {
      const match = /^[a-z0-9]*;([A-Za-z0-9+/=]*)$/.exec(frame.parts.join(''));
      if (!frame.receive.owner) frame.receive.finish(null);
      else if (match) frame.receive.finish(Buffer.from(match[1], 'base64').toString());
    }
    str = str.slice(terminator);
  }
  return keys;
}

// Get selected text via CDP
async function getSelection(client) {
  try {
    const { result } = await client.send('Runtime.evaluate', {
      expression: 'window.getSelection().toString()',
    });
    return result.value || '';
  } catch { return ''; }
}

// ── Main ──

// Track currentUrl locally (replacement for page.url())
// bindings: { "ctrl+q": "quit", "alt+left": "back", "alt+l": "url_bar", ... }
// noteMotion: any page input (keys, clicks, scroll, drag, pointer movement); frames come from the screencast meanwhile
// macOption: Option+char (¬) and Option+arrow (ESC b/f) come from a Mac keyboard
export function startInputHandling(client, cellWidth, cellHeight, zoom, bindings, pauseRender, forceCapture, noteMotion = () => {}, { macOption = process.platform === 'darwin', tabs, pages, ready = true, queryingSize = () => false, streamingMotion = () => false } = {}) {
  process.stdin.setRawMode(true);
  // Decode UTF-8 across chunk boundaries (split multibyte chars in pastes)
  process.stdin.setEncoding('utf8');
  process.stdin.resume();

  // Mutable cell dimensions (updated on resize via updateCellSize)
  let _cellW = cellWidth;
  let _cellH = cellHeight;
  let _zoom = zoom;

  const keyToAction = bindings;
  const urlBar = new UrlBar();
  let pageTarget = {}, editorTarget = {}, documentToken = {};
  function invalidatePasteTarget() {
    const token = terminalPaste?.target?.token;
    if (token === pageTarget || token === editorTarget) expirePasteContents();
    pageTarget = {};
    editorTarget = {};
    cancelClipboardReads(urlBar);
  }
  const swipe = new HistorySwipe();
  let barButtons = 0;
  let tabPress = null;
  let linkPress = null;
  const hintMode = new HintMode(forceCapture, noteMotion);

  // Capture after user input — immediate + delayed for Chrome rendering lag
  const INPUT_CAPTURE_DELAY = 150; // ms
  let _captureTimer = null;
  let _hoverTimer = null;
  let _hoverSettleTimer = null;
  function captureAfterInput() {
    if (streamingMotion()) return;
    forceCapture();
    clearTimeout(_captureTimer);
    _captureTimer = setTimeout(forceCapture, INPUT_CAPTURE_DELAY);
  }

  function scheduleHoverCapture() {
    if (streamingMotion()) return;
    // Refresh during motion, then again after the final pointer update settles.
    clearTimeout(_hoverSettleTimer);
    _hoverSettleTimer = setTimeout(() => {
      _hoverSettleTimer = null;
      traceMouse('hover-capture', { phase: 'settled' });
      forceCapture();
    }, INPUT_CAPTURE_DELAY);
    if (_hoverTimer) return;
    _hoverTimer = setTimeout(() => {
      _hoverTimer = null;
      traceMouse('hover-capture', { phase: 'motion' });
      forceCapture();
    }, 80);
  }

  function cancelHoverCapture() {
    clearTimeout(_hoverTimer);
    clearTimeout(_hoverSettleTimer);
    _hoverTimer = null;
    _hoverSettleTimer = null;
  }

  // Throttled mouse motion (mode 1003 generates events for every pixel)
  let pendingMotion = null;
  let interruptWheel;
  let motionInFlight = false;
  let pointerEpoch = 0;
  let pressedButtons = 0;
  let lastClickButton = null;
  let lastClickTime = 0, lastClickX = 0, lastClickY = 0, lastClickCount = 0;
  let _motionTimer = null;
  const MOTION_INTERVAL = 16; // ms (~60fps)
  function scheduleMotion() {
    if (pendingMotion && !_motionTimer && !motionInFlight) _motionTimer = setTimeout(flushMotion, MOTION_INTERVAL);
  }
  function flushMotion() {
    _motionTimer = null;
    if (pendingMotion && !motionInFlight) {
      const { x, y } = pendingMotion;
      const epoch = pointerEpoch;
      pendingMotion = null;
      motionInFlight = true;
      dispatchMouse(client, 'mouseMoved', x, y, 'none')
        .then(() => { if (epoch === pointerEpoch) scheduleHoverCapture(); }, () => {})
        .finally(() => { motionInFlight = false; scheduleMotion(); });
    }
  }

  // Track current URL locally
  let currentUrl = '';
  function showUrl(url, loading) {
    currentUrl = pages ? pages.display(url) : url;
    urlBar.setUrl(currentUrl, loading);
  }
  let mainFrameId = null;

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

  // Update URL bar on page navigation (CDP events)
  client.on('Page.frameNavigated', ({ frame }) => {
    // Frame without parentId = main frame
    if (!frame.parentId) {
      documentToken = {};
      if (urlBar.editing && !pageDialog) pageTarget = {};
      else invalidatePasteTarget();
      hintMode.cancel();
      swipe.ticks = 0;
      mainFrameId = frame.id;
      showUrl(frame.url + (frame.urlFragment ?? ''), true);
    }
  });

  // Loading complete
  client.on('Page.loadEventFired', () => {
    urlBar.loading = false;
  });
  client.on('Page.navigatedWithinDocument', ({ frameId, url }) => {
    if (frameId !== mainFrameId) return;
    showUrl(url, false); // Same-document navigation never fires loadEventFired
  });

  // Download handling (CDP events)
  client.on('Browser.downloadWillBegin', ({ suggestedFilename }) => {
    urlBar.setStatus(`Downloading: ${suggestedFilename}`);
    // A download replaces navigation: no load event follows
    urlBar.loading = false;
  });
  client.on('Browser.downloadProgress', ({ state }) => {
    if (state === 'completed') urlBar.flash('Download complete', 3000);
    else if (state === 'canceled') urlBar.flash('Download canceled', 3000);
  });

  // Navigation that never commits a new document must stop the spinner
  async function navigate(method, params) {
    urlBar.loading = true;
    try {
      if (method === 'Page.navigate' && pages) params = { ...params, url: await pages.resolve(params.url) };
      const { errorText, loaderId } = await client.send(method, params);
      if (errorText || (method === 'Page.navigate' && !loaderId)) urlBar.loading = false;
    } catch (err) {
      urlBar.loading = false;
      throw err;
    }
  }

  async function navigateHistory(delta) {
    const { currentIndex, entries } = await client.send('Page.getNavigationHistory');
    const entry = entries[currentIndex + delta];
    if (!entry) return false;
    await noteMotion();
    await navigate('Page.navigateToHistoryEntry', { entryId: entry.id });
    return true;
  }

  let awaitingDocument = false;
  let hintsStarting = false; // Alt+F evaluate in flight: Ctrl+C will cancel it

  // Execute action
  async function execAction(action) {
    if (action === 'quit') { process.emit('SIGINT'); return true; }
    if (action === 'url_bar') {
      invalidatePasteTarget();
      pointerEpoch++;
      pendingMotion = null;
      cancelHoverCapture();
      pauseRender();
      // Editing must not block the input queue that supplies its keystrokes.
      urlBar.startEditing().then(async (url) => {
        pauseRender(false);
        // Navigation: the screencast shows the new page as it paints
        if (!url) return forceCapture();
        // A screencast started while the navigation is under way never
        // delivers frames: have the stream running first
        await noteMotion();
        await navigate('Page.navigate', { url });
      }).catch(e => diagnostic('casty: navigate error:', e.message));
      return true;
    }
    if (action === 'back' || action === 'forward') {
      await navigateHistory(action === 'back' ? -1 : 1);
      return true;
    }
    if (action === 'reload' || action === 'home') {
      await noteMotion();
      if (action === 'reload') await navigate('Page.reload', {});
      else await navigate('Page.navigate', { url: toURL(loadConfig().homeUrl) });
      return true;
    }
    if (action === 'copy') {
      const text = await getSelection(client);
      if (text) {
        clipboardWrite(text);
        const chars = [...text];
        urlBar.flash(`Copied: ${chars.slice(0, 40).join('')}${chars.length > 40 ? '...' : ''}`, STATUS_DISPLAY_MS);
      }
      return true;
    }
    if (action === 'paste') {
      await pasteFromClipboard();
      return true;
    }
    if (action === 'hints') {
      invalidatePasteTarget();
      hintsStarting = true;
      try { await hintMode.start(client); }
      finally { hintsStarting = false; }
      return true;
    }
    return false;
  }

  // ESC prefix buffer: when ESC arrives alone, wait for subsequent chars.
  // On Linux terminals, Alt+Key arrives as ESC + Key (2 bytes), but async
  // handler delays can split them. 50ms is sufficient even over SSH without
  // noticeable input lag.
  // On macOS, rawBindings handle Option key directly, so this buffer
  // is primarily relevant on Linux.
  let escBuf = '';
  let escContext;
  let escTimer = null;
  const inputQueue = [];
  let processingInput = false;
  let switchingTab = null;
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
    if (pressedButtons & mask) {
      const cb = MOUSE_BUTTONS.findIndex(button => button.mask === mask);
      // Release outside the viewport, where the terminal lost the button.
      if (pageDialog) deferDialogRelease(`\x1b[<${cb};-1;-1m`);
      else void dispatchMouse(client, 'mouseReleased', -1, -1, MOUSE_BUTTONS[cb].name, 0, pressedButtons & ~mask).catch(() => {});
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

  function expireQueuedPaste() {
    const pending = terminalPaste?.target;
    if (pending && inputQueue.some(input => input.bind === pending)) expirePasteContents();
  }
  function discardQueuedInput() {
    expireQueuedPaste();
    inputQueue.length = 0;
  }

  function openDialog(type, message, defaultPrompt, resolve) {
    hintMode.cancel();
    invalidatePasteTarget();
    pageDialog = { type, resolve, replying: false, heldButtons: pressedButtons, releases: [] };
    swipe.ticks = 0;
    barButtons = 0;
    for (const input of inputQueue) if (input.str) deferDialogRelease(input.str);
    discardQueuedInput();
    pointerEpoch++;
    pendingMotion = null;
    cancelHoverCapture();
    urlBar.cancelEditing();
    urlBar.setDialog(type, type === 'beforeunload' ? 'Leave this page? Unsaved changes may be lost.' : message, defaultPrompt);
    tabs?.dialogChanged?.();
  }
  function closeDialog() {
    invalidatePasteTarget();
    inputQueue.push(...pageDialog.releases);
    pageDialog = null;
    urlBar.setDialog(null);
    tabs?.dialogChanged?.();
    void drainInput();
    captureAfterInput();
  }
  urlBar.cancelMedia = () => {
    if (pageDialog?.type === 'media') answerDialog(false);
  };
  urlBar.requestMedia = (origin, kinds) => {
    if (urlBar.hidden || pageDialog || urlBar.editing) return false;
    const devices = kinds.map(kind => kind === 'audio' ? 'microphone' : 'camera').join(' and ');
    return new Promise(resolve => openDialog('media', origin + ' requests ' + devices, '', resolve));
  };
  client.on('Page.javascriptDialogOpening', ({ type, message, defaultPrompt }) => {
    urlBar.cancelMedia();
    openDialog(type, message, defaultPrompt);
  });
  client.on('Page.javascriptDialogClosed', ({ result } = {}) => {
    if (pageDialog?.type === 'beforeunload' && result === false) urlBar.loading = false;
    if (pageDialog && pageDialog.type !== 'media') closeDialog();
  });

  async function drainInput() {
    if (processingInput || !ready) return;
    processingInput = true;
    try {
      while (inputQueue.length && ready) {
        if (awaitingDocument && inputQueue[0].action === 'hints' && !urlBar.hidden && !urlBar.editing) break;
        const input = inputQueue.shift();
        if (urlBar.hidden && tabs && !input.pageRelease) {
          if (input.str) tabs.forward(input.str);
          continue;
        }
        if ((input.kind === 'wheel' || input.kind === 'horizontal') && Date.now() - input.time > CONTINUOUS_MAX_AGE) {
          traceMouse('input-discarded', { kind: input.kind, age: Date.now() - input.time });
          continue;
        }
        try {
          if (input.bind) bindPaste(input);
          else if (input.paste !== undefined) await insertPaste(input.paste, input.target.token);
          else await handleInput(input);
        }
        catch (e) {
          // Chrome can hold the initiating event until the user answers the dialog.
          if (!pageDialog || !/^CDP timeout: Input\.dispatch(?:Mouse|Key)Event$/.test(e.message))
            diagnostic('casty: input error:', e.message);
        }
      }
    } finally { processingInput = false; }
  }

  function onTabRow(row) {
    const last = tabs?.row();
    return last && mouseCell(row, _cellH) === last;
  }

  function answerDialog(accept) {
    const dialog = pageDialog;
    if (dialog.replying) return;
    dialog.replying = true;
    if (dialog.type === 'media') {
      closeDialog();
      dialog.resolve(accept);
      return;
    }
    const params = dialog.type === 'prompt' && accept ? { accept, promptText: urlBar.text } : { accept };
    client.send('Page.handleJavaScriptDialog', params)
      .catch(e => diagnostic('casty: dialog error:', e.message))
      .finally(() => { dialog.replying = false; });
  }

  function decodeInput(str) {
    const report = str.match(MOUSE_REPORT);
    const key = report ? null : parseInput(str);
    const action = rawBindings[str] || (key && key !== 'text' ? keyToAction[toKeyName(key)] : undefined);
    return { str, report, cb: report ? +report[1] & ~28 : -1, key, action };
  }

  function queueInput(str) {
    if (quitRequested) return;
    // Ignore other terminated OSC replies and Kitty
    // graphics reply (a late transport probe answer). A lone "\x1b]" or
    // "\x1b_" is Alt+] / Alt+_ and stays a key.
    if (str.length > 2 && (str.startsWith('\x1b]') || str.startsWith('\x1b_'))) return;
    if (str === '\x1b' || str === '\x1b]' || str === '\x03') {
      cancelClipboardReads(urlBar);
      for (let i = inputQueue.length - 1; i >= 0; i--) {
        if (inputQueue[i].action === 'paste') inputQueue.splice(i, 1);
      }
    }
    const input = decodeInput(str);
    const { report: mouse, cb, action } = input;
    const horizontal = cb === MOUSE_SCROLL_LEFT || cb === MOUSE_SCROLL_RIGHT;
    const hover = cb === MOUSE_BTN_MOTION || (cb >= 32 && cb <= 34 && !pressedButtons && !tabs?.releaseOwners?.size);
    if (!horizontal && !hover) interruptWheel?.(false);
    // Quitting must work even while Chrome is stalled. Ctrl+C cancels the
    // address bar or hint mode instead (handled in order via the queue),
    // also one still queued or starting (Ctrl+Q always quits).
    const mode = action === 'hints' || action === 'url_bar';
    const ctrlCQuits = str === '\x03' && !switchingTab && !urlBar.editing && urlBar.menuIndex < 0 && !hintMode.active
      && !pageDialog && !hintsStarting && !inputQueue.some(i => i.mode);
    if (ctrlCQuits || action === 'quit') {
      quitRequested = true;
      discardQueuedInput();
      pendingMotion = null;
      process.emit('SIGINT');
      return;
    }
    // An early hint selection waits for the new document. The user can still
    // leave it, edit the address, or cancel while response headers are pending.
    if (awaitingDocument && inputQueue[0]?.action === 'hints' &&
        (action?.startsWith('tab_') || action === 'url_bar' || (mouse && !hover) || str === '\x03' || str === '\x1b')) {
      discardQueuedInput();
      if (!mouse && (str === '\x03' || str === '\x1b')) return;
    }
    if (switchingTab) {
      switchingTab.push({ str });
      return;
    }
    // A dialog can block the CDP input command already being processed.
    if (pageDialog?.type === 'media' && (str === '\x1bOQ' || str === '\x1b[12~')) {
      answerDialog(true);
      return;
    }
    if (pageDialog?.type === 'media' && (str === '\r' || str === '\n')) return;
    if (pageDialog && (str === '\r' || str === '\n' || str === '\x1b' || str === '\x03')) {
      answerDialog(pageDialog.type === 'alert' || str === '\r' || str === '\n');
      return;
    }
    const owners = tabs?.releaseOwners;
    const mask = MOUSE_BUTTONS[cb]?.mask;
    const owner = owners?.get(mask);
    if (mouse?.[4] === 'm') {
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
    // A same-site tab can share the renderer blocked by another tab’s dialog.
    const editWord = urlBar.editing && str === '\x17';
    if (editWord && pageDialog?.type === 'prompt') { urlBar.handleInput(str); return; }
    if (!editWord && action?.startsWith('tab_') && tabs && (pageDialog || (processingInput && tabs.hasDialog()))) {
      void switchTab(action);
      return;
    }
    if (pageDialog) {
      if (!mouse) {
        if (pageDialog.type === 'prompt') {
          if (action === 'paste') {
            void pasteFromClipboard().catch(err => diagnostic('casty: paste error:', err.message));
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
      if (button === MOUSE_BTN_LEFT) {
        const hit = mouseCell(row, _cellH) === 1 && urlBar.dialogActionAt(mouseCell(+mouse[2], _cellW));
        if (!release && !hit && pageDialog.type === 'prompt' && mouseCell(row, _cellH) === 1)
          urlBar.handleClick(mouseCell(+mouse[2], _cellW));
        const pressed = pageDialog.pressedAction;
        pageDialog.pressedAction = release ? null : hit;
        if (release) barButtons &= ~1;
        else if (hit) barButtons |= 1;
        if (release && hit && hit === pressed) { answerDialog(hit === 'accept'); return; }
      }
      if (onTabRow(row) || (tabPress && release)) {
        void handleInput(input).catch(e => diagnostic('casty: tab input error:', e.message));
      }
      return;
    }
    const kind = horizontal ? 'horizontal' : cb === 64 || cb === 65 ? 'wheel' : cb >= 32 && cb <= 35 ? 'motion' : null;
    Object.assign(input, { kind, mode, hover, time: Date.now(), count: 1 });
    // Keep the latest continuous report. Same-direction wheel reports add up
    // so fast scrolling travels the full distance; a reversal replaces them.
    // Presses, releases, and keys remain ordered and are never coalesced.
    if (horizontal) {
      const last = inputQueue.at(-1);
      input.cell = [mouse[1], mouseCell(+mouse[2], _cellW), mouseCell(+mouse[3], _cellH), mouse[4]].join(',');
      if (last?.cell === input.cell && input.time - last.time <= CONTINUOUS_MAX_AGE) {
        last.str = str;
        last.report = mouse;
        last.count += 1;
        last.time = input.time;
        return;
      }
    } else if (kind) {
      for (let i = inputQueue.length - 1; i >= 0 && inputQueue[i].kind && inputQueue[i].kind !== 'horizontal'; i--) {
        if (inputQueue[i].kind === kind) {
          if (kind === 'wheel' && cb === inputQueue[i].cb) {
            // Bounded: a stalled renderer must not cause one huge jump later
            input.count = Math.min(inputQueue[i].count + 1, WHEEL_MAX_COALESCE);
          }
          inputQueue.splice(i, 1);
          break;
        }
      }
    }
    inputQueue.push(input);
  }

  function enqueueInput(str) {
    // A single stdin chunk can contain both mouse reports and keyboard input.
    // Tokenize before queueing so a trackpad burst cannot hide a following key.
    const tokens = str.match(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_G[^\x1b]*\x1b\\|\x1b\[<\d+;-?\d+;-?\d+[Mm]|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO.|\x1b[^\x1b]|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f]+/g) || [];
    for (const token of tokens) queueInput(token);
    void drainInput();
  }

  function onData(chunk) {
    let data = String(chunk);
    // A moving pointer keeps mode 1003 busy even when the paste has stalled.
    // Recognize reports split across reads without refreshing either deadline.
    if (terminalPaste) {
      const paste = terminalPaste;
      const prefix = data[0] === '\x1b' ? '' : paste.restart?.prefix || paste.tail;
      if ((prefix + data).startsWith('\x1b[<')) {
        const rest = (prefix + data).replace(LEADING_POINTER_MOTION, '');
        const partial = rest.length < 48 && /^\x1b\[<[\d;-]*$/.test(rest);
        if (partial || rest.length < prefix.length + data.length) {
          if (prefix) {
            clearTimeout(escTimer);
            paste.restart = null;
            paste.tail = '';
          }
          if (partial) paste.tail = rest;
          if (partial || !rest) return;
          data = rest;
        }
      }
    }
    let str = escBuf + data;
    let resumed = escBuf ? escContext : null;
    escBuf = '';
    escContext = null;
    clearTimeout(escTimer);
    escTimer = null;

    if (!terminalPaste && possibleHeader) ({ str, resumed } = continueTerminalPrefix(str, forwardKeys));
    const now = Date.now();
    if (terminalPaste && now - terminalPaste.lastChunk >= PASTE_IDLE_MS) {
      // After a stall, a new paste can replace the unfinished one. Its
      // opening marker can be split across reads just like the terminator.
      if (/^[\x03\x11\x1b]\x1b/.test(str) && !str.slice(1).replace(LEADING_POINTER_MOTION, '')) str = str[0];
      if (str === '\x03' || str === '\x11') finishTerminalPaste();
      else {
        const partial = terminalPaste;
        const restart = partial.restart ?? { target: incomingPasteTarget(), prefix: '' };
        str = restart.prefix + str;
        partial.restart = null;
        if (str.startsWith(PASTE_START)) {
          finishTerminalPaste();
          resumed = restart;
        } else if (PASTE_START.startsWith(str)) {
          partial.restart = { target: restart.target, prefix: str };
          if (str === '\x1b') {
            escTimer = setTimeout(() => {
              if (terminalPaste !== partial) return;
              finishTerminalPaste();
              rememberTerminalPrefix('\x1b', { target: null }, 1);
              enqueueInput('\x1b');
            }, ESC_TIMEOUT);
          }
          return;
        }
      }
    }
    while (str) {
      if (!terminalPaste) {
        const start = str.indexOf(PASTE_START);
        if (start < 0) { readKeys(str, resumed); return; }
        if (start) readKeys(str.slice(0, start), resumed);
        str = str.slice(start + PASTE_START.length);
        terminalPaste = { target: start === 0 && resumed ? resumed.target : incomingPasteTarget(), lastChunk: now, sizeQuery: queryingSize(), parts: [], length: 0, tail: '' };
        resumed = null;
      }
      const paste = terminalPaste;
      str = paste.tail + str;
      const end = str.indexOf(PASTE_END);
      // Keep only a possible split terminator between reads.
      const esc = str.lastIndexOf('\x1b');
      paste.tail = end < 0 && esc >= 0 && PASTE_END.startsWith(str.slice(esc)) ? str.slice(esc) : '';
      const part = str.slice(0, end < 0 ? str.length - paste.tail.length : end);
      if (part) paste.lastChunk = now;
      paste.length += part.length;
      if (paste.target && paste.length <= MAX_PASTE_SIZE) paste.parts.push(part);
      else if (paste.target) expirePasteContents();
      if (end < 0) {
        if (paste.target) {
          if (!pasteExpiry) pasteExpiry = setTimeout(expirePasteContents, PASTE_RETENTION_MS).unref();
          else if (part) pasteExpiry.refresh();
        }
        return;
      }
      finishTerminalPaste();
      if (paste.target && paste.length <= MAX_PASTE_SIZE) {
        let text = paste.parts.join('');
        // Only a size query already on the wire can interrupt this paste.
        if (paste.sizeQuery) text = text.replace(/\x1b\[(?:[46];\d+;\d+t|\?[\d;]*c)/g, '');
        enqueuePaste(text, paste.target);
      }
      str = str.slice(end + PASTE_END.length);
    }
  }

  // Resolve focus in input order. A modal or a tab switch may intervene
  // between the opening marker and the last byte of the paste.
  function incomingPasteTarget() {
    if (!switchingTab && !inputQueue.length && ready) {
      const token = pasteTarget();
      return token && { token };
    }
    const bind = { token: null };
    receivePasteEvent({ bind });
    return bind;
  }

  function bindPaste(input) {
    const token = pasteTarget();
    input.bind.token = token === pageTarget && input.document !== documentToken ? null : token;
    if (!input.bind.token && terminalPaste?.target === input.bind) expirePasteContents();
  }

  function receivePasteEvent(input) {
    if (switchingTab) { switchingTab.push(input); return; }
    if (input.bind) input.document = documentToken;
    if (pageDialog) {
      if (input.bind) bindPaste(input);
      else if (input.target.token && input.target.token === pasteTarget()) urlBar.insertText(input.paste);
    } else {
      inputQueue.push(input);
      void drainInput();
    }
  }

  function switchTab(name, id) {
    const held = [];
    for (const input of inputQueue.splice(0)) {
      if (input.pageRelease) inputQueue.push(input);
      else held.push(input);
    }
    switchingTab = held;
    function selected(destination) {
      if (switchingTab !== held) return;
      switchingTab = null;
      for (const input of held) {
        const event = input.str ?? input;
        if (destination) destination.receive(event);
        else tabs.forward(event);
      }
      held.length = 0;
    }
    return tabs.act(name, id, selected).finally(() => selected());
  }

  function pasteTarget() {
    if (urlBar.hidden || hintMode.active || urlBar.menuIndex >= 0) return null;
    if (pageDialog && (pageDialog.type !== 'prompt' || pageDialog.replying)) return null;
    return urlBar.editing ? editorTarget : pageTarget;
  }

  async function insertPaste(text, target) {
    if (!text || !target || target !== pasteTarget()) return;
    if (urlBar.editing) urlBar.insertText(text);
    else {
      noteMotion();
      await client.send('Input.insertText', { text });
      captureAfterInput();
    }
  }

  async function pasteFromClipboard() {
    const target = pasteTarget();
    if (target) await insertPaste(await clipboardRead(urlBar), target);
  }

  function enqueuePaste(text, target = incomingPasteTarget()) {
    if (!text || !target) return;
    receivePasteEvent({ paste: text, target });
  }

  function copyEditor() {
    if (!urlBar.text) return;
    clipboardWrite(urlBar.text);
    if (!pageDialog) urlBar.flash('Copied', 1500);
  }

  function forwardKeys(keys) {
    if (urlBar.hidden) tabs?.forward(keys);
    else enqueueInput(keys);
  }

  function readKeys(str, resumed) {
    str = takeTerminalReplies(str, forwardKeys, resumed);
    // Older terminals may send an entire multiline paste without delimiters.
    if (urlBar.editing && (/^[^\r\n]+\r?\n$/.test(str) || /[\r\n][^\r\n]/.test(str)) &&
        !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(str)) {
      enqueuePaste(str.replace(/[\r\n]+$/, ''));
      return;
    }
    // Hold incomplete CSI/SS3 sequences and the ambiguous Alt+] / OSC prefix.
    const lastEsc = str.lastIndexOf('\x1b');
    if (lastEsc >= 0 && /^\x1b(?:[\]_]|O|\[[<?\d;\-]*)?$/.test(str.slice(lastEsc))) {
      escBuf = str.slice(lastEsc);
      if (lastEsc) enqueueInput(str.slice(0, lastEsc));
      escContext = lastEsc === 0 && resumed ? resumed : { target: incomingPasteTarget(), requestId: clipboardReply?.id };
      escContext.deadline = Date.now() + ESC_TIMEOUT;
      escTimer = setTimeout(() => {
        escTimer = null;
        const buf = escBuf;
        escBuf = '';
        const partialPaste = buf.length > 2 && (PASTE_START.startsWith(buf) || PASTE_END.startsWith(buf));
        if (buf !== '\x1b[') rememberTerminalPrefix(buf, escContext, partialPaste ? 0 : buf.length);
        escContext = null;
        if (!partialPaste) enqueueInput(buf);
      }, ESC_TIMEOUT);
      return;
    }

    if (str) enqueueInput(str);
  }
  process.stdin.on('data', onData);

  urlBar.ready = (value = true) => { ready = value; if (ready) void drainInput(); };
  urlBar.waitForDocument = value => { awaitingDocument = value; if (!value) void drainInput(); };
  urlBar.receive = event => typeof event === 'string' ? enqueueInput(event) : receivePasteEvent(event);
  urlBar.setActive = active => {
    urlBar.setHidden(!active);
    if (!active) {
      if (awaitingDocument && inputQueue[0]?.action === 'hints') discardQueuedInput();
      else expireQueuedPaste();
      urlBar.cancelMedia();
      invalidatePasteTarget();
    }
    process.stdin.removeListener('data', onData);
    clearTimeout(_motionTimer);
    _motionTimer = null;
    if (active) {
      process.stdin.on('data', onData);
    } else {
      if (pageDialog?.type !== 'prompt') urlBar.cancelEditing();
      urlBar.setMenu(-1);
      urlBar.clearStatus();
      clearTimeout(escTimer);
      rememberTerminalPrefix(escBuf, escContext, 0, true);
      escContext = null;
      escBuf = '';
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

  async function handleInput({ str, count = 1, time = Date.now(), report, cb, key, action, pageRelease: ownedRelease }) {
    const mask = MOUSE_BUTTONS[cb]?.mask || 0;
    const col = +report?.[2], row = +report?.[3];
    const release = report?.[4] === 'm';
    const press = report?.[4] === 'M';
    const onBar = col > 0 && mouseCell(row, _cellH) === 1;
    const barCol = mouseCell(col, _cellW);
    if (report && mouseTraceFile) {
      traceMouse('mouse-report', { button: +report[1], x: col, y: row, release, editing: urlBar.editing, hints: hintMode.active });
    }
    const pageRelease = release && (ownedRelease || (pressedButtons & mask));
    const onTabs = report && onTabRow(row);
    if ((onTabs || (tabPress && release)) && !pageRelease) {
      linkPress = null;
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
      await hintMode.handleInput(str);
      return;
    }

    if (release && (barButtons & mask) && !pageRelease) {
      barButtons &= ~mask;
      return;
    }
    if (press && mask) barButtons &= ~mask;
    if (onBar && cb === 2 && press) {
      barButtons |= mask;
      urlBar.setMenu(urlBar.menuIndex < 0 ? 0 : -1);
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
        await pasteFromClipboard();
        return;
      }
      if (action === 'copy') {
        copyEditor();
        return;
      }
      if (!rawBindings[str]) urlBar.handleInput(str);
      return;
    }

    if (report) {
      let captureMouseInput = false;
      const motion = cb >= 32 && cb <= 35;
      const { x, y } = PIXEL_MOUSE
        ? pixelToViewport(col, row, _cellH, _zoom)
        : cellToPixel(col, row, _cellW, _cellH, _zoom);
      if (!motion) {
        pendingMotion = null;
        cancelHoverCapture();
      }

      let modifiers = modifierBits({ shift: !!(+report[1] & 4), alt: !!(+report[1] & 8), ctrl: !!(+report[1] & 16) });
      if (tabs && !onBar && press && (cb === 1 || (cb === 0 && (modifiers & 2)))) {
        // On macOS Chrome uses Command for a new tab and Control for a context menu.
        let macLink = false;
        if (cb === 0 && process.platform === 'darwin') {
          const { result } = await client.send('Runtime.evaluate', {
            expression: `(${webLinkAt})(${x}, ${y})`, returnByValue: true,
          }).catch(() => ({}));
          macLink = !!result?.value;
        }
        linkPress = { cb, macLink, background: !(modifiers & 8) };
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
      if (cb === MOUSE_SCROLL_LEFT || cb === MOUSE_SCROLL_RIGHT) {
        if (release || col <= 0 || row <= 0) return;
        const direction = cb === MOUSE_SCROLL_LEFT ? -1 : 1;
        swipe.update(time, direction, onBar ? 'bar' : 'page');
        if (swipe.navigated) return;
        let atEdge = onBar;
        if (!onBar) {
          noteMotion();
          const edge = !swipe.vertical && observeHorizontalWheel(client, x, y, direction);
          const interrupted = new Promise(resolve => { interruptWheel = resolve; });
          try {
            await dispatchScroll(client, x, y, direction * SCROLL_DELTA * Math.min(count, WHEEL_MAX_COALESCE), 0);
            atEdge = !inputQueue.some(item => item.kind !== 'horizontal' && !item.hover) && await Promise.race([edge, interrupted]);
          } finally { interruptWheel = null; }
          captureMouseInput = true;
        }
        if (!pageDialog && swipe.accumulate(atEdge, count)) {
          swipe.navigated = await navigateHistory(direction);
        }
      } else if (cb === MOUSE_SCROLL_UP || cb === MOUSE_SCROLL_DOWN) {
        swipe.update(time, 0, onBar ? 'bar' : 'page');
        noteMotion();
        await dispatchScroll(client, x, y, 0, (cb === MOUSE_SCROLL_UP ? -1 : 1) * SCROLL_DELTA * count);
        captureMouseInput = true;
      } else if (MOUSE_BUTTONS[cb]) {
        // Before dispatching: no new capture may start and queue ahead of the
        // release (on an animating page captures run back to back)
        noteMotion();
        const { name: button, mask } = MOUSE_BUTTONS[cb];
        if (release) {
          forgetRelease(mask);
          pressedButtons &= ~mask;
          const link = linkPress?.cb === cb ? linkPress : null;
          if (link) await tabs?.beginLink?.(link.background);
          try {
            await dispatchMouse(client, 'mouseReleased', x, y, button, cb === MOUSE_BTN_LEFT ? lastClickCount : 1, pressedButtons, modifiers);
          } finally {
            if (link) await tabs?.endLink?.();
            if (link === linkPress) linkPress = null;
          }
        } else {
          // Detect double/triple click by timing and position
          const now = Date.now();
          const MULTI_CLICK_MS = 400;
          const MULTI_CLICK_PX = 5;
          if (cb === MOUSE_BTN_LEFT && cb === lastClickButton && now - lastClickTime < MULTI_CLICK_MS
              && Math.abs(x - lastClickX) < MULTI_CLICK_PX
              && Math.abs(y - lastClickY) < MULTI_CLICK_PX) {
            lastClickCount = Math.min(lastClickCount + 1, 3);
          } else {
            lastClickCount = 1;
          }
          lastClickTime = now;
          lastClickButton = cb;
          lastClickX = x;
          lastClickY = y;
          pressedButtons |= mask;
          tabs?.releaseOwners?.set(mask, urlBar);
          await dispatchMouse(client, 'mousePressed', x, y, button, lastClickCount, pressedButtons, modifiers);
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
          await dispatchMouse(client, 'mouseMoved', x, y, held.name, 0, pressedButtons);
          captureMouseInput = true;
        } else {
          noteMotion();
          pendingMotion = { x, y };
          scheduleMotion();
        }
      }
      if (captureMouseInput) captureAfterInput();
      return;
    }

    if (action && await execAction(action)) return;

    // Ctrl+C fallback
    if (str === '\x03') {
      process.emit('SIGINT');
      return;
    }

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
      noteMotion();
      await dispatchKey(client, key);
      // Leaving fullscreen with Esc is browser UI, which headless lacks
      if (key.key === 'Escape' && !key.modifiers) {
        await client.send('Runtime.evaluate', {
          expression: 'document.fullscreenElement && document.exitFullscreen()',
        }).catch(() => {});
      }
      captureAfterInput();
    }
  }

  // Allow updating cell dimensions after resize
  urlBar.updateCellSize = (w, h, nextZoom) => {
    traceMouse('mouse-geometry', { cellWidth: w, cellHeight: h, zoom: nextZoom });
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
  };

  return urlBar;
}
