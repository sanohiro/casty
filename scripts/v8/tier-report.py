"""Per-process medians of the first six and late six calls."""
import json,sys
from pathlib import Path
from statistics import mean,median
source=sys.argv[2] if len(sys.argv)>2 else 'tiers'
for v in (24,26):
    rows=list(map(json.loads,(Path(sys.argv[1])/f'{source}{v}.jsonl').read_text().splitlines()))
    for cap in range(4):
        for method in ('bytes' if source=='bytecaps' else 'native','view'):
            runs=[r['samples'] for r in rows if r['cap']==cap and r['variant']==method]
            assert len(runs)==8
            first=[sum(r[0]['times']) for r in runs]
            late=[mean(sum(s['times']) for s in r[-4:]) for r in runs]
            print(v,cap,method,round(median(first)),round(median(late)),round(min(late)),round(max(late)))
