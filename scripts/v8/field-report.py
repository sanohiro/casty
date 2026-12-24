"""Aggregate only complete visits and compare paired process runs."""
import json,sys
from pathlib import Path
from collections import Counter
from statistics import median
root=Path(sys.argv[1])
def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()]
for path in sorted(root.glob('stat*.jsonl')):
    print(path.name,'events same hits copies pairs patch right base% prev% sent% gaps')
    stats={r['file']:sum(map(Counter,r['phases'].values()),Counter()) for r in rows(path)}
    for r in rows(root/path.name.replace('stat','bound')):
        a=stats[r['file']]
        b=sum(map(Counter,r['phases'].values()),Counter())
        print(r['file'],a['events'],a['same'],a['hit'],a['copy'],b['n'],b['patch'],b['right'],
              *(round(100*b[k]/max(b['total'],1),1) for k in ('base','prev')),
              round(100*b['sent']/max(b['bytes'],1),2),r['gaps'])
for path in sorted(root.glob('report*/replay*.jsonl')):
    rs=rows(path)
    for site in sorted({r['scenario'] for r in rs}):
        groups=[[r for r in rs if r['scenario']==site and r['mode']==mode] for mode in ('base','streak')]
        assert all([r['round'] for r in g]==list(range(1,7)) for g in groups)
        assert len({(r['n'],r['duplicates']) for g in groups for r in g})==1
        print(path.parent.name,path.stem,site,end=' ')
        for metric in (lambda r:sum(r['cpu'].values()),lambda r:r['wall'],
                       lambda r:sorted(r['latency'])[(95*r['n']-1)//100]):
            delta=[100*(metric(y)/metric(x)-1) for x,y in zip(*groups)]
            print(round(median(delta),1),sum(v<0 for v in delta),end=' ')
        print()
