"""Sum per-scene medians, including failed probes and base recovery."""
from statistics import median
import json,sys
for path in sys.argv[1:]:
    rows=list(map(json.loads,open(path)))
    print(path.split('/')[-1],len(rows))
    for group in zip(*(r['stats'] for r in rows)):
        print(group[0]['mode'],*[round(sum(r[k] for r in group),2) for k in ('full','partial','hits','screens')],
              round(sum(median(r['ms']) for r in group),2))
    for row in rows:
        print(row['scene'],*[round(median(r['ms']),2) for r in row['stats']])
