// Sampling only selects a lossless encoder. It cannot drop a pixel change.
import { constants } from 'node:zlib';

const normal = {level:1};
const runs = {level:1, strategy:constants.Z_RLE};
const literals = {level:1, strategy:constants.Z_HUFFMAN_ONLY};

export function select(raw, mode) {
  if (raw.length < 65536) return normal;
  // Exclude flat fills, repeated horizontal runs and most Up-filtered text.
  const step = raw.length >>> 7;
  let repeated = 0;
  for (let i = step; i < step*128; i += step) {
    if (raw[i] === raw[i-3] && raw[i+1] === raw[i-2] && ++repeated >= 32) return normal;
  }
  return mode === 'rle' ? runs : literals;
}
