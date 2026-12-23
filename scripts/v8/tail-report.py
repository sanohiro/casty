"""Conditional middle-window census on pairs already flagged by late()."""
import json
from pathlib import Path
import sys

for path in sys.argv[1:]:
    for scene in map(json.loads,Path(path).read_text().splitlines()):
        rows=[]
        for hit,first,extra in zip(scene['hits'],scene['slots'],scene['extra']):
            n=sum(bin(i).count('1') for i in first)
            m=sum(bin(i).count('1') for i in extra)
            rows.append((hit[1],n>=8,n>10 or (n>=6 and m>=10),6<=n<=10))
        assert len(rows)==len(scene['hits'])==len(scene['slots'])==len(scene['extra'])
        print(scene['scene'],len(rows),sum(x[0] for x in rows),
              *[(sum(x[k]*x[0] for x in rows),sum(x[k]*(1-x[0]) for x in rows)) for k in (1,2)],
              sum(x[3] for x in rows))
