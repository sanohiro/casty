"""Run local test windows from isolated copies of the product baseline."""
import os, subprocess, sys, tempfile
from pathlib import Path
from evaluation import build

out=Path(sys.argv[1])
out.mkdir()
with tempfile.TemporaryDirectory() as lab:
    for mode in ('base','evalDensity','evalLarge','inline'):
        dest=Path(lab)/mode
        dest.mkdir()
        archive=subprocess.check_output(['git','archive','b077496','bin','lib','scripts/e2e','package.json'])
        subprocess.run(['tar','xf','-'],cwd=dest,input=archive,check=True)
        (dest/'node_modules').symlink_to(Path('node_modules').resolve())
        if mode=='inline':
            (dest/'lib/kitty.js').write_bytes(Path('lib/kitty.js').read_bytes())
        elif mode!='base':
            build(dest,mode)
            worker=dest/'lib/png-patch.js'
            worker.write_text(worker.read_text().replace('    if (ready?.skip)',"""    console.error('eval-route',ready ? ready.skip ? 'skip' : 'resume' : 'fallback');
    if (ready?.skip)"""))
    pairs=[('base','file'),('evalDensity','file'),('evalLarge','file'),('base','inline'),('inline','inline')]
    for i in range(int(os.environ.get('ROUNDS','3'))):
        for mode,transport in pairs[i:]+pairs[:i]:
            with (out/f'{mode}-{transport}.jsonl').open('a') as f:
                subprocess.run(['node','scripts/v8/evaluation-terminal.mjs',Path(lab)/mode,transport],
                               stdout=f,check=True,timeout=85)
