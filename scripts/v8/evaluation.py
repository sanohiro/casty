"""Build controls in private workers. Keep the archived trials reproducible."""
from pathlib import Path
import shutil
import sys
from continue_lab import install

modes = ('evalDensity','evalLate','evalProbe','evalLazy','evalBulk','evalLarge')


def build(work, variant, stats=False):
    assert variant in modes
    install(work,'bulk' if variant=='evalBulk' else 'density',stats)
    worker=work/'lib/png-patch.js'
    pair=work/'lib/continue.mjs'
    # Keep the frozen 128 x 40 grid, deriving each input's cell size
    # independently. The two live streams cannot share scratch.
    s=pair.read_text().replace('const size=3841*720;', '').replace('input(png)', 'input(png,w,h)')
    s=s.replace('!==1280','!==w').replace('!==720','!==h')
    s=s.replace('function reader(data,split)', 'function reader(data,split,size)')
    s=s.replace('  const a=input(', '''  if (data.length<33) return;
  const header=Buffer.from(data.buffer,data.byteOffset,33);
  const w=header.readUInt32BE(16),h=header.readUInt32BE(20);
  const size=(3*w+1)*h;
  if (!w || !h || w%128 || h%40 || w<256 || h<80 ||
      w>16384 || h>16384 || size>32*1024*1024) return;
  const a=input(''').replace(': seed);',': seed,w,h);').replace('data.byteLength));','data.byteLength),w,h);')
    s=s.replace('0.30)));','0.30),size));').replace('0.30))));','0.30)),size));')
    s=s.replace('lowerBound(left,right)','lowerBound(left,right,w,h)')
    if variant=='evalLate':
        # Only the extra checkpoint differs. A quiet prefix is never
        # evidence of equality and still requires a complete comparison.
        s=s.replace('cells>=256 && cells<=1280','(cells>=256 || (cells===0 && Math.min(left.length,right.length)>=2*(3*w+1))) && cells<=1280')
    if variant=='evalProbe':
        s=s.replace('return {skip:true};','/* Measure detection even when continuing to the trailer. */')
    if variant=='evalLazy':
        s=s.replace('  if (!seed ||','  if (mode) return;\n  if (!seed ||')
    s=s.replace('return {base:readers','return {w,h,size,base:readers')
    assert 'size));' in s
    pair.write_text(s)
    if variant!='evalBulk':
        loop=work/'lib/continue-step.mjs'
        code=loop.read_text().replace('lowerBound(left,right) {','''lowerBound(left,right,w,h) {
  const stride=3*w+1, span=3*w/128;''').replace('3841','stride').replace('18*stride','h/40*stride').replace('x+=30','x+=span').replace('x+30','x+span')
        loop.write_text(code)
    code=worker.read_text().replace('1280,720,3841,2765520','geometry.w,geometry.h,3*geometry.w+1,geometry.size')
    code=code.replace('decode(data, ready)', 'decode(data, ready, geometry)').replace('ready?.base);','ready?.base,ready);').replace('ready?.frame);','ready?.frame,ready);')
    if variant=='evalLarge':
        # A string is still owned by the sender. Decode locally for the
        # probe, retaining the immutable string when a fresh seed is needed.
        code=code.replace("pair(pendingSeed,data,", "pair(pendingSeed,typeof data==='string' && pendingSeed ? Buffer.from(data,'base64') : data,")
        code=code.replace('pendingSeed = Buffer.from(data);', "pendingSeed = typeof data==='string' ? data : Buffer.from(data);")
    if stats:
        code=code.replace('    if (ready?.skip)', '''    if (typeof record==='function') record(eventId,6,0,(ready ? ready.skip ? 2 : 1 :
        !pendingSeed ? 3 : typeof data==='string' ? 4 : data.length<262144 ? 5 : 6)/1000);
    if (ready?.skip)''')
    worker.write_text(code)


if __name__=='__main__':
    for mode in modes:
        work=Path(sys.argv[1])/mode
        (work/'lib').mkdir(parents=True)
        shutil.copy('kit/base/lib/png-patch.js',work/'lib')
        (work/'package.json').write_text('{"type":"module"}')
        build(work,mode)
