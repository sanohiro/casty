"""Recompute per-message client CPU and loopback response time."""
from pathlib import Path
import json,sys
from statistics import median
root=Path(sys.argv[1])
for v in (24,26):
    path=root/f'socket{v}.jsonl'
    if path.exists():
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
    path=root/f'sample{v}.jsonl'
    if not path.exists(): continue
    rows=list(map(json.loads,path.read_text().splitlines()))
    assert len(rows)==72
    checks=list(map(json.loads,(root/f'verify{v}.jsonl').read_text().splitlines()))
    assert len(checks)==6 and all(r['verified']==152 for r in checks)
    for scene in ('changing','same','burst','switch','tail','blind'):
        groups=[[r for r in rows if r['scenario']==scene and r['mode']==mode] for mode in ('base','sampleData')]
        assert all([r['round'] for r in g]==list(range(1,7)) for g in groups)
        for label,f in [('cpuUs',lambda r:sum(r['cpu'].values())/128),('wallUs',lambda r:r['wall']*1000/128),
                        ('p95Us',lambda r:sorted(r['latency'])[121]*1000),('MiB',lambda r:r['peak']/1024)]:
            a,b=([f(r) for r in g] for g in groups)
            print(v,'sample',scene,label,round(median(a),1),round(median(b),1),
                  round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)))
    live=root/f'paced{v}.jsonl'
    if live.exists():
        runs=list(map(json.loads,live.read_text().splitlines()))
        assert len(runs)==24
        for scene in ('same','burst','moving'):
            groups=[[r for r in runs if r['mode']==mode and r['scene']==scene] for mode in ('base','sampleData')]
            assert all([r['round'] for r in g]==list(range(1,5)) for g in groups)
            for g in groups: print(v,scene,g[0]['mode'],[(r['frames'],r['same'],r['hits']) for r in g])
            a,b=([sum(r['cpu'].values())/r['frames'] for r in g] for g in groups)
            print(v,scene,'paced CPU us/frame',round(median(a),1),round(median(b),1),
                  round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)))
    live=root/f'streak{v}.jsonl'
    if live.exists():
        checks=list(map(json.loads,(root/f'streak-check{v}.jsonl').read_text().splitlines()))
        assert len(checks)==6 and all(r['verified']==152 for r in checks)
        runs=list(map(json.loads,live.read_text().splitlines()))
        assert len(runs)==24
        for scene in ('same','burst','moving'):
            groups=[[r for r in runs if r['mode']==mode and r['scene']==scene] for mode in ('base','streak')]
            assert all([r['round'] for r in g]==list(range(1,5)) for g in groups)
            a,b=([sum(r['cpu'].values())/r['frames'] for r in g] for g in groups)
            print(v,scene,'streak CPU us/frame',round(median(a),1),round(median(b),1),
                  round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)),
                  [[r['frames'] for r in g] for g in groups])
    path=root/f'order{v}.jsonl'
    if path.exists():
        rows=list(map(json.loads,path.read_text().splitlines()))
        assert len(rows)==54
        for scene in ('same','burst','moving'):
            groups=[[r for r in rows if r['mode']==mode and r['scene']==scene]
                    for mode in ('base','unchanged','streak')]
            assert all([r['round'] for r in g]==list(range(1,7)) for g in groups)
            a,b,c=([sum(r['cpu'].values())/r['frames'] for r in g] for g in groups)
            print(v,scene,'A/A/B',[round(median(g),1) for g in (a,b,c)],
                  [(round(median(100*(y/x-1) for x,y in zip(left,right)),1),
                    sum(y<x for x,y in zip(left,right))) for left,right in ((a,b),(a,c),(b,c))],
                  'frames',[[r['frames'] for r in g] for g in groups])
