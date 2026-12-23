// A chain spaced by at most two cell heights cannot contain a valid
// horizontal cut. Count changed columns on a row strictly before its
// end. All vertical splits preserve those columns for the whole band.
function tooLarge(frame, old, cw, ch, cap) {
  const {pixels, width, stride, height} = frame;
  for (let i = 1; i <= 3; i++) {
    const y = Math.floor(height * (i === 1 ? 2 : i === 2 ? 1 : 3) / 4);
    const start = y * stride + 1;
    const mid = start + ((stride - 1) >> 1);
    if (stride < 65 || !old.compare(pixels, mid - 32, mid + 32, mid - 32, mid + 32)) continue;
    const step = ch * 2;
    let bottom = y;
    while (bottom + step < height) {
      const a = (bottom + step) * stride + 1, b = a + stride - 1;
      if (!old.compare(pixels, a, b, a, b)) break;
      bottom += step;
    }
    if (bottom === y) continue;
    let top = y;
    while (top >= step) {
      const a = (top - step) * stride + 1, b = a + stride - 1;
      if (!old.compare(pixels, a, b, a, b)) break;
      top -= step;
    }
    const h = (Math.ceil(bottom / ch) - Math.floor(top / ch)) * ch;
    if (h * width <= cap) continue;
    let changed = 0;
    const bytes = cw * 3;
    for (let a = start; a < start + stride - 1; a += bytes) {
      if (old.compare(pixels, a, a + bytes, a, a + bytes)) changed += cw;
    }
    if (changed * h > cap) return true;
  }
  return false;
}
