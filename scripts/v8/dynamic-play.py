"""Prepare a separate file-transfer run using the captured clip."""
from pathlib import Path
import sys,shutil,json
lab=Path(sys.argv[1]).resolve()
root=lab/'play'
(root/'video').mkdir(parents=True)
(root/'video/band.json').symlink_to(lab/'dynamic/video.json')
(root/'trial').symlink_to(lab/'trial')
shutil.copytree(lab/'trial/lib',root/'runs/lib')
shutil.copy(lab/'trial/package.json',root/'runs')
shutil.copy(lab/'runs.mjs',root/'runs/lib/png-patch.js')
(root/'runs/node_modules').symlink_to(Path('node_modules').resolve())
frames=json.loads((root/'video/band.json').read_text())
assert all(a['data']!=b['data'] for a,b in zip(frames,frames[1:]))
jobs=[]
for r in (1,2,3,4,0):
    for node in sys.argv[2:]:
        for mode in (['trial','runs'] if r%2 else ['runs','trial']):
            jobs.append([node,mode,str(r),'video'])
(root/'jobs.json').write_text(json.dumps(jobs))
