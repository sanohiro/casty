"""Try uncompressed RGB for local file crops with a bounded total size."""

def install(root, variant, edit):
    limit = '32 * 1024' if variant == 'tiny' else '256 * 1024'
    mode = 'stored' if variant == 'stored' else 'rgb'
    edit(root/'lib/png-patch.js',
         ('x, y, width, height) {\n  // The decoded', 'x, y, width, height, encoding) {\n  // The decoded'),
         ('  const body = deflateSync(raw, { level: 1 });', '''  if (encoding === 'rgb') {
    const rgb = Buffer.allocUnsafeSlow(rowBytes * height);
    for (let row = 0; row < height; row++) {
      const src = row * (rowBytes + 1) + 1, dst = row * rowBytes;
      if (filter === 2 && row) {
        for (let j = 0; j < rowBytes; j++) rgb[dst+j] = raw[src+j] + rgb[dst-rowBytes+j];
      } else raw.copy(rgb, dst, src, src+rowBytes);
    }
    return rgb;
  }
  const body = deflateSync(raw, { level: encoding === 'stored' ? 0 : 1 });'''),
         ('  const patches = [];', f'''  const encoding = local && area * 3 <= Math.min({limit}, budget * .75)
    ? '{mode}' : 'png';
  const patches = [];'''),
         ('const png = crop(base, frame, x, y, w, h);', 'const png = crop(base, frame, x, y, w, h, encoding);'),
         ('patches.push({ col: x / cw', """patches.push({ rgb: encoding === 'rgb', w, h, col: x / cw"""))
    edit(root/'lib/kitty.js',
         ('if (prev && prev.id === overlays[i]', 'if (prev && prev.rgb === next.rgb && prev.id === overlays[i]'),
         ('a=T,f=100,${medium}q=2,C=1,i=${image.id}', """a=T,f=${image.rgb ? `24,s=${image.w},v=${image.h}` : 100},${medium}q=2,C=1,i=${image.id}"""))

    if variant in ('choose', 'direct'):
        # Use visible structure only to select a representation for exact pixels.
        edit(root/'lib/png-patch.js',
             ('    const png = crop(base, frame, x, y, w, h, encoding);',
              '''    const useRGB = encoding === 'rgb' && denseCrop(frame, x, y, w, h);
    const png = crop(base, frame, x, y, w, h, useRGB ? 'rgb' : 'png');'''),
             ("rgb: encoding === 'rgb'", 'rgb: useRGB'),
             ('function crop(base,', '''function denseCrop({ pixels, stride }, x, y, w, h) {
  if (w*h*3 < 65536) return false;
  let repeated = 0;
  for (let k = 0; k < 128; k++) {
    const line = y + ((h*k) >> 7);
    const col = x + 1 + ((k*197) % (w-1));
    const i = line*stride + 1 + col*3;
    if (pixels[i] === pixels[i-3] && pixels[i+1] === pixels[i-2] && ++repeated >= 32) return false;
  }
  return true;
}

function crop(base,'''))
    if variant == 'direct':
        edit(root/'lib/png-patch.js',
             ('  if (!scratch || scratch.length < size) scratch = Buffer.allocUnsafe(size);',
              '''  if (encoding === 'rgb') {
    const rgb = Buffer.allocUnsafeSlow(rowBytes*height);
    const above = filter === 2 && y ? prefix(base,y,x*3,x*3+rowBytes) : null;
    for (let row = 0; row < height; row++) {
      const src = (y+row)*stride + 1 + x*3, dst = row*rowBytes;
      if (filter === 2 && row) {
        for (let i = 0; i < rowBytes; i++) rgb[dst+i] = pixels[src+i] + rgb[dst-rowBytes+i];
      } else if (above) {
        for (let i = 0; i < rowBytes; i++) rgb[i] = pixels[src+i] + above[x*3+i];
      } else pixels.copy(rgb,dst,src,src+rowBytes);
    }
    return rgb;
  }
  if (!scratch || scratch.length < size) scratch = Buffer.allocUnsafe(size);'''))
        worker = root/'lib/png-patch.js'
        text = worker.read_text()
        start = text.index("  if (encoding === 'rgb') {", text.index('// One unpooled allocation'))
        end = text.index('  const body = deflateSync', start)
        worker.write_text(text[:start]+text[end:])
