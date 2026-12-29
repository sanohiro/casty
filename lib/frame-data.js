// A change near the bottom of a PNG can leave a long common prefix.
// The last 24 Base64 characters include IEND and the preceding CRC even
// with padding. A matching suffix still needs a full comparison.
export function sameFrameData(a, b) {
  // Skip the extra slice for frames that fit in one inline chunk.
  if (typeof a !== 'string' || typeof b !== 'string' || a.length <= 4096) return a === b;
  return a.length === b.length && a.endsWith(b.slice(-24)) && a === b;
}
