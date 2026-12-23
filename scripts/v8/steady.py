"""Separate early replies from later ones without moving dropped inputs."""
from statistics import median
from collections import defaultdict
from math import ceil
import json
import sys

def summarize(path,cut=4):
    grouped=defaultdict(list)
    with open(path) as rows:
        for line in rows:
            row=json.loads(line)
            name=row.pop('variant')
            row.pop('run')
            for scene,data in row.items():
                events=data['events']
                replied=[(i,e) for i,e in enumerate(events) if 'reply' in e]
                assert len(replied)==data['outputs']
                later=[e for i,e in replied if i>=cut]
                ready=sorted((e['reply']-e['arrival'])/1000 for e in later)
                handoff=sorted((e['enter']-e['post'])/1000 for e in later if 'enter' in e and 'post' in e)
                if not ready or not handoff:
                    continue
                worst=max(replied,key=lambda pair:pair[1]['reply']-pair[1]['arrival'])[0]
                grouped[scene,name].append((int(worst<cut),len(events)-cut-len(later),
                    median(ready),ready[ceil(len(ready)*.95)-1],max(handoff)))
    for (scene,name),values in sorted(grouped.items()):
        early,*metrics=zip(*values)
        yield dict(scene=scene,variant=name,runs=len(values),earlyWorst=sum(early),
                   **dict(zip(('lateDrops','lateP50','lateP95','lateMaxHandoff'),
                              (round(median(m),3) for m in metrics))))

if __name__=='__main__':
    for row in summarize(sys.argv[1]):
        print(json.dumps(row))
