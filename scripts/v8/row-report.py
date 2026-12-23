"""Separate full-image inflation from partial header probes."""
import json
from pathlib import Path
from statistics import median
import sys

root=Path(sys.argv[1])
for path in ('row-proof.jsonl','row-late.jsonl','row-edge.jsonl'):
    if not (root/path).exists():continue
    proof=list(map(json.loads,(root/path).read_text().splitlines()))
    for size in (1,2,4):
        pairs=[x for row in proof if row['chunks']==size for x in row['spans']]
        k=2 if path=='row-proof.jsonl' else 8
        print(json.dumps(dict(source=path,chunks=size,total=len(pairs),enough=sum(x[3] is not None for x in pairs),
            hits=sum(x[1]*x[k] for x in pairs),wasted=sum((1-x[1])*x[k] for x in pairs))))
totals={}
for source in sys.argv[2:]:
    for row in map(json.loads,Path(source).read_text().splitlines()):
        method=row.pop('variant')
        run=row.pop('run')
        entry=totals.setdefault(method,{}).setdefault(run,{})
        assert not entry.keys() & row.keys()
        entry.update(row)
for method,runs in totals.items():
    per=[]
    for scenes in runs.values():
        lane=scenes.get('harborLane')
        sampled=sum(r['laneStats']['pairs'] for r in scenes.values())
        used=sum(r['laneStats']['used'] for r in scenes.values())
        extra=sum(r['laneStats'].get('extra',0) for r in scenes.values())
        size={'laneLate':32,'laneDeep':16}.get(method,8)
        stats=dict(prefixCalls=(sampled+extra)*2,prefixKiB=size*sampled+32*extra,hints=used)
        if lane:
            stats.update(laneCrops=lane['patches'],laneP50=median(lane['ready']),laneKiB=lane['bytes']*.75/1024)
        per.append(stats)
    print(json.dumps(dict(method=method,**{k:round(median(r[k] for r in per),3) for k in per[0]})))
