"""Separate comparison, packing, compression and inflation by subtracting nested scopes."""
from pathlib import Path
from statistics import median
import json,sys

for path in sys.argv[1:]:
    cases={}
    for row in map(json.loads,Path(path).read_text().splitlines()):
        cost=row['cost']
        def ms(name):return cost.get(name,{}).get('us',0)/1000
        values=[row['patches'],row['us']/1000,ms('inflateSync'),ms('compare')-ms('crop'),
                ms('crop')-ms('deflateSync')-ms('prefix'),ms('prefix'),ms('deflateSync')]
        assert min(values)>=0
        cases.setdefault((row['node'],row['scene'],row['mode'],row['length']),[]).append(values)
    for key,group in cases.items():
        assert len(group)==5
        print(*key,*[round(median(items),2) for items in zip(*group)])
