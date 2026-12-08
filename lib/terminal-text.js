// Keep terminal controls and bidirectional overrides out of displayed text.
export function stripControls(text) {
  return String(text).replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, ' ');
}

export function diagnostic(...parts) {
  console.error(...parts.map(stripControls));
}
