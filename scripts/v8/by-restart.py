"""Stratify a completed rotation by observed restart use, never by its speed."""
from collections import defaultdict
import json
from statistics import median
from pathlib import Path
import sys

sys.dont_write_bytecode=True
from suite import stats
from volume import volumes

rows=defaultdict(dict)
for file in sys.argv[1:]:
    scale=Path(file).stem.split('-')[-1]
    width,height={'retina':(2560,1440),'fhd':(1920,1080)}.get(scale,(1280,720))
    for line in open(file):
        r=json.loads(line)
        run,name=r.pop('run'),r.pop('variant')
        for scene,s in r.items():
            v=volumes(s,width,height,name)
            assert (run,name) not in rows[scene]
            rows[scene][run,name]={**stats(s), 'restarts':s['hits'],'worker':v['worker'],
                'volume':v['total'],'reserved':max(e.get('reserved',0) for e in s['events']),
                'decode':s['inflateUs']/1000}
keys=set(next(iter(rows.values())))
assert all(set(group)==keys for group in rows.values())
runs=sorted({run for run,_ in keys})
methods=sorted({mode for _,mode in keys})
used={scene for scene,records in rows.items() if any(s['restarts'] for s in records.values())}
for label,group in [('any',used),('none',set(rows)-used),('all',set(rows))]:
    if not group:continue
    for method in methods:
        totals=[]
        for run in runs:
            items=[rows[scene][run,method] for scene in sorted(group)]
            total={key:sum(row[key] for row in items) for key in items[0]}
            for key in ('p50','p95'):total[key]/=len(items)
            total['reserved']=max(row['reserved'] for row in items)
            totals.append(total)
        summary={k:round(median(row[k] for row in totals),3) for k in totals[0]}
        print(json.dumps(dict(group=label,scenes=sorted(group),variant=method,**summary)))
