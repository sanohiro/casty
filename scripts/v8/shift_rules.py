"""Offline predictions from recorded offsets. No frame content is needed."""
from collections import Counter
import json
from pathlib import Path
import sys

def test(shifts, separate):
    if separate and shifts.count(0)>=4:
        return True
    hits=sorted(s for s in shifts if s is not None and not (separate and s==0))
    return any(b-a<=512 for a,b in zip(hits,hits[3:]))

def build(directory, bands, shifts):
    rows=iter(map(json.loads,(directory/shifts).read_text().splitlines()))
    for group in map(json.loads,(directory/bands).read_text().splitlines()):
        scene=group['scene']
        for pair in group['pairs']:
            r=next(rows)
            assert r['scene']==scene and r['i']==pair['i']
            assert all(len(row)==15 for row in r['offsets'])
            small=pair['delta']<=pair['length']*0.0006
            results=[int(small and test(row,split)) for row in r['offsets'] for split in (False,True)]
            yield scene,[sum(pair['hits']),int(pair['patch']),int(small),*pair['hints'],*results]
    assert next(rows,None) is None

if __name__=='__main__':
    counts=Counter()
    for scene,row in build(Path(sys.argv[1]),*sys.argv[2:]):
        group='mix' if scene.startswith('mix') else 'fresh' if scene.startswith('fresh') else 'initial'
        for i,matched in enumerate(row[6:]):
            counts[group,i,row[1],matched]+=1
    for group in sorted({k[0] for k in counts}):
        for i in range(6):
            print(json.dumps(dict(group=group,bytes=(3,6,12)[i//2],separate=bool(i%2),
                found=counts[group,i,1,1],missed=counts[group,i,1,0],
                wasted=counts[group,i,0,1],avoided=counts[group,i,0,0])))
