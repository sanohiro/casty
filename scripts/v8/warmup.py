"""Summarize the three consecutive 24-input passes for each method."""
import json
import sys
from pathlib import Path
from statistics import median

sys.dont_write_bytecode=True
from stages import breakdown

def trial(events):
    completed=[breakdown(e) for e in events]
    sent=[e for e in completed if e]
    active=[e for e in sent if 'compare' in e]
    assert active
    return dict(sent=len(sent),compared=len(active),
                reply=median(sum(e.values()) for e in sent)/1000,
                **{field:median(e[field] for e in active)/1000
                   for field in ['handoff','decode','compare','back','output','receiver']})

for path in sys.argv[1:]:
    groups={}
    for line in Path(path).read_text().splitlines():
        data=json.loads(line)
        events=data['film']['events']
        assert len(events)==72
        groups.setdefault(data['variant'],[]).append([trial(events[j:j+24]) for j in range(0,72,24)])
    for name,runs in groups.items():
        assert len(runs)==3
        for i,rows in enumerate(zip(*runs)):
            summary={k:round(median(r[k] for r in rows),3) for k in rows[0]}
            print(json.dumps(dict(source=Path(path).stem,variant=name,cycle=i+1,**summary)))
