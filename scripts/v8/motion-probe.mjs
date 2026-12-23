// Search for a short DEFLATE span even when a preceding change shifts its bit offset.
// This can only nominate a candidate for full comparison or direct full-frame output.
export function matchBits(old, current, point, distance = 2048) {
  const position = Math.floor((current.length-distance*2)*point)+distance;
  if (position < distance || position+distance > current.length) return false;
  const source = Buffer.from(old.slice(position,position+32),'base64');
  if (source.length < 17) return false;
  const region = Buffer.from(current.slice(position-distance,position+distance),'base64');
  const key = Buffer.allocUnsafe(16);
  for (let shift=0; shift<8; shift++) {
    for (let j=0; j<16; j++) key[j] = (source[j] >>> shift) | (source[j+1] << (8-shift));
    if (region.includes(key)) return true;
  }
  return false;
}
