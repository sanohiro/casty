"""Replace only inflateSync with a precomputed sequence in disposable workers."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
source = subprocess.check_output(['git', 'show', 'b0774960215e2ded4a014acd49fe7033bfb70cd4:lib/png-patch.js'],
                                 cwd=here, text=True)
with tempfile.TemporaryDirectory() as tmp:
    roots = []
    for mode in ['base', 'copy', 'borrow', 'rects', 'both']:
        root = Path(tmp)/mode
        roots.append(root)
        (root/'lib').mkdir(parents=True)
        (root/'package.json').write_text('{"type":"module"}')
        code = source
        if mode in ('copy', 'borrow', 'both'):
            value = 'ready[next++ % ready.length]'
            if mode == 'copy':
                value = 'Buffer.from(' + value + ')'
            code = code.replace('const pixels = inflateSync(', 'const pixels = ready ? '+value+' : inflateSync(')
            code = code.replace('let base;', '''let base, ready, next;
parentPort.on('message', ({ preload }) => {
  if (!preload) return;
  ready = null;
  next = 0;
  ready = preload.map(data => Buffer.from(decode(data).pixels));
  parentPort.postMessage(ready.reduce((sum, row) => sum + row.length, 0));
});''')
        if mode in ('rects', 'both'):
            start = code.index('  const old = base.pixels;', code.index('function compare('))
            end = code.index('  const patches = [];', start)
            code = code[:start] + '''  const cw = width / cols, ch = height / rows;
  const rects = plan[step++ % plan.length];
  if (!rects) return;
''' + code[end:]
            code += '''
let plan, step;
parentPort.on('message', ({ rectangles }) => {
  if (!rectangles) return;
  step = 0;
  plan = rectangles.map(patches => patches?.map(p => ({
    x: p.col * 10, y: p.row * 18, w: p.cols * 10, h: p.rows * 18
  })));
  parentPort.postMessage(plan.length);
});
'''
        (root/'lib/png-patch.js').write_text(code)
    subprocess.run(['node', here/'roundtrip.mjs', sys.argv[1], *roots],
                   env=dict(os.environ, INFLATE_BOUND='1'), check=True)
