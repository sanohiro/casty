"""Median percentages against directly timed inclusive function scopes."""
import sys,json
from pathlib import Path
from statistics import median

for path in sys.argv[1:]:
    rows=list(map(json.loads,Path(path).read_text().splitlines()))
    print(Path(path).name)
    for interval in (0,100,250,500,1000):
        group=[r for r in rows if r['interval']==interval]
        assert len(group)==5
        def mid(fn):
            return round(median(fn(r) for r in group),2)
        report={}
        for name in ('inflateSync','compare','grouped'):
            if not any(name in r['cost'] for r in group):continue
            pct=[mid(lambda r:r['cost'][name]['us']*100/r['us'])]
            if interval:
                for k in ('count','center','capped'):
                    pct.append(mid(lambda r:r['stats'].get(name,{}).get(k,0)*100/r['stats']['all'][k]))
            report[name]=pct
        print(interval,mid(lambda r:r['us']/1000),report)
