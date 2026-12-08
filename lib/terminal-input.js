// One stdin stream per casty window. Only decoded events have a tab destination.
const ESC = '\x1b', OSC52 = ESC + ']52;', KITTY = ESC + '_G';
const PASTE_START = ESC + '[200~', PASTE_END = ESC + '[201~';
const KEY_WAIT = 50, REPLY_TIMEOUT = 1000, PASTE_IDLE = 1000, PASTE_RETENTION = 30000;
const MAX_PAYLOAD = 16 * 1024 * 1024;

// A two-byte introducer can itself be an Alt key. Once parameters arrive it
// is a control sequence and can wait for its final byte independently.
const PARTIAL = /^\x1b(?:O|_|\](?:5(?:2)?)?|\[[<?\d;\-]*)?$/;
const ESC_OR_ALT_KEY = /^\x1b.?$/su;
const TOKEN = /^(?:\x1b\]52;|\x1b_G|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[<\d+;-?\d+;-?\d+[Mm]|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[^\x1b]|\x1b[^\x03\x11\x1b]|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f]+)/u;
export const MOUSE_REPORT = /^\x1b\[<(\d+);(-?\d+);(-?\d+)([Mm])$/;
const SIZE_REPLY = /^\x1b\[(?:[46];\d+;\d+t|\?[\d;]*c)$/;

const clipboardQueue = [];
let clipboard, reply, lateReply;

export function readClipboard(owner) {
  return new Promise(resolve => {
    clipboardQueue.push({ owner, resolve });
    nextClipboard();
  });
}

function nextClipboard() {
  if (clipboard || !clipboardQueue.length) return;
  clipboard = clipboardQueue.shift();
  clipboard.timer = setTimeout(() => finishClipboard(null), REPLY_TIMEOUT);
  process.stdout.write(OSC52 + 'c;?\x07');
}

function finishClipboard(text) {
  clearTimeout(clipboard.timer);
  clipboard.resolve?.(text);
  clipboard.resolve = clipboard.owner = null;
  clipboard = null;
  nextClipboard();
}

export function cancelClipboardReads(owner) {
  // There is no request ID on the wire. Reserve a canceled query's slot.
  if (clipboard?.owner === owner) {
    clipboard.resolve(null);
    clipboard.resolve = clipboard.owner = null;
    if (reply?.read === clipboard) reply.parts.length = 0;
  }
  for (let i = clipboardQueue.length - 1; i >= 0; i--) {
    if (clipboardQueue[i].owner === owner) clipboardQueue.splice(i, 1)[0].resolve(null);
  }
}

function openReply(read) {
  const timer = setTimeout(() => {
    // A timed-out clipboard payload can still end in the next terminal reads.
    if (reply.read) lateReply = { bytes: reply.escape ? ESC : '', until: Date.now() + REPLY_TIMEOUT };
    reply = null;
  }, REPLY_TIMEOUT).unref();
  reply = { read, timer, parts: [], length: 0, escape: false };
}

function readReply(bytes) {
  const frame = reply;
  if (frame.escape) bytes = ESC + bytes;
  const end = bytes.search(/[\x00-\x1f\x7f]/);
  frame.timer.refresh();
  if (frame.read && frame.read === clipboard && clipboard.owner) {
    clipboard.timer.refresh();
    const part = end < 0 ? bytes : bytes.slice(0, end);
    frame.length += part.length;
    if (frame.length <= MAX_PAYLOAD) frame.parts.push(part);
    else { frame.parts.length = 0; finishClipboard(null); }
  }
  frame.escape = end >= 0 && bytes.slice(end) === ESC;
  if (end < 0 || frame.escape) return '';
  clearTimeout(frame.timer);
  reply = null;
  const rest = bytes.slice(end);
  const terminator = rest.startsWith(ESC + '\\') ? 2 : rest[0] === '\x07' ? 1 : 0;
  if (terminator && frame.read && frame.read === clipboard) {
    const match = /^[a-z0-9]*;([A-Za-z0-9+/=]*)$/.exec(frame.parts.join(''));
    if (!clipboard.owner || match) finishClipboard(match ? Buffer.from(match[1], 'base64').toString() : null);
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
  if (Date.now() > late.until) return late.bytes.slice(skip) + bytes;
  bytes = late.bytes + bytes;
  const end = /^[A-Za-z0-9+/=;]*(?:\x07|\x1b\\)/.exec(bytes);
  if (end) return bytes.slice(end[0].length);
  if (bytes.length <= MAX_PAYLOAD && /^[A-Za-z0-9+/=;]*\x1b?$/.test(bytes)) {
    lateReply = late;
    holdInputBytes(late, bytes);
    late.timer = setTimeout(() => { lateReply = null; read(bytes.slice(staleKeyBytes(late))); }, KEY_WAIT).unref();
    return '';
  }
  return bytes.slice(skip);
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
  if (token === PASTE_START) {
    const target = context ? context.target : receiver?.destination();
    paste = {
      target: target?.pasteOwner === null ? null : target,
      parts: [], length: 0, lastData: Date.now(), sizeQuery: receiver?.queryingSize(),
      timer: setTimeout(discardPaste, PASTE_RETENTION).unref(),
    };
  } else if (token === OSC52 || token === KITTY) {
    openReply(token === OSC52 ? (context ? context.clipboard : clipboard) : null);
  } else if (token !== PASTE_END) {
    // A release still belongs to the surface that received the press.
    // A new literal character can never inherit Esc from a different surface.
    const skip = context ? staleKeyBytes(context) : 0;
    if (!skip || (token.endsWith('m') && MOUSE_REPORT.test(token))) receiver?.key(token);
    else if (skip < token.length && ESC_OR_ALT_KEY.test(token)) receiver?.key(token.slice(skip));
  }
}

function staleKeyBytes(pending) {
  return pending.focus?.keyOwner === receiver?.keyOwner() ? (pending.skip || 0) : pending.bytes.length;
}

function holdInputBytes(pending, bytes) {
  // Keep the entire wire sequence and remember where typing for this owner begins.
  pending.skip = pending.bytes ? staleKeyBytes(pending) : 0;
  pending.focus = receiver?.destination();
  pending.bytes = bytes;
}

function hold(bytes, previous) {
  const pending = previous || { clipboard };
  holdInputBytes(pending, bytes);
  if (!previous) pending.target = pending.focus;
  const ambiguous = bytes.length <= 2;
  // Keep the original key deadline when another byte or a tab switch intervenes.
  if (!previous || pending.ambiguous !== ambiguous) {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      prefix = null;
      if (ambiguous) {
        lastIntroducer = { bytes: pending.bytes, target: pending.target, clipboard: pending.clipboard,
          until: Date.now() + REPLY_TIMEOUT };
        dispatch(pending.bytes, pending);
        receiver?.flush();
      }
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
  // header: a solicited OSC reply, a numbered Kitty reply, or a paste whose
  // original destination disappeared. Never reconstruct an Alt or arrow key.
  const late = lastIntroducer;
  lastIntroducer = null;
  if (late && Date.now() <= late.until) {
    const frame = late.bytes + bytes;
    const osc = late.clipboard && late.clipboard === clipboard && (OSC52.startsWith(frame) || frame.startsWith(OSC52));
    const orphanPaste = frame.startsWith(ESC + '[20') && (PASTE_START.startsWith(frame) || frame.startsWith(PASTE_START))
      && late.target?.pasteOwner !== receiver?.currentTarget();
    if (osc || orphanPaste || /^\x1b_Gi=\d+;/.test(frame)) {
      context = { ...late, skip: late.bytes.length };
    }
  }
  if (context) bytes = context.bytes + bytes;
  // Legacy terminals can send pasted lines as plain text. A bare CR or a
  // single trailing LF is also the Enter key, even in the same read as typing.
  if (!context && !paste && !reply && receiver?.editing() &&
      /\r\n|\n[^\r\n]/.test(bytes) &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(bytes)) {
    receiver.paste(bytes.replace(/[\r\n]+$/, ''), receiver.destination());
    return;
  }
  while (bytes) {
    if (reply) { bytes = readReply(bytes); continue; }
    if (bytes.length <= 128 && PARTIAL.test(bytes)) { hold(bytes, context); break; }
    // A live paste carries literal text, including embedded newlines and Ctrl keys.
    const body = paste && Date.now() - paste.lastData < PASTE_IDLE && /^[^\x1b]+/.exec(bytes);
    const token = (body || TOKEN.exec(bytes))[0];
    bytes = bytes.slice(token.length);
    clearTimeout(context?.timer);
    prefix = null;
    dispatch(token, context);
    context = null;
  }
  receiver?.flush();
}
