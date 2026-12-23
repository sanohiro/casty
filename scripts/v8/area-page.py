"""Bundle only the measurements displayed by the offline area study."""
from pathlib import Path
from statistics import median
import json

here=Path(__file__).resolve().parent
notes=here.parents[1]/'docs/v8'
root=notes/'data/arm64/cells'
def rows(name):
    return list(map(json.loads,(root/f'{name}.jsonl').read_text().splitlines()))
data={}
for v in (24,26):
    worker={r['scene']:[round(median(x),4) for x in r['samples']] for r in rows(f'actual{v}')}
    for label in ('area','carry'):
        runs={}
        for row in rows(f'{label}-paced{v}'):
            name=row.pop('variant')
            run=row.pop('run')
            for scene,r in row.items():
                entry=runs.setdefault(scene,dict(worker=worker[scene],methods={}))
                rec=entry['methods'].setdefault(name,{})
                rec[run]=[r['inflates'],r['partialCalls'],r['workerBytes'],r['outputs'],
                          r['patches'],r['cpuMs'],r['decodeMs']]
        assert len(runs)==8 and all(len(x['methods'])==4 and all(len(q)==4 for q in x['methods'].values()) for x in runs.values())
        data[f'{label}{v}']=runs
page=(here/'area-page.html').read_text()
assert page.count('__DATA__')==1
(notes/'area.html').write_text(page.replace('__DATA__',json.dumps(data,separators=(',',':'))))
