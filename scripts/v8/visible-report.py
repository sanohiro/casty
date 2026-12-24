"""Use the nearest rank p95 per process before comparing matched rounds."""
import json,sys
from statistics import median
from itertools import permutations
rows=[json.loads(s) for s in sys.stdin]
assert len(rows)==18
modes=('base','control','trial')
assert {tuple(r['mode'] for r in rows if r['round']==i) for i in range(1,7)}==set(permutations(modes))
for mode in modes:
    group=[r for r in rows if r['mode']==mode]
    assert [r['round'] for r in group]==list(range(1,7))
    print(mode,sum(r['patches'] for r in group),sum(r['frames'] for r in group))
    for key in ('dispatch','page'):
        assert all(len(r[key])==48 and None not in r[key] for r in group)
        tails=[sorted(r[key])[45] for r in group]
        print(key,'p95',tails,median(tails),'p50',median(median(r[key]) for r in group))
