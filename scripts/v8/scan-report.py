"""Medians of run means, in microseconds per call."""
from pathlib import Path
from statistics import median
import json,sys

root=Path(sys.argv[1])
for v in (24,26):
    for key in ('controls','midcontrols','repeat','natural'):
        records=list(map(json.loads,(root/f'{key}{v}.jsonl').read_text().splitlines()))
        assert len(records)==(48 if key=='natural' else 64)
        groups={}
        for r in records:
            group=(r.get('scene','ridge'),r.get('name',r.get('fn')))
            groups.setdefault(group,[]).append(r['us'])
        for (scene,fn),samples in groups.items():
            assert len(samples)=={'controls':16,'midcontrols':16,'repeat':8,'natural':12}[key]
            print(v,key,scene,fn,round(median(samples),3))
