"""Assign elapsed intervals to stages, reporting GC overlap separately."""
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import sys

def overlap(spans,begin,end):
    return sum(max(0,min(end,t+d)-max(begin,t)) for t,d in spans)

def p95(items):
    return round(sorted(items)[math.ceil(len(items)*.95)-1]/1000,3)

def breakdown(e):
    if 'reply' not in e:
        return
    if 'prepare' not in e:
        return
    steps=['arrival','prepare']
    labels=['queue']
    if 'post' in e or 'return' in e:
        steps+=['post','enter','decode','decoded','done','return']
        labels+=['dispatch','handoff','seed','decode','compare','back']
    steps+=['sent','reply']
    labels+=['output','receiver']
    if any(k not in e for k in steps):
        return
    times=[e[k] for k in steps]
    if sorted(times)!=times:
        return
    return {k:b-a for k,a,b in zip(labels,times,times[1:])}

if __name__ == '__main__':
    groups=defaultdict(list)
    for path in sys.argv[1:]:
        for line in Path(path).read_text().splitlines():
            r=json.loads(line)
            mode,run=r.pop('variant'),r.pop('run')
            for scene,s in r.items():
                assert len(s['ready'])==sum('reply' in e for e in s['events'])
                groups[scene,mode].append(s)
    for (scene,mode),runs in groups.items():
        byStage=defaultdict(list)
        slow=Counter()
        samples=0
        for run in runs:
            for e in run['events']:
                times=breakdown(e)
                if not times:
                    continue
                samples+=1
                elapsed=e['reply']-e['arrival']
                assert elapsed==sum(times.values())
                if elapsed>=33333:
                    slow[max(times,key=times.get)]+=1
                for name,value in times.items():
                    byStage[name].append(value)
                byStage['total'].append(elapsed)
                byStage['parserCPU'].append(e['parser'])
                if 'parserWall' in e:
                    byStage['parserWall'].append(e['parserWall'])
                    byStage['outsideParser'].append(times['receiver']-e['parserWall'])
                for label in ['mainGC','workerGC']:
                    byStage[label].append(overlap(run[label],e['arrival'],e['reply']))
        print(json.dumps(dict(scene=scene,variant=mode,classified=samples,
            outputs=sum(r['outputs'] for r in runs),slowestStageOver33ms=slow,
            p95ms={k:p95(v) for k,v in byStage.items()},
            maxms={k:round(max(v)/1000,3) for k,v in byStage.items()})))
