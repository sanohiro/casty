"""Build local-only single-crop variants, preserving inline compression."""
import sys,shutil
from pathlib import Path
for name,strict in [('hist','false'),('match','true')]:
    work=Path(sys.argv[1])/name
    (work/'lib').mkdir(parents=True,exist_ok=True)
    (work/'package.json').write_text('{"type":"module"}')
    shutil.copy('scripts/v8/local-encode.mjs',work/'lib')
    s=Path('kit/base/lib/png-patch.js').read_text()
    s=s.replace('x, y, width, height) {','x, y, width, height, budget) {',1)
    s=s.replace('crop(base, frame, x, y, w, h);','crop(base, frame, x, y, w, h, local && rects.length===1 ? budget : 0);')
    s=s.replace('deflateSync(raw, { level: 1 })',f'deflateSync(raw, choose(raw,budget,{strict}))')
    assert 'stride, filter }, x, y, width, height, budget)' in s and 'choose(raw' in s
    (work/'lib/png-patch.js').write_text("import {choose} from './local-encode.mjs';\n"+s)
