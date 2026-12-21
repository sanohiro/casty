// Progressive enhancements are a bit mask. Reporting all keys (8) suppresses
// normal text, so only use it together with associated text (16).
export function selectKeyboardFlags(reported) {
  if (!(reported & 1)) return 0;
  return reported & ((reported & 24) === 24 ? 31 : 7);
}

// CSI key[:shifted[:base]] ; modifiers[:event] ; text[:text...] final
const REPORT = /^\x1b\[(\d+)(?::(\d*)(?::(\d+))?)?(?:;(\d*)(?::([123]))?)?(?:;(\d+(?::\d+)*))?([u~A-DFHPQS])$/;
const printable = n => n >= 32 && (n < 127 || n >= 160) && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff);

export function keyboardReport(token) {
  if (token.length > 4096 || !token.startsWith('\x1b[')) return;
  const match = REPORT.exec(token);
  if (!match) return;
  const [, number, shifted, base, mods, type, points, suffix] = match;
  const param = mods ? +mods : 1;
  if (param < 1 || param > 256 || +number > 0x10ffff) return;
  if (suffix !== 'u' && (points || shifted || base)) return;
  // Some terminals also include control bytes for Enter, Tab and Backspace.
  // Use the editor's existing handling for those keys.
  let text;
  if (points && type !== '3') {
    const values = points.split(':').map(Number);
    if (values.every(printable)) text = String.fromCodePoint(...values);
  }
  return {
    point: +number, suffix, param, event: type ? +type : 1, text,
    shifted: printable(+shifted) ? String.fromCodePoint(+shifted) : undefined,
    layout: printable(+base) ? String.fromCodePoint(+base) : undefined,
  };
}

const MODIFIER_KEYS = [
  ['Shift', 16, 8], ['Control', 17, 2], ['Alt', 18, 1], ['Meta', 91, 4], null, ['Meta', 91, 4],
];

export function modifierKey(point, modifiers, event) {
  const index = point - 57441;
  if (index < 0 || index >= 12) return;
  const spec = MODIFIER_KEYS[index % 6];
  if (!spec) return;
  const [key, keyCode, bit] = spec;
  const location = index < 6 ? 1 : 2;
  return {
    key, code: key + (location === 1 ? 'Left' : 'Right'), keyCode, location,
    modifiers: event === 3 ? modifiers & ~bit : modifiers | bit,
  };
}
