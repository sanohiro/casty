"""Balance Worker order and keep a second unmodified Worker as a control."""
import itertools
import json
import os
from pathlib import Path
import subprocess
import sys
from statistics import median

here=Path(__file__).resolve().parent
if len(sys.argv)==3:
    frames,build=map(Path,sys.argv[1:])
    for order in itertools.permutations(['stable','objects','control']):
        roots=[build/('stable' if item=='control' else item) for item in order]
        result=subprocess.check_output(['node',here/'roundtrip.mjs',frames,*roots],
              env=dict(os.environ,BATCH_FRAMES='24',SCENES='ad,ads'))
        for line in result.splitlines():
            row=json.loads(line)
            print(json.dumps(dict(scene=row['scene'],order=order,
                                  samples=dict(zip(order,row['samples'])))),flush=True)
else:
    rows=list(map(json.loads,Path(sys.argv[1]).read_text().splitlines()))
    for scene in ['ad','ads']:
        runs=[r for r in rows if r['scene']==scene]
        assert len({tuple(r['order']) for r in runs})==len(runs)==6
        for variant in ['objects','control']:
            pairs=[[round(100*(1-b/a),4) for a,b in zip(r['samples']['stable'],r['samples'][variant])]
                   for r in runs]
            values=sum(pairs,[])
            print(scene,variant,len(values),'paired median saving',round(median(values),2),
                  'wins',sum(v>0 for v in values),'run medians',[round(median(p),2) for p in pairs])
