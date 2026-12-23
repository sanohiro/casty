"""Keep first, second and third actual calls separate from frame timings."""
import json,sys
from statistics import median
from pathlib import Path

for v in (24,26):
    rows=list(map(json.loads,(Path(sys.argv[1])/f'sparse{v}.jsonl').read_text().splitlines()))
    for variant in ('laneSpread','laneView','laneBytes'):
        scans=[]
        for r in rows:
            if r['variant']!=variant:continue
            stats=[r[name]['laneStats']['scans'] for name in ('ridgeBottom','ridgeCenter','ridgeLong')]
            assert [s[0][0] for s in stats]==[False,True,False] and all(len(s)==1 for s in stats)
            scans.append([s[0][1] for s in stats])
        assert len(scans)==6
        print(v,variant,[round(median(x)) for x in zip(*scans)],round(median(map(sum,scans))))
