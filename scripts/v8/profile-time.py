"""Check sample count sensitivity to actual timestamp spacing, in microseconds.
No interpolation can recover work hidden between distant samples.
"""
from pathlib import Path
import json,sys
from collections import Counter

def report(path,name):
    profile=json.loads(path.read_text())
    nodes={r['id']:r for r in profile['nodes']}
    parent={i:n for n,r in nodes.items() for i in r.get('children',[])}
    def stack(i):
        while i:
            yield nodes[i]['callFrame']['functionName']
            i=parent.get(i)
    tags={}
    for k in nodes:
        s=list(stack(k))
        tags[k]=[label for label,yes in (
            ('checksum',s[0] in ('grouped','prefixSum','nearby','adler')),
            ('inflate','processChunkSync' in s and 'decode' in s),
            ('compare','compare' in s),('index','fastIndex' in s or 'indexBlocks' in s),
            ('idle',s[0]=='(idle)'),('search',s[0] in ('indexOfBuffer','scanView','scanBytes')),
        ) if yes]
    dt=profile['timeDeltas']
    samples=profile['samples']
    span=profile['endTime']-profile['startTime']
    assert len(dt)==len(samples) and min(dt)>=0 and sum(dt)<=span
    groups={}
    for i,(ident,prev) in enumerate(zip(samples,dt)):
        following=dt[i+1] if i+1<len(dt) else span-sum(dt)
        for label in ['all',*tags[ident]]:
            entry=groups.setdefault(label,Counter())
            entry.update(count=1,zero=int(prev==0),short=int(prev<25),long=int(prev>1000),
                         before=prev,after=following,center2=prev+following,
                         capped2=min(1000,prev)+min(1000,following))
    return dict(profile=name,span=span,groups=groups)

if __name__=='__main__':
    data=Path(__file__).resolve().parents[2]/'docs/v8/data'
    for path in sorted(data.rglob('*.cpuprofile')):
        if len(sys.argv)>1 and data/'arm64/checksum' in path.parents:continue
        print(json.dumps(report(path,str(path.relative_to(data))),separators=(',',':')))
    if len(sys.argv)>1:
        root=Path(sys.argv[1])
        for path in sorted(root.glob('prof-*/*.cpuprofile')):
            print(json.dumps(report(path,'arm64/checksum/'+str(path.relative_to(root))),separators=(',',':')))
