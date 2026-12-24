"""Compare rotations within one machine and one Node/V8 release."""
import json
import sys
from pathlib import Path
from statistics import median

root=Path(sys.argv[1])
env=[json.loads((root/f'build{i}.json').read_text()) for i in range(2)]
assert env[0]['arch']==env[1]['arch']
for key in ('node','v8'):
    assert env[0]['versions'][key]==env[1]['versions'][key]
print([(b['versions']['zlib'],b['shared']) for b in env])
runs=[list(map(json.loads,(root/f'build{i}.jsonl').read_text().splitlines())) for i in range(2)]
for scene in ('allRows','topOnly','after14'):
    for method in ('base','evalDensity','combinedRelease'):
        groups=[[r for r in rows if r['scene']==scene and r['method']==method] for rows in runs]
        for group in groups:
            assert [r['round'] for r in group]==[1,2,3,4,5,6]
            assert all(len(r['times'])==46 for r in group)
        for k in ('cpuMs','elapsed'):
            a,b=([r[k]/46 for r in group] for group in groups)
            print(scene,method,k,round(median(a),3),round(median(b),3),
                  round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)))
if (root/'codec0.jsonl').exists():
    codecs=[list(map(json.loads,(root/f'codec{i}.jsonl').read_text().splitlines())) for i in range(2)]
    for mode in ('decode','encode','copy'):
        groups=[[r for r in rows if r['mode']==mode] for rows in codecs]
        for group in groups:
            assert [r['round'] for r in group]==[1,2,3,4,5,6]
            assert len({r['size'] for r in group})==1
        a,b=([r['cpuMs']/60 for r in group] for group in groups)
        print(mode,round(median(a),4),round(median(b),4),
              round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)))
