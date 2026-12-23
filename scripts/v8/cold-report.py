"""Median across fresh processes, with one fixed order within each pass."""
import json,sys
from statistics import median,mean
from pathlib import Path
for v in (24,26):
    root=Path(sys.argv[1])
    records=list(map(json.loads,(root/f'cold{v}.jsonl').read_text().splitlines()))
    for variant in ('native','view'):
        runs=[r['samples'] for r in records if r['variant']==variant]
        assert len(runs)==16
        for k in range(4):
            print(v,variant,k+1,*[round(median(r[k]['times'][j] for r in runs),2) for j in range(6)],
                  round(median(sum(r[k]['times']) for r in runs),2))
        print(v,variant,'warm',round(median(mean(sum(s['times']) for s in r[4:]) for r in runs),2))
    for variant in ('native','view','16','14','12','10'):
        runs=[r['samples'] for r in map(json.loads,(root/f'small{v}.jsonl').read_text().splitlines()) if r['variant']==variant]
        assert len(runs)==12
        print(v,variant,'first, pass, warm',
              round(median(r[0]['times'][0] for r in runs),1),
              round(median(sum(r[0]['times']) for r in runs),1),
              round(median(mean(sum(s['times']) for s in r[4:]) for r in runs),1))
    rotated=list(map(json.loads,(root/f'rotate{v}.jsonl').read_text().splitlines()))
    for variant in ('native','view','16'):
        runs=[r for r in rotated if r['variant']==variant]
        first=[]
        for offset in range(6):
            group=[r['samples'][0] for r in runs if r.get('offset',0)==offset]
            assert len(group)==6
            first.append(round(median(s['times'][0] for s in group)))
        print(v,variant,first,round(median(sum(r['samples'][0]['times']) for r in runs)))
