"""Compare process CPU, wall time and RSS at each preparation stage."""
from pathlib import Path
import json,sys
from statistics import median

root=Path(sys.argv[1])
methods=['base','preparedSync','evalBulk','evalDensity','upChannel']
for v in (24,26):
    def read(name):
        return list(map(json.loads,(root/f'{name}{v}.jsonl').read_text().splitlines()))
    records=read('local')
    assert len(records)==75
    assert len(read('compare-local'))==3
    for scene in ('ad2','window2','wide2'):
        groups=[[r for r in records if r['scene']==scene and r['method']==m] for m in methods]
        for g in groups:
            assert [r['round'] for r in g]==[1,2,3,4,5]
            assert all(len(r['times'])==46 for r in g)
        for field,scale in [('cpuMs',46),('elapsed',46),('peakKiB',1024)]:
            values=[[r[field]/scale for r in g] for g in groups]
            print(v,scene,field if scale==46 else 'peakMiB',
                  [round(median(xs),3) for xs in values],
                  'adjacent % and wins',[(round(median(100*(b/a-1) for a,b in zip(x,y)),1),
                  sum(b<a for a,b in zip(x,y))) for x,y in zip(values,values[1:])])
    if not (root/f'encode{v}.jsonl').exists(): continue
    records=read('encode')
    assert len(records)==72
    for scene in ('ad2','window2','quarter2','topOnly'):
        groups=[[r for r in records if r['scene']==scene and r['method']==m] for m in ('base','hist','match')]
        for g in groups:
            assert [r['round'] for r in g]==list(range(1,7)) and all(len(r['times'])==46 for r in g)
        for k in ('cpuMs','elapsed'):
            a,b,c=([r[k]/46 for r in g] for g in groups)
            print(v,scene,k,[round(median(xs),3) for xs in (a,b,c)],
                  [(round(median(100*(y/x-1) for x,y in zip(a,group)),1),
                    sum(y<x for x,y in zip(a,group))) for group in (b,c)])
    if (root/f'check{v}.jsonl').exists():
        checks=read('check')
        assert len(checks)==22
        for r in checks:
            if 'period' in r or any(r['changed']): print(v,r)
    if (root/f'replay{v}.jsonl').exists():
        sync=read('check-local')
        assert len(sync)==2 and all(len(r)==6 and all(len(s['ready'])==s['outputs']==24 for s in list(r.values())[2:]) for r in sync)
        runs=read('replay')
        assert len(runs)==8
        for scene in list(runs[0])[2:]:
            groups=[[r[scene] for r in runs if r['variant']==name] for name in ('base','localMatch')]
            assert all(len(g)==4 for g in groups)
            assert all(s['outputs']==len(s['ready']) for g in groups for s in g)
            cpu=[[s['cpuMs']+s['decodeMs'] for s in g] for g in groups]
            print(v,scene,'total CPU',[round(median(a),2) for a in cpu],
                  'wins',sum(b<a for a,b in zip(*cpu)),'outputs',[[s['outputs'] for s in g] for g in groups])
