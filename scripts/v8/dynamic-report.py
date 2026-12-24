"""Compare process-matched DSR, DA1 and CPU. Never pool tail latencies."""
from pathlib import Path
from statistics import median
import json,sys
root=Path(sys.argv[1])
def read(path):return list(map(json.loads,path.read_text().splitlines()))
def stats(groups,f):
    a,b=([f(r) for r in g] for g in groups)
    return [round(median(g),3) for g in (a,b)]+[round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b))]
def p95(a):return sorted(a)[(len(a)*95-1)//100]
cpu=lambda r:sum(r['cpu'].values())/1000
if (root/'terminal.jsonl').exists():
    rs=read(root/'terminal.jsonl')
    assert len(rs)==72
    for version,scene in sorted({(r['node'],r['scene']) for r in rs}):
        groups=[[r for r in rs if (r['node'],r['scene'],r['job'])==(version,scene,m)] for m in ('base','trial')]
        for g in groups:
            assert [r['round'] for r in g]==[1,2,3,4]
            assert all(len(r['times'])==len(r['input'])==len(r['gaps'])==72 and r['cols']>=160 and r['rows']>=41 for r in g)
        print(version,scene,'cpu',stats(groups,cpu),'DA1',stats(groups,lambda r:median(r['times'])),
              'tail',stats(groups,lambda r:p95(r['times'])),'DSR',stats(groups,lambda r:p95(r['input'])))
if (root/'audit.jsonl').exists():
    audit=read(root/'audit.jsonl')
    assert len(audit)==18
    for r in audit:
        assert r['patches']=='0'+'1'*80 and not r['backoff']
        assert len({t['bytes'] for t in audit if t['node']==r['node'] and t['scene']==r['scene']})==1
for f in sorted((root/'perf').glob('base*.jsonl')):
    groups=[read(f),read(f.with_name(f.name.replace('base','trial')))]
    assert all(len(g)==6 for g in groups)
    assert len({r['counts'] for g in groups for r in g})==1
    print(f.stem,'CPU',stats(groups,cpu),'wall',stats(groups,lambda r:r['wall']),'p95',stats(groups,lambda r:p95(r['latencies'])))
for f in sorted((root/'history').glob('check*.jsonl')):
    rs=read(f)
    for hz in (24,60):
        for scene in sorted({r['scene'] for r in rs}):
            base,*vs=[r for r in rs if r['scene']==scene and r['hz']==hz]
            assert [r['mode'] for r in (base,*vs)]==['base','once','twice','short']
            if not any(r['early'] for r in vs):continue
            print(f.stem,hz,scene,base['patches'],[(r['early'],r['wins'],r['patches']-base['patches'],
                  r['comparisons']+r['seeds']-base['comparisons']-base['seeds'],round(100*(r['bytes']/base['bytes']-1),1)) for r in vs])
