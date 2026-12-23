"""Compare worker medians or actual receiver opportunities."""
from statistics import median
from pathlib import Path
import json,sys

for name in sys.argv[1:]:
    print(Path(name).name)
    rows=list(map(json.loads,Path(name).read_text().splitlines()))
    if 'samples' in rows[0]:
        for row in rows:
            print(row['scene'],*[round(median(x),3) for x in row['samples']])
        print('sum',*[round(sum(map(median,g)),3) for g in zip(*(r['samples'] for r in rows))])
        continue
    for method in dict.fromkeys(r['variant'] for r in rows):
        results=[]
        for row in rows:
            if row['variant']!=method:continue
            scenes=[s for s in row.values() if isinstance(s,dict)]
            def total(key):return sum(s[key] for s in scenes)
            partial=sum(s.get('partialCalls',s.get('hits')) for s in scenes)
            screens=total('workerBytes')/(3841*720) if 'workerBytes' in scenes[0] else None
            results.append([total('outputs'),total('patches'),total('inflates'),partial,
                            screens,total('cpuMs'),total('cpuMs')+total('decodeMs')])
        print(method,*[round(median(x),3) if None not in x else '-' for x in zip(*results)])
