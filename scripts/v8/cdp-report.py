"""Recompute per-message client CPU and loopback response time."""
from pathlib import Path
import json,sys
from statistics import median
root=Path(sys.argv[1])
for v in (24,26):
    path=root/f'socket{v}.jsonl'
    if not path.exists(): continue
    data=list(map(json.loads,path.read_text().splitlines()))
    assert len(data)==90
    for scene in ('changing','same','burst','switch','tail'):
        groups=[[r for r in data if r['scenario']==scene and r['mode']==mode] for mode in ('base','copyData','onRepeat')]
        for group in groups:
            assert [r['round'] for r in group]==list(range(1,7))
            assert all(len(r['latency'])==r['n']==128 for r in group)
        for label,f in [('cpuUs',lambda r:sum(r['cpu'].values())/128),('wallUs',lambda r:r['wall']*1000/128),
                        ('p95Us',lambda r:sorted(r['latency'])[121]*1000),('MiB',lambda r:r['peak']/1024)]:
            a,b,c=([f(r) for r in g] for g in groups)
            print(v,scene,label,[round(median(g),1) for g in (a,b,c)],
                  [(round(median(100*(y/x-1) for x,y in zip(a,g)),1),sum(y<x for x,y in zip(a,g))) for g in (b,c)])
