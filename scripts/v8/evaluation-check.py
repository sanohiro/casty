"""Check the saved M1 runs independently of the summary tables."""
import json
from collections import Counter
from pathlib import Path

root=Path('docs/v8/data/evaluation/m1')

def read(name):
    return [json.loads(line) for line in (root/(name+'.jsonl')).read_text().splitlines()]

for v in ('24','26'):
    count=0
    for group,n in dict(rgb=4, main=4, crop=3, high=3, retina=3, hybrid=4).items():
        rows=read('check-'+group+v)
        assert len({r['variant'] for r in rows})==len(rows)==n
        for row in rows:
            scenes=[s for s in row.values() if isinstance(s,dict)]
            assert len(scenes)==(3 if group=='main' else 2)
            assert all(s['outputs']==len(s['ready'])==24 for s in scenes)
            count+=sum(s['outputs'] for s in scenes)
    print('Node',v,'lockstep outputs',count)
    for group,n in dict(broad=4,costs=4,long=4,FHD=3,RETINA=3,rgb=4,file=4,planned=5,hybrid=4,chrome=2).items():
        rows=read(group+v)
        variants={r['variant'] for r in rows}
        assert len(variants)==n and 'base' in variants
        assert Counter((r['run'],r['variant']) for r in rows)==Counter(
            (i,name) for name in variants for i in range(1,3 if group=='chrome' else 4))
        for r in rows:
            if group=='chrome':
                assert len(r['typing']['lagMs'])==40 and r['scroll']['distance']==4000
            else:
                for s in (s for s in r.values() if isinstance(s,dict)):
                    assert s['outputs']==len(s['ready'])>0
    assert len(read('pair/reset'+v))==3 and len(read('pair/pressure'+v))==7
    assert all(len(s['cycles'])==10 for s in read('pair/reset'+v))
    for group,methods,rounds in [('terminal',6,3),('noise',3,2)]:
        paths=list((root/(group+v)).glob('*.jsonl'))
        assert len(paths)==methods
        for p in paths:
            runs=read(str(p.relative_to(root).with_suffix('')))
            assert len(runs)==rounds
            assert all(len(r['observations'])==8 for r in runs)
            print(v,group,p.stem,Counter(s.split()[0] for r in runs for s in r['routes']))
