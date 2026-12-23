"""Run local test windows from isolated copies of the product baseline."""
import os, subprocess, sys, tempfile
from pathlib import Path
from evaluation import build

def edit(path, *changes):
    text=path.read_text()
    for old,new in changes:
        assert text.count(old)==1, old
        text=text.replace(old,new)
    path.write_text(text)

out=Path(sys.argv[1])
out.mkdir()
with tempfile.TemporaryDirectory() as lab:
    for mode in ('base','evalDensity','evalLarge','rgbAuto','inline'):
        dest=Path(lab)/mode
        dest.mkdir()
        archive=subprocess.check_output(['git','archive','b077496','bin','lib','scripts/e2e','package.json'])
        subprocess.run(['tar','xf','-'],cwd=dest,input=archive,check=True)
        (dest/'node_modules').symlink_to(Path('node_modules').resolve())
        if mode=='inline':
            (dest/'lib/kitty.js').write_bytes(Path('lib/kitty.js').read_bytes())
        elif mode=='rgbAuto':
            from evaluation_rgb import build as rgb
            rgb(dest,mode,edit)
            edit(dest/'lib/kitty.js',('  let bytes = patches ? 0 : full ?', '''  if (full) console.error('eval-route rgb');
  let bytes = patches ? 0 : full ?'''))
        elif mode!='base':
            build(dest,mode)
            worker=dest/'lib/png-patch.js'
            worker.write_text(worker.read_text().replace('    if (ready?.skip)',"""    const header=typeof data==='string' ? Buffer.from(data.slice(0,36),'base64') : Buffer.from(data.buffer,data.byteOffset,24);
    console.error('eval-route',ready ? ready.skip ? 'skip' : 'resume' : 'fallback',
      cols,rows,header.readUInt32BE(16),header.readUInt32BE(20),typeof data,!!pendingSeed);
    if (ready?.skip)"""))
    pairs=[('base','file'),('evalDensity','file'),('evalLarge','file'),('rgbAuto','file'),('base','inline'),('inline','inline')]
    if os.getenv('PAIR_ONLY'):
        pairs=pairs[:3]
    for i in range(int(os.environ.get('ROUNDS','3'))):
        for mode,transport in pairs[i:]+pairs[:i]:
            with (out/f'{mode}-{transport}.jsonl').open('a') as f:
                subprocess.run(['node','scripts/v8/evaluation-terminal.mjs',Path(lab)/mode,transport],
                               stdout=f,check=True,timeout=85)
