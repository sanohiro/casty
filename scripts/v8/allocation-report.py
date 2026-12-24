"""Compare within-process pairs and independent process memory peaks."""
from pathlib import Path
import json,sys
from statistics import median
from math import ceil

root=Path(sys.argv[1])

def rows(p):
    return [json.loads(line) for line in p.read_text().splitlines()]

for v in ('24','26'):
    groups=[rows(root/f'pressure{v}-{i}.jsonl') for i in (1,2,3)]
    assert all(len(g)==13 for g in groups)
    for method in ('base','evalDensity','halfOutput','poolIDAT','poolSeed','halfPool'):
        def metric(load,key,fn):
            values=[fn(r[key]) for g in groups for r in g if r['method']==method and r['load']==load]
            assert len(values)==3
            return round(median(values),3)
        print(v,method,'peak MiB',metric('idle','peakKiB',lambda x:x/1024),
              'pair ms',metric('idle','times',median),
              'read p95 ms',metric('busy','reads',lambda xs:sorted(xs)[ceil(.95*len(xs))-1]))
    for name in ('compare','compare-phase'):
        path=root/f'{name}{v}.jsonl'
        if not path.exists(): continue
        for r in rows(path):
            def change(key):
                ref,*variants=r[key]
                assert all(len(x)==8 for x in r[key])
                return [round(median(100*(a/b-1) for a,b in zip(xs,ref)),1) for xs in variants]
            print(v,name,r['scene'],'ms%',change('samples'),'cpu%',change('cpu'))
audit=root/'audit.jsonl'
if audit.exists():
    records=rows(audit)
    for group in sorted({r['group'] for r in records}):
        pairs=[p for r in records if r['group']==group for p in r['pairs']]
        for minimum in (0,8192):
            selected=[p for p in pairs if p['broad'] and p['delta']>=minimum]
            print(group,len(pairs),'delta >=',minimum,'selected',len(selected),
                  'missed patches',sum(p['patch'] for p in selected),
                  'extra KiB',round(sum(p['saved'] for p in selected)/1024))
