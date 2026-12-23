"""Reuse a packed crop only after exact equality including the restored top row."""
def install(path,mode,edit):
    edit(path,('function crop(base,','''const recentCrops = [];
function copyCrop(data) {
  const dst = Buffer.allocUnsafeSlow(data.length);
  data.copy(dst);
  return dst;
}

function crop(base,'''),
         ('x, y, width, height) {\n  // The decoded','x, y, width, height, slot) {\n  // The decoded'),
         ('  const body = deflateSync(raw, { level: 1 });','''  const cache = slot >= 0 && size >= 16384 && size <= 256*1024;
  if (cache) {
    const old = recentCrops[slot];
    if (old?.width === width && old.raw?.equals(raw)) {
      workerData[3]++;
      return copyCrop(old.png);
    }
  }
  const body = deflateSync(raw, { level: 1 });'''),
         ('  return png;','''  if (cache) recentCrops[slot] = {width,raw:copyCrop(raw),png:copyCrop(png)};
  return png;'''),
         ('    const png = crop(base, frame, x, y, w, h);','''    const slot = local && rects.length > 1 ? patches.length : -1;
    const png = crop(base, frame, x, y, w, h, slot);'''),
         ('    if (discard || seed) {','    if (discard || seed) {\n      recentCrops.length = 0;'),
         ('    if (!patch) base = frame;', '    if (!patch) { recentCrops.length = 0; base = frame; }'))
    if mode=='probeCrop':
        edit(path, ('  if (cache) recentCrops[slot] = {width,raw:copyCrop(raw),png:copyCrop(png)};', '''  if (cache) {
    const mid = size >>> 1;
    const sample = raw.readUInt32LE(mid);
    const prev = recentCrops[slot];
    recentCrops[slot] = prev?.sample === sample && prev.width === width && prev.size === size
      ? {sample,width,size,raw:copyCrop(raw),png:copyCrop(png)} : {sample,width,size};
  }'''))


def older_crop(path, mode, instrument=False):
    src = path.read_text()
    src = src.replace('const recentCrops = [];', 'const recentCrops = [], older = [];')
    src = src.replace('recentCrops.length = 0;', 'recentCrops.length = older.length = 0;')
    assert src.count('older.length = 0') == 2
    guard = 'size >= 65536' if mode == 'largeOnly' else 'true'
    src = src.replace('      return copyCrop(old.png);', '''      return copyCrop(old.png);
    }
    if (''' + guard + ''') {
      const second = older[slot];
      older[slot] = old;
      if (second?.width === width && second.raw.equals(raw)) {
        recentCrops[slot] = second;
        return copyCrop(second.png);
      }''')
    assert src.count('second.raw') == 1
    if mode == 'predictTwo':
        # Keep a sample in place of an older crop until recurrence is plausible.
        src = src.replace('      older[slot] = old;', '''      const mid = size >>> 1;
      const repeat = second?.raw ? second.raw.length === size &&
        second.raw.readUInt32LE(mid) === raw.readUInt32LE(mid) :
        second?.sample === raw.readUInt32LE(mid);
      older[slot] = !old || repeat ? old : {sample:old.raw.readUInt32LE(old.raw.length >>> 1)};''')
    if instrument:
        src = src.replace('return copyCrop(second.png);', 'workerData[3]++; return copyCrop(second.png);')
    path.write_text(src)

if __name__ == '__main__':
    from pathlib import Path
    import subprocess
    import sys

    def edit(path,*changes):
        text=path.read_text()
        for old,new in changes:
            assert text.count(old)==1,old
            text=text.replace(old,new)
        path.write_text(text)

    archive=subprocess.check_output(['git','archive','b0774960215e2ded4a014acd49fe7033bfb70cd4',
                                     'lib','package.json'],cwd=Path(__file__).resolve().parents[2])
    for variant in ('base','reuseCrop','probeCrop'):
        target=Path(sys.argv[1])/variant
        target.mkdir(parents=True,exist_ok=True)
        subprocess.run(['tar','xf','-'],input=archive,cwd=target,check=True)
        if variant!='base':
            source=target/'lib/png-patch.js'
            install(source,variant,edit)
            edit(source,('      workerData[3]++;\n',''))
