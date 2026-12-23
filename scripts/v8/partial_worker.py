"""Build a prefix experiment for the 1280 x 720 local replay only."""
from pathlib import Path
import subprocess,sys

here=Path(__file__).resolve().parent

def install(dest,mode):
    if mode=='scalar':return
    first=mode=='first'
    carry=mode in ('carry','pair')
    pair=mode=='pair'
    if first or carry:mode='adaptive'
    path=dest/'lib/png-patch.js'
    code=path.read_text()
    proof=(here/'cell-proof.js').read_text()
    proof=proof.replace('height * (i === 1 ? 2 : i === 2 ? 1 : 3)','720 * i')
    proof=proof.replace('const start = y','if(y>=height)break; const start = y')
    proof=proof.replace('if (changed * h > cap) return true;', '''if (changed * h > cap) {
      while (bottom-step > y && (Math.ceil((bottom-step)/ch)-Math.floor(top/ch))*ch*changed>cap) bottom-=step;
      return bottom+1;
    }''')
    assert 'return bottom+1' in proof
    code=code.replace('function decode(data) {','function decode(data, ratio=1) {')
    code=code.replace('  const pixels = inflateSync(','''  if (ratio < 1 && width === 1280 && height === 720) {
    const n = Math.ceil(compressed * ratio);
    const pixels = inflateSync(payload.subarray(0,n), {finishFlush:zlib.constants.Z_SYNC_FLUSH,
      maxOutputLength:size, chunkSize:size+1});
    const lines = Math.floor(pixels.length/stride);
    let valid = lines > 0;
    for (let i=0; i<lines; i++) if (pixels[i*stride] !== 2) valid=false;
    if (valid) return {pixels, width, height, stride, filter:2, lines, part:true};
    release({pixels});
  }
  const pixels = inflateSync(''')
    code=code.replace('let base;',proof+'''
function required(a,b) {
  if (!a || !b || a.width!==1280 || a.height!==720 || b.width!==1280 || b.height!==720 ||
      a.filter!==2 || b.filter!==2) return 0;
  const height=Math.min(a.lines??720,b.lines??720);
  return tooLarge({pixels:b.pixels,height,width:1280,stride:3841},a.pixels,10,18,230400);
}
let ratio=1;
let base;''')
    code=code.replace('      base = seed ?', '      ratio=1;\n      base = seed ?')
    code=code.replace('    base = null;', '    ratio=1;\n    base = null;')
    update={'bound':'1','fixed':'0.8','adaptive':'Math.min(1,(needed+90)*(frame.part?ratio:1)/(frame.lines??720))'}[mode]
    a=code.index('    frame = decode(data);')
    b=code.index('    // Release',a)
    code=code[:a]+'''    const eligible=local && cols===128 && rows===40;
    frame = decode(data,eligible?ratio:1);
    let needed=eligible && required(base,frame);
    if (!needed && (base?.part || frame?.part)) {
      if (base?.part) {
        release(base);
        base=decode(base.saved);
      }
      if (frame?.part) {
        release(frame);
        frame=decode(data);
      }
      needed=eligible && required(base,frame);
    }
    ratio=needed ? UPDATE : 1;
    if (needed) {
      // The caller regains the transfer buffer. Keep an independent copy
      // so any later comparison can reconstruct this exact base.
      if (frame.part) frame.saved=typeof data==='string'?data:Buffer.from(data);
    } else {
      patch = frame ? compare(base, frame, cols, rows, local, wireSize * 0.75 * 0.9, slowFull) : null;
    }
'''.replace('UPDATE',update)+code[b:]
    if first:
        code=code.replace('ratio=1;\n      base = seed ?', 'ratio=seed?0.8:1;\n      base = seed ?')
        assert 'ratio=seed?' in code
    if carry:
        # Retain only a scalar cost hint across discard. Every new pair
        # still needs a fresh pixel proof against the supplied seed.
        code=code.replace('ratio=1;\n      base = seed ?', 'if (seed && !data) ratio=1;\n      base = seed ?')
        assert 'if (seed && !data)' in code
    if pair:
        code=code.replace('base = seed ? decode(seed) : null;', '''base = seed ? decode(seed,local && cols===128 && rows===40 ? ratio : 1) : null;
      if (base?.part) base.saved=seed;''')
        assert 'base.saved=seed' in code
    path.write_text(code)

if __name__=='__main__':
    root=Path(sys.argv[1]).resolve()
    archive=subprocess.check_output(['git','archive','b0774960215e2ded4a014acd49fe7033bfb70cd4','lib','package.json'])
    for mode in ('scalar','bound','fixed','adaptive'):
        dest=root/mode
        dest.mkdir(exist_ok=True,parents=True)
        subprocess.run(['tar','xf','-'],cwd=dest,input=archive,check=True)
        install(dest,mode)
