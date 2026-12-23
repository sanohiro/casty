"""Weight costs by the number of eligible quiet pairs in each scene."""
from statistics import median
from pathlib import Path
import json
import sys

for v in (24,26):
    files=[(Path(sys.argv[1])/f'exact{v}-{i}.jsonl').read_text().splitlines() for i in (1,2,3)]
    assert len(set(map(len,files)))==1
    rows=[]
    for records in zip(*(map(json.loads,lines) for lines in files)):
        scene=records[0]['scene']
        count=records[0]['quiet']
        assert all(r['scene']==scene and r['quiet']==count for r in records)
        if not count:continue
        costs=[median(median(r[key]) for r in records) for key in ('original','exact')]
        rows.append((scene,count,*costs))
    total=sum(n for _,n,*_ in rows)
    print(json.dumps(dict(node=v,quiet=total,scenes=len(rows),wins=sum(b<a for _,_,a,b in rows),
        before=sum(n*a for _,n,a,_ in rows)/total,after=sum(n*b for _,n,_,b in rows)/total,
        examples=[row for row in rows if row[0] in ('freshTop','freshScore','ad','feed','gallery','freshPlot')])))
