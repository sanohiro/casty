// One stdin stream per casty window. Only decoded events have a tab destination.
import { reportedScheme } from './appearance.js';
import { awaitingPlacement, foregroundReply, frameAcknowledged, placementAcknowledged } from './kitty.js';
const ESC = '\x1b', OSC52 = ESC + ']52;', KITTY = ESC + '_G';
const PASTE_START = ESC + '[200~', PASTE_END = ESC + '[201~';
const KEY_WAIT = 50, REPLY_TIMEOUT = 1000, PASTE_IDLE = 1000, PASTE_RETENTION = 30000;
// A person may have to grant permission before the terminal sends its first byte.
const CLIPBOARD_PERMISSION_WAIT = 60_000;
const CONTROL = /[\x00-\x1f\x7f]/;
const MAX_PAYLOAD = 16 * 1024 * 1024;

// A two-byte introducer can itself be an Alt key. Once parameters arrive it
// is a control sequence and can wait for its final byte independently.
const PARTIAL = /^\x1b(?:O|_|P(?:>(?:\|[^\x07\x1b]*\x1b?)?)?|\](?:5(?:2)?)?|\[[<?\d;:\-]*)?$/;
const ESC_OR_ALT_KEY = /^\x1b.?$/su;
const TOKEN = /(?:\x1b\]52;|\x1b_G|\x1bP>\|[^\x07\x1b]*\x1b\\|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[<\d+;-?\d+;-?\d+[Mm]|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[ -~]|\x1b(?![\x03\x11\x1b])[\x00-\x7f]|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f]+)/yu;
export const MOUSE_REPORT = /^\x1b\[<(\d+);(-?\d+);(-?\d+)([Mm])$/;
const SIZE_REPLY = /^\x1b(?:\[(?:[46];\d+;\d+t|\d+;\d+R|\?[\d;]*c)|\]1337;ReportCellSize=[^\x07\x1b]*(?:\x07|\x1b\\))$/;
const CELL_REPLY = '\x1b]1337;ReportCellSize=';
// A cell size reply split across reads would otherwise decode as Alt+] and
// text. Its head ESC ]1337; is no plausible typing, so it is a reply at any
// time (one can arrive after its query timed out); a shorter prefix only
// while a query runs.
const CELL_HEAD = '\x1b]1337;';
const cellPrefix = bytes => CELL_REPLY.startsWith(bytes) ||
  (bytes.startsWith(CELL_REPLY) && /^[^\x07\x1b]*\x1b?$/.test(bytes.slice(CELL_REPLY.length)));
const partialCellReply = bytes => bytes.length > 2 && cellPrefix(bytes) &&
  (bytes.startsWith(CELL_HEAD) || receiver?.queryingSize());
let themeListener;
export function onThemeChange(listener) { themeListener = listener; }
const colorPrefix = /^\x1b\]1(?:[01](?:;[^\x07\x1b]*\x1b?)?)?$/;
const DEVICE_ATTRIBUTES = /^\x1b\[\?[\d;]*c$/;
// A layer reply can split after its first key, before the image ID.
const GRAPHICS_REPLY = /^\x1b_G(?:e=[Tp]|z=-?\d+|i=\d+)(?:[,;]|$)/;

const clipboardQueue = [];
let clipboard, reply, lateReply;

export function readClipboard(owner, receive) {
  clipboardQueue.push({ owner, receive });
  nextClipboard();
}

function nextClipboard() {
  if (clipboard || !clipboardQueue.length) return;
  clipboard = clipboardQueue.shift();
  clipboard.timer = setTimeout(() => finishClipboard(null), CLIPBOARD_PERMISSION_WAIT).unref();
  process.stdout.write(OSC52 + 'c;?\x07');
}

function finishClipboard(text) {
  const request = clipboard;
  clearTimeout(request.timer);
  clipboard = null;
  const receive = request.receive;
  request.receive = request.owner = null;
  receive?.(text);
  nextClipboard();
}

export function cancelClipboardReads(owner) {
  // There is no request ID on the wire. Reserve a canceled query's slot.
  if (clipboard?.owner === owner) {
    clipboard.receive = clipboard.owner = null;
    if (reply?.read === clipboard) reply.parts.length = 0;
  }
  for (let i = clipboardQueue.length - 1; i >= 0; i--) {
    if (clipboardQueue[i].owner === owner) clipboardQueue.splice(i, 1);
  }
}

function openReply(read, graphics = false) {
  if (read && read === clipboard) clearTimeout(read.timer);
  const timer = setTimeout(() => {
    // A timed-out clipboard payload can still end in the next terminal reads.
    if (reply.read) {
      clearTimeout(lateReply?.timer);
      lateReply = { escape: reply.escape, bytes: reply.escape ? ESC : '', timer: setTimeout(() => { lateReply = null; }, REPLY_TIMEOUT).unref() };
    }
    reply = null;
    if (read && read === clipboard) finishClipboard(null);
  }, REPLY_TIMEOUT).unref();
  reply = { read, timer, graphics, parts: [], length: 0, header: 0, escape: false };
}

// An OSC 52 selection and its base64 body contain no controls. Validate
// each part as it arrives, even when the separator is in a later read.
// header is the offset of the body, zero before ';' and -1 on error.
function clipboardEnd(frame, bytes) {
  let start = 0;
  if (!frame.header) {
    const separator = bytes.search(/[^a-z0-9]/);
    if (separator < 0) return -1;
    if (bytes[separator] !== ';') frame.header = -1;
    else {
      start = separator + 1;
      frame.header = frame.length + start;
    }
  }
  if (frame.header > 0) {
    const offset = bytes.slice(start).search(/[^A-Za-z0-9+/=]/);
    if (offset < 0) return -1;
    const end = start + offset;
    if (bytes[end] === ESC || bytes[end] === '\x07') return end;
    frame.header = -1;
  }
  return bytes.search(CONTROL);
}

function readReply(bytes) {
  const frame = reply;
  if (frame.escape) bytes = ESC + bytes;
  const keep = frame.read && frame.read === clipboard && clipboard.owner;
  const end = keep ? clipboardEnd(frame, bytes) : bytes.search(CONTROL);
  frame.timer.refresh();
  if (frame.graphics || keep) {
    const part = end < 0 ? bytes : bytes.slice(0, end);
    frame.length += part.length;
    if (frame.graphics && frame.length > 64) frame.graphics = false;
    else if (frame.length <= MAX_PAYLOAD) frame.parts.push(part);
    else { frame.parts.length = 0; finishClipboard(null); }
  }
  frame.escape = end >= 0 && bytes.slice(end) === ESC;
  if (end < 0 || frame.escape) return '';
  clearTimeout(frame.timer);
  reply = null;
  const rest = bytes.slice(end);
  const terminator = rest.startsWith(ESC + '\\') ? 2 : rest[0] === '\x07' ? 1 : 0;
  if (frame.graphics && terminator) placementAcknowledged(frame.parts.join(''));
  if (frame.read && frame.read === clipboard) {
    finishClipboard(terminator && frame.header > 0
      ? Buffer.from(frame.parts.join('').slice(frame.header), 'base64').toString() : null);
  }
  return rest.slice(terminator);
}

// After a truncated response, discard a recognizable base64 tail. Ordinary
// typing resumes even if the terminal never supplies the missing terminator.
function readLateReply(bytes) {
  const late = lateReply;
  clearTimeout(late.timer);
  lateReply = null;
  const skip = staleKeyBytes(late);
  // The previous chunks were already validated. Only a split ST needs lookbehind.
  const escape = late.escape;
  if (escape) bytes = ESC + bytes;
  const end = /^[A-Za-z0-9+/=;]*(?:\x07|\x1b\\)/.exec(bytes);
  if (end) return bytes.slice(end[0].length);
  if (late.bytes.length + bytes.length <= MAX_PAYLOAD && /^[A-Za-z0-9+/=;]*\x1b?$/.test(bytes)) {
    lateReply = late;
    late.escape = bytes.endsWith(ESC);
    bytes = (escape ? late.bytes.slice(0, -1) : late.bytes) + bytes;
    holdInputBytes(late, bytes);
    late.timer = setTimeout(() => {
      lateReply = null;
      const text = bytes.slice(staleKeyBytes(late));
      // These are base64 characters and at most one Escape. Its key wait
      // already elapsed while looking for the clipboard terminator.
      if (text.endsWith(ESC)) {
        if (text.length > 1) receiver?.key(text.slice(0, -1), late.focus);
        receiver?.key(ESC, late.focus);
      } else if (text) receiver?.key(text, late.focus);
      receiver?.flush();
    }, KEY_WAIT).unref();
    return '';
  }
  return ((escape ? late.bytes.slice(0, -1) : late.bytes) + bytes).slice(skip);
}

let receiver, listening = false, prefix, lastIntroducer;
let paste, deferredResize;

export function hasInputReceiver() { return !!receiver; }

export function setInputReceiver(next, active) {
  if (!active && next !== receiver) return;
  receiver = active ? next : null;
  if (active && !listening) {
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', read);
    process.stdin.resume();
    listening = true;
  }
}

export function deferResizeDuringPaste(resize) {
  if (!paste?.target) return false;
  deferredResize = resize;
  return true;
}

export function pendingPasteTarget() { return paste?.target; }

export function discardPaste() {
  // Drain through the closing marker so a late tail cannot type into a new tab.
  clearTimeout(paste.timer);
  paste.target = null;
  paste.parts.length = 0;
  if (deferredResize) setImmediate(deferredResize);
  deferredResize = null;
}

function endPaste(deliver) {
  const { target, parts } = paste;
  const text = deliver && target && parts.join('');
  discardPaste();
  paste = null;
  if (text) receiver?.paste(text, target);
}

function dispatch(token, context) {
  // The reply to the query after each frame (kitty.js flow control); one can
  // arrive in the middle of a paste and is never part of it
  if (DEVICE_ATTRIBUTES.test(token)) { frameAcknowledged(); return; }
  if (token === KITTY && (!paste || awaitingPlacement())) {
    openReply(null, true);
    return;
  }
  if (token.startsWith('\x1b[?997;')) {
    const scheme = reportedScheme(token);
    if (scheme && !paste) themeListener?.(scheme);
    return;
  }
  if (token.startsWith('\x1b]10;')) {
    if (!paste) foregroundReply(token);
    return;
  }
  // Late startup replies must not reach the page or a bracketed paste.
  if (token.startsWith('\x1b[?1016;') && token.endsWith('$y')) return;
  if (token.startsWith('\x1b]11;') || token.startsWith('\x1bP>|')) return;
  if (paste) {
    if (token === PASTE_END) { endPaste(true); return; }
    if (MOUSE_REPORT.test(token) || (paste.sizeQuery && SIZE_REPLY.test(token))) return;
    const stalled = Date.now() - paste.lastData >= PASTE_IDLE;
    if (stalled && (token[0] === ESC || token === '\x03' || token === '\x11')) endPaste(false);
    else {
      paste.lastData = Date.now();
      if (paste.target) {
        paste.length += token.length;
        if (paste.length > MAX_PAYLOAD) discardPaste();
        else { paste.parts.push(token); paste.timer.refresh(); }
      }
      return;
    }
  }
  // Window focus is independent of the editor or tab that saw a split CSI.
  if (token === '\x1b[I') return;
  if (token === '\x1b[O') { receiver?.key(token); return; }
  if (token === PASTE_START) {
    const target = context ? context.target : receiver?.destination();
    paste = {
      target: target?.pasteOwner === null ? null : target,
      parts: [], length: 0, lastData: Date.now(), sizeQuery: receiver?.queryingSize(),
      timer: setTimeout(discardPaste, PASTE_RETENTION).unref(),
    };
  } else if (token === OSC52) {
    openReply(context ? context.clipboard : clipboard);
  } else if (token !== PASTE_END && !SIZE_REPLY.test(token)) {
    // A release still belongs to the surface that received the press.
    // A new literal character can never inherit Esc from a different surface.
    const skip = context ? staleKeyBytes(context) : 0;
    if ((token.endsWith('m') && MOUSE_REPORT.test(token)) || (skip && receiver?.knownKey(token)?.event === 3)) receiver?.key(token);
    else if (!skip) receiver?.key(token, context?.focus);
    else if (skip < token.length && (ESC_OR_ALT_KEY.test(token) ||
        (skip === 2 && token.length === 3 && !receiver?.knownKey(token)))) receiver?.key(token.slice(skip));
  }
}

function staleKeyBytes(pending) {
  return receiver?.ownsKey(pending.focus) ? (pending.skip || 0) : pending.bytes.length;
}

function holdInputBytes(pending, bytes) {
  // Keep the entire wire sequence and remember where typing for this owner begins.
  if (!receiver?.ownsKey(pending.focus)) {
    pending.skip = pending.bytes?.length || 0;
    pending.focus = receiver?.destination();
  }
  pending.bytes = bytes;
}

function replayPrefix(pending) {
  const start = staleKeyBytes(pending);
  const keyLength = Math.min(2, pending.bytes.length);
  if (start < keyLength) receiver?.key(pending.bytes.slice(start, keyLength), pending.focus);
  const text = pending.bytes.slice(Math.max(start, keyLength));
  if (text) receiver?.key(text, pending.focus);
}

function hold(bytes, previous) {
  const pending = previous || { clipboard };
  holdInputBytes(pending, bytes);
  if (!previous) pending.target = pending.focus;
  const ambiguous = (!paste || Date.now() - paste.lastData >= PASTE_IDLE) && bytes.length <= 2 && !(receiver?.encodedEscape && (bytes === ESC || bytes === ESC + '['));
  // Keep the original key deadline when another byte or a tab switch intervenes.
  if (!previous || pending.ambiguous !== ambiguous) {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      prefix = null;
      if (ambiguous) {
        clearTimeout(lastIntroducer?.timer);
        lastIntroducer = { bytes: pending.bytes, target: pending.target, clipboard: pending.clipboard,
          timer: setTimeout(() => { lastIntroducer = null; }, REPLY_TIMEOUT).unref() };
        dispatch(pending.bytes, pending);
      } else if (PASTE_START.startsWith(pending.bytes) || (!pending.clipboard && OSC52.startsWith(pending.bytes))) {
        replayPrefix(pending);
      }
      receiver?.flush();
    }, ambiguous ? KEY_WAIT : REPLY_TIMEOUT).unref();
  }
  pending.ambiguous = ambiguous;
  prefix = pending;
}

function read(chunk) {
  let bytes = String(chunk);
  if (lateReply) bytes = readLateReply(bytes);
  let context = prefix;
  // An expired key is final. Only consume a delayed frame with a recognizable
  // header: a solicited OSC reply, a Kitty graphics reply, or a paste whose
  // original destination disappeared. Never reconstruct an Alt or arrow key.
  const late = lastIntroducer;
  lastIntroducer = null;
  if (late) {
    clearTimeout(late.timer);
    const frame = late.bytes + bytes;
    const osc = late.clipboard && late.clipboard === clipboard && (OSC52.startsWith(frame) || frame.startsWith(OSC52));
    const orphanPaste = frame.startsWith(ESC + '[20') && (PASTE_START.startsWith(frame) || frame.startsWith(PASTE_START))
      && late.target?.pasteOwner !== receiver?.currentTarget();
    // A frame's DA1 reply or a mouse report split after ESC [ (or a cell
    // size reply after ESC ]) has been taken for an Alt key already; the
    // rest must not be typed
    const cellReply = frame.startsWith(CELL_HEAD) || (receiver?.queryingSize() && late.bytes.length > 1 && cellPrefix(frame));
    if (frame.startsWith('\x1bP>|') || /^\x1b\]1[01];/.test(frame) || frame.startsWith('\x1b[?997;') || osc || orphanPaste || cellReply || GRAPHICS_REPLY.test(frame) || /^\x1b\[(?:\?(?:[\d;]*c|\d[\d;]*$)|<\d)/.test(frame)) {
      context = { ...late, focus: receiver?.destination(), skip: late.bytes.length, orphanPaste };
    }
  }
  if (context) {
    const candidate = context.bytes + bytes;
    if (context.orphanPaste && !PASTE_START.startsWith(candidate) && !candidate.startsWith(PASTE_START)) {
      clearTimeout(context.timer);
      prefix = null;
      replayPrefix(context);
      context = null;
    } else bytes = candidate;
  }
  // Legacy terminals can send pasted lines as plain text. A bare CR or a
  // single trailing LF is also the Enter key, even in the same read as typing.
  if (!context && !paste && !reply && (receiver?.editing() || receiver?.authenticating?.()) &&
      /\r\n|\n[^\r\n]/.test(bytes) &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(bytes)) {
    // Never split a legacy multiline paste across authentication fields.
    if (receiver.authenticating?.()) return;
    receiver.paste(bytes.replace(/[\r\n]+$/, ''), receiver.destination());
    return;
  }
  let pos = 0;
  while (pos < bytes.length) {
    if (reply) { bytes = readReply(pos ? bytes.slice(pos) : bytes); pos = 0; continue; }
    // A live paste carries literal text, including embedded newlines and Ctrl keys.
    let token;
    if (paste && bytes[pos] !== ESC && Date.now() - paste.lastData < PASTE_IDLE) {
      const end = bytes.indexOf(ESC, pos);
      token = end < 0 ? bytes.slice(pos) : bytes.slice(pos, end);
    } else {
      TOKEN.lastIndex = pos;
      token = TOKEN.exec(bytes)[0];
    }
    // All incomplete escape sequences fall back to an ESC or Alt token.
    if (token.length <= 2 && token[0] === ESC && bytes.length - pos <= 4096) {
      const tail = pos ? bytes.slice(pos) : bytes;
      if (PARTIAL.test(tail) || partialCellReply(tail) || colorPrefix.test(tail)) { hold(tail, context); break; }
    }
    pos += token.length;
    if (context) {
      clearTimeout(context.timer);
      prefix = null;
    }
    // Plain keys and SGR mouse reports need no reply or focus routing.
    if (!context && !paste && (token[0] !== ESC || token.startsWith('\x1b[<'))) receiver?.key(token);
    else dispatch(token, context);
    context = null;
  }
  receiver?.flush();
}

// iTerm2 started including the text grid's left margin in image placement
// in 3.7.10. Keep the old correction for unversioned point-based replies.
export function imagesUseGridMargin(version) {
  const match = /^iTerm2 (\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return major > 3 || (major === 3 && (minor > 7 || (minor === 7 && patch >= 10)));
}

// DECRQM for SGR-Pixels. Keep the existing fallback on a missing reply.
export let pixelMouseSupported;
export function readPixelMouseReply(buf) {
  const status = /\x1b\[\?1016;([0-4])\$y/.exec(buf)?.[1];
  if (status !== undefined) pixelMouseSupported = status !== '0' && status !== '4';
}

export let imageShiftX = 0;
export function setImageShift(px) { imageShiftX = px; }
