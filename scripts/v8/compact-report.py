"""Aggregate by rotation before comparing per-scene latency quantiles."""
import json
from pathlib import Path
from statistics import median,mean
import sys

sys.dont_write_bytecode=True
from suite import stats,middle

rows={}
for path in sys.argv[1:]:
    for item in map(json.loads,Path(path).read_text().splitlines()):
        method=item.pop('variant')
        run=item.pop('run')
        group=rows.setdefault(method,{}).setdefault(run,{})
        assert not group.keys() & item.keys()
        for scene,s in item.items():
            assert (s['input50'] is None)==(s['input95'] is None)
            group[scene]=dict(**stats(s),volume=s['volume'])
reference=next(iter(rows.values()))
names=set(reference[1])
for name,runs in rows.items():
    assert runs.keys()==reference.keys()
    totals=[]
    for scenes in runs.values():
        assert scenes.keys()==names
        totals.append({k:(mean if k in ('p50','p95') else sum)(s[k] for s in scenes.values())
                       for k in next(iter(scenes.values()))})
    print(json.dumps(dict(method=name,runs=len(runs),scenes=len(names),**middle(totals))))
