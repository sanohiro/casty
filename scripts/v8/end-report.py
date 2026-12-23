"""Compare fallback probes separately on each cohort."""
import json
from pathlib import Path
import sys

root=Path(sys.argv[1])
for tag in ('align','wide','harbor','wide-harbor'):
    rows=list(map(json.loads,(root/f'end-{tag}.jsonl').read_text().splitlines()))
    for cohort in ('initial','fresh','harbor'):
        pairs=[x for r in rows if (r['group'] if r['group'] in ('fresh','harbor') else 'initial')==cohort
               for x in r['result']]
        if not pairs:continue
        for n in (0,4,5,6):
            matches=[x[1] for x in pairs if x[2] or n and x[3]<=2000 and x[4][3]>=n]
            print(json.dumps(dict(tag=tag,group=cohort,n=n,possible=sum(x[1] for x in pairs),
                total=len(pairs),found=sum(matches),wasted=len(matches)-sum(matches))))
