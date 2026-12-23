"""Crop compression cost with a fixed level and different output chunk sizes."""
from statistics import median
import json,sys
for path in sys.argv[1:]:
    rows=list(map(json.loads,open(path)))
    print(path.split('/')[-1],sum(r['count'] for r in rows))
    for key in rows[0]['stats']:
        total=sum(median(r['stats'][key]['us'])*r['count'] for r in rows)
        print(key,round(total/1000,2),sum(r['stats'][key]['fullBuffers'] for r in rows),
              sum(r['stats'][key].get('different',0) for r in rows))
    for row in rows:
        print(row['scene'],row['kind'],*[round(median(x['us'])) for x in row['stats'].values()])
