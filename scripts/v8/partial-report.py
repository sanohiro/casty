"""Account for failed probes and re-expanding the previous full image."""
from collections import defaultdict
import json,sys
for path in sys.argv[1:]:
    rows=list(map(json.loads,open(path)))
    print(path.split('/')[-1],len(rows))
    by_mode=defaultdict(list)
    for r in rows:by_mode[r['mode'],r['percent']].append(r)
    for key,items in by_mode.items():
        print(*key,*[round(sum(r[k] for r in items),2) for k in ('full','partial','hits','screens')])
    for scene in sorted({r['scene'] for r in rows}):
        best=min((r for r in rows if r['scene']==scene),key=lambda r:r['screens'])
        print(scene,best['mode'],best['percent'],best['screens'],best['hits'],best['patches'])
