"""Use a tail match to distinguish a static middle from a static bottom."""
from pathlib import Path
import shutil
import sys
from phase import build as original

def build(work,mode,stats=False):
    assert mode in ('edgePhase','bytePhase')
    original(work,'phaseLate',stats)
    path=work/'lib/phase.mjs'
    text=path.read_text()
    start=text.index('  if(nearby(seed,png,3*quarter)')
    end=text.index('  // When the first',start)
    # A byte-aligned match alone is a much cheaper control. It should
    # catch an unchanged prefix but miss blocks shifted by earlier edits.
    condition='''  const late=3*quarter;
  const bytes=typeof seed==='string' ? Buffer.from(seed.slice(late/3*4,late/3*4+24),'base64') :
    seed.subarray(late,late+18);
  if(png.compare(bytes,0,18,late,late+18)===0 && nearby(seed,png,2*quarter)) return 1;
'''
    if mode=='edgePhase':
        condition+='''  // Changes at both edges can straddle unchanged central blocks.
  // Require tail support before trusting a shifted middle match.
  const tail=3*Math.floor(length*0.95/3);
  if(nearby(seed,png,tail) && nearby(seed,png,3*quarter) && nearby(seed,png,2*quarter)) return 1;
'''
    else:
        condition=condition.replace(' && nearby(seed,png,2*quarter)','')
    path.write_text(text[:start]+condition+text[end:])

if __name__=='__main__':
    for mode in ('edgePhase','bytePhase'):
        work=Path(sys.argv[1])/mode
        (work/'lib').mkdir(parents=True,exist_ok=True)
        shutil.copy('kit/base/lib/png-patch.js',work/'lib')
        (work/'package.json').write_text('{"type":"module"}')
        build(work,mode)
