"""Separate useful early exits from existing ones and compare like rotations."""
import json,sys
from collections import Counter
from pathlib import Path
from statistics import median
root=Path(sys.argv[1])
def read(name):
    return list(map(json.loads,(root/(name+'.jsonl')).read_text().splitlines()))
for v in ('24','26'):
    checks=read('check'+v)
    assert len(checks)==14 and sum(r['patches'] for r in checks)==230
    assert [sum(r['stops'][j] for r in checks) for j in range(4)]==[46,92,92,92]
    for name in ('compare-up','compare-hint'):
        rows=read(name+v)
        assert len(rows)==11
        for r in rows:
            def paired(key):
                a,b,c,d=r[key]
                assert len(a)==len(b)==len(c)==len(d)==8
                return [(round(median(100*(y/x-1) for x,y in zip(b,trial)),1),
                         sum(y<x for x,y in zip(b,trial))) for trial in [c,d]]
            print(v,name,r['scene'],paired('cpu'),paired('samples'))
    scenes=read('chrome'+v)
    assert len(scenes)==49
    events=[p for r in scenes for p in r['results']]
    print(v,len(events),Counter(tuple(p['stops']) for p in events))
    for r in scenes:
        changed=[p for p in r['results'] if p['sizes'][0]!=p['sizes'][1]]
        if changed: print(v,r['scene'],len(changed),sum(p['sizes'][0]-p['sizes'][1] for p in changed))
