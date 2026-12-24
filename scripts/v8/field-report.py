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
for trial in ('kernel','prefix'):
    for v in (24,26):
        folder=root/trial
        files=[folder/f'{mode}{v}.jsonl' for mode in ('base','four','packed')]
        if not all(f.exists() for f in files):continue
        records=list(map(rows,files))
        for width in sorted({r.get('width',0) for r in records[0]}):
            groups=[[r for r in rs if r.get('width',0)==width] for rs in records]
            assert all(len(g)==6 for g in groups)
            assert len({(r.get('counts'),r.get('sink')) for g in groups for r in g})==1
            for label,measure in [('cpu',lambda r:sum(r['cpu'].values())/1000),('wall',lambda r:r['wall'])]:
                a,b,c=([measure(r) for r in g] for g in groups)
                print(trial,v,width,label,round(median(a),2),
                      [(round(median(100*(y/x-1) for x,y in zip(a,g)),1),sum(y<x for x,y in zip(a,g))) for g in (b,c)])
for period in (1,5):
    for v in (24,26):
        folder=root/f'bands{period}'
        paths=[folder/f'{m}{v}.jsonl' for m in ('base','four')]
        if not all(p.exists() for p in paths):continue
        groups=list(map(rows,paths))
        assert all(len(g)==6 and all(r['counts']==240 for r in g) for g in groups)
        for label,measure in [('cpu',lambda r:sum(r['cpu'].values())/1000),('wall',lambda r:r['wall'])]:
            a,b=([measure(r) for r in g] for g in groups)
            print('bands',period,v,label,round(median(a),2),round(median(b),2),
                  round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)))
for folder in sorted((root/'near').glob('*')):
    for v in (24,26):
        groups=[rows(folder/f'{m}{v}.jsonl') for m in ('base','near','eight')]
        assert all(len(g)==6 for g in groups)
        assert len({r['counts'] for g in groups for r in g})==1
        for label,measure in [('cpu',lambda r:sum(r['cpu'].values())/1000),('wall',lambda r:r['wall'])]:
            a,b,c=([measure(r) for r in g] for g in groups)
            print('near',folder.name,v,label,round(median(a),2),
                  [(round(median(100*(y/x-1) for x,y in zip(a,g)),1),sum(y<x for y,x in zip(g,a))) for g in (b,c)])
for folder in sorted((root/'combo').glob('*')):
    for v in (24,26):
        groups=[rows(folder/f'{m}{v}.jsonl') for m in ('base','combo')]
        assert all(len(g)==6 for g in groups)
        assert len({r['counts'] for g in groups for r in g})==1
        for label,measure in [('cpu',lambda r:sum(r['cpu'].values())/1000),('wall',lambda r:r['wall'])]:
            a,b=([measure(r) for r in g] for g in groups)
            print('combo',folder.name,v,label,round(median(a),2),round(median(b),2),
                  round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b)))
if (root/'holdout').exists():
    for v in (24,26):
        groups=[rows(root/'holdout'/f'{m}{v}.jsonl') for m in ('base','unchanged','combo')]
        assert all(len(g)==6 and all(len(r['latencies'])==r['counts'] for r in g) for g in groups)
        assert len({r['counts'] for g in groups for r in g})==1
        for label,measure in [('cpu',lambda r:sum(r['cpu'].values())/1000),('wall',lambda r:r['wall']),
                              ('p95',lambda r:sorted(r['latencies'])[(r['counts']*95-1)//100])]:
            a,b,c=([measure(r) for r in g] for g in groups)
            print('holdout',v,label,[round(median(g),3) for g in (a,b,c)],
                  [(round(median(100*(y/x-1) for x,y in zip(left,right)),1),sum(y<x for x,y in zip(left,right)))
                   for left,right in ((a,b),(a,c),(b,c))])
for folder in sorted((root/'nearest').glob('*')):
    for v in (24,26):
        groups=[rows(folder/f'{m}{v}.jsonl') for m in ('base','combo','nearest')]
        assert all(len(g)==6 for g in groups)
        assert len({r['counts'] for g in groups for r in g})==1
        for label,measure in [('cpu',lambda r:sum(r['cpu'].values())/1000),('wall',lambda r:r['wall'])]:
            a,b,c=([measure(r) for r in g] for g in groups)
            print('nearest',folder.name,v,label,[round(median(g),2) for g in (a,b,c)],
                  [(round(median(100*(y/x-1) for x,y in zip(left,right)),1),sum(y<x for x,y in zip(left,right)))
                   for left,right in ((a,c),(b,c))])
