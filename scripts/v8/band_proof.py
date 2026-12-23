"""Generate disposable variants that prove a single band cannot fit."""
from pathlib import Path
from arm_block import install
import subprocess,sys

full_scan='''
// A run with no qualifying gap cannot be cut horizontally. Even if
// the last row cancels, every previous cell row belongs to this band.
function tooLarge(frame, old, cw, ch, cap) {
  const {pixels, width, stride, height} = frame;
  let first = -1, last = -1, left = stride - 1, right = 0;
  for (let y = 0; y < height; y++) {
    const a = y * stride + 1, b = a + stride - 1;
    if (!(y & 15) && y + 16 <= height) {
      const stop = b + 15 * stride;
      if (!old.compare(pixels, a, stop, a, stop)) {
        y += 15;
        continue;
      }
    }
    if (!old.compare(pixels, a, b, a, b)) continue;
    if (first < 0) first = y;
    else if (y - last > 2 * ch) return false;
    last = y;
    if (left && old.compare(pixels, a, a + left, a, a + left)) {
      let i = a;
      while (old[i] === pixels[i]) i++;
      left = i - a;
    }
    if (a + right < b && old.compare(pixels, a + right, b, a + right, b)) {
      let i = b;
      while (old[i - 1] === pixels[i - 1]) i--;
      right = i - a;
    }
  }
  if (first < 0) return false;
  const x = Math.floor(left / (3 * cw)) * cw, y = Math.floor(first / ch) * ch;
  const w = Math.ceil(right / (3 * cw)) * cw - x, h = Math.ceil(last / ch) * ch - y;
  if (w * h <= cap) return false;
  // Only a changed byte in the central two cells is a permanent
  // blocker. Other reasons for splitAt failure can change with height.
  function blocked(f) {
    const mid = 3 * (x + Math.floor(w / cw * f) * cw);
    for (let row = y; row < y + h; row++) {
      const a = row * stride + 1 + mid - 3 * cw, b = a + 6 * cw;
      if (old.compare(pixels, a, b, a, b)) return true;
    }
    return false;
  }
  return w < cw * 8 || (blocked(0.5) && (w < cw * 12 || (blocked(1/3) && blocked(2/3))));
}
'''
def install_band(dest,mode):
    proof=full_scan
    if mode not in ('scalar','cellsOnly'):install(dest,'double')
    if mode in ('scalar','double'):return
    path=dest/'lib/png-patch.js'
    code=path.read_text()
    marker='  // Up stores differences'
    test='frame.filter === 2 && ch !== height'
    extra=""
    if mode=="cellsOnly":mode="cells"
    if mode in ('cells','byte','pair','walk','short'):
        proof=Path(__file__).with_name('cell-proof.js').read_text()
        if mode in ('walk','short'):
            prefix='if (old[a] !== pixels[a]) { changed += cw; continue; }' if mode=='short' else ''
            proof=proof.replace('if (old.compare(pixels, a, a + bytes, a, a + bytes)) changed += cw;',f'''{prefix}
      const end = a + bytes;
      let j = a + {int(mode=='short')};
      while (j < end && old[j] === pixels[j]) j++;
      if (j < end) changed += cw;''')
        elif mode!='cells':
            check='old[a] !== pixels[a]'
            if mode=='pair':check+=' || old[a+2] !== pixels[a+2]'
            proof=proof.replace('old.compare(pixels, a, a + bytes, a, a + bytes)',check)
    if mode=="guard":
        test+=' && wideChange(old, pixels, stride, height)'
        extra='''
function wideChange(old, pixels, stride, height) {
  for (let i = 1; i <= 3; i++) {
    if (stride < 65) return false;
    const a = Math.floor(height * i / 4) * stride + 1;
    const mid = a + ((stride - 1) >> 1);
    if (old.compare(pixels, mid - 32, mid + 32, mid - 32, mid + 32)) return true;
  }
  return false;
}
'''
    assert code.count(marker)==1
    path.write_text(code.replace('function compare(base',extra+proof+'function compare(base').replace(marker,f'''  if ({test} &&
      tooLarge(frame, old, cw, ch, width * height * (!local ? 0.5 : slowFull && width % cols ? 0.375 : 0.25))) return;
'''+marker))

if __name__=='__main__':
    root=Path(sys.argv[1]).resolve()
    archive=subprocess.check_output(['git','archive','b0774960215e2ded4a014acd49fe7033bfb70cd4','lib','package.json'])
    for mode in ['scalar','double','proof','guard','cells','byte','pair','walk','short']:
        dest=root/mode
        dest.mkdir(exist_ok=True,parents=True)
        subprocess.run(['tar','xf','-'],cwd=dest,input=archive,check=True)
        install_band(dest,mode)
