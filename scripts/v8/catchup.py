"""How long until the parser has acknowledged this input or a newer one?"""
import json
import math
from statistics import median
import sys

def measure(scene):
    events=scene['events']
    assert 'reply' in events[-1]
    assert all(a['arrival']<=b['arrival'] for a,b in zip(events,events[1:]))
    replies=[e['reply'] for e in events if 'reply' in e]
    assert replies==sorted(replies) and len(replies)==scene['outputs']
    lag=[]
    later=[]
    wall=[]
    for event in reversed(events):
        if 'reply' in event:
            ack=event['reply']
            wall.append(event['parserWall'])
        elapsed=(ack-event['arrival'])/1000
        assert elapsed>=0
        lag.append(elapsed)
        if 'reply' not in event:
            later.append(elapsed)
    return dict(outputs=len(replies),skips=len(later),mean=sum(lag)/len(lag),
        p50=median(lag),p95=sorted(lag)[math.ceil(len(lag)*.95)-1],
        parserWall=sum(wall)/len(wall)/1000,perOutput=(scene['cpuMs']+scene['decodeMs'])/len(replies))

def summary(path,scene):
    methods={}
    with open(path) as source:
        for row in map(json.loads,source):
            methods.setdefault(row['variant'],[]).append(measure(row[scene]))
    for method,values in methods.items():
        yield dict(variant=method,**{k:round(median(r[k] for r in values),3) for k in values[0]})

if __name__=='__main__':
    for row in summary(*sys.argv[1:]):
        print(json.dumps(row))
