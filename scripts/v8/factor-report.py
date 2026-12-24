"""Compare both factors within each seed schedule and process rotation."""
import json,sys
from pathlib import Path
from statistics import median

methods=('evalDensity','release','poolSeed','combinedRelease')
for root in map(Path,sys.argv[1:]):
    for v in (24,26):
        path=root/f'factor{v}.jsonl'
        if not path.exists(): continue
        records=list(map(json.loads,path.read_text().splitlines()))
        assert len(records)==96
        for scene in ('allRows','after14','topOnly'):
            for load in ('idle','rare'):
                rows=[r for r in records if r['scene']==scene and r['load']==load]
                groups=[[r for r in rows if r['method']==name] for name in methods]
                for group in groups:
                    assert [r['round'] for r in group]==[1,2,3,4]
                    assert all(len(r['times'])==46 for r in group)
                print(root.name,v,scene,load)
                for field,scale in [('cpuMs',46),('elapsed',46),('peakKiB',1024)]:
                    vals=[[r[field]/scale for r in group] for group in groups]
                    print('peakMiB' if field=='peakKiB' else field,[round(median(xs),2) for xs in vals],
                          'wins vs density',[sum(x<b for x,b in zip(xs,vals[0])) for xs in vals[1:]])
