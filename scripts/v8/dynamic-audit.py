"""Prepare a separate run counting emitted full frames and crops."""
from pathlib import Path
import sys,json
lab=Path(sys.argv[1]).resolve()
out=lab/'trace'
out.mkdir()
for name in ('base','trial','bands1','bands5','bands11'):
    (out/name).symlink_to(lab/name)
jobs=json.loads((lab/'jobs.json').read_text())
(out/'jobs.json').write_text(json.dumps([[node,m,'0',*s] for node,m,r,*s in jobs if r=='1']))
