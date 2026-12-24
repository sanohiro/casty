"""Compare detection alone, avoiding streams and a late checkpoint."""
from pathlib import Path
import shutil
import sys
from evaluation import build as density

modes=('phaseProbe','phaseKeep','phaseLate')

def build(work,mode,stats=False):
    assert mode in modes
    density(work,'evalDensity',stats)
    path=work/'lib/continue.mjs'
    shutil.copy(Path(__file__).with_suffix('.mjs'),path.with_name('phase.mjs'))
    s="import {strategy} from './phase.mjs';\n"+path.read_text()
    decision='  const choice=strategy(seed,data);\n'
    if mode!='phaseProbe':
        decision+='  if (choice===1) return;\n'
    s=s.replace('  const a=input(',decision+'  const a=input(')
    if mode=='phaseLate':
        s=s.replace('cells>=256 && cells<=1280','(cells>=256 || (cells===0 && choice===2)) && cells<=1280')
    assert 'const choice=' in s and (mode!='phaseLate' or 'choice===2' in s)
    path.write_text(s)

if __name__=='__main__':
    for mode in modes:
        work=Path(sys.argv[1])/mode
        (work/'lib').mkdir(parents=True,exist_ok=True)
        shutil.copy('kit/base/lib/png-patch.js',work/'lib')
        (work/'package.json').write_text('{"type":"module"}')
        build(work,mode)
