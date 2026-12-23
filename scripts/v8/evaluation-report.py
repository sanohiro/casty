"""Recompute aggregates without Chrome or kitty. Keep missed replies visible."""
from collections import Counter,defaultdict
import json, math, sys
from pathlib import Path
from statistics import median

def rows(path):
    return [json.loads(s) for s in path.read_text().splitlines()]

def pct(xs):
    return round(sorted(xs)[math.ceil(.95*len(xs))-1],3) if xs else None

def summarize(path):
    variants=defaultdict(list)
    routes=defaultdict(Counter)
    for row in rows(path):
        name=row.pop('variant')
        run=row.pop('run')
        scenes=list(row.values())
        ev=[e for s in scenes for e in s['events']]
        posts=[e for e in ev if 'post' in e]
        replies=[(e['reply']-e['arrival'])/1000 for e in posts if 'reply' in e]
        routes[name].update(e['route'] for e in posts if 'route' in e)
        total=lambda k:sum(s[k] for s in scenes)
        assert all(len(s['ready'])==s['outputs'] and s['outputs'] for s in scenes)
        sender,parser=total('cpuMs'),total('decodeMs')
        variants[name].append(dict(run=run,inputs=len(ev),out=total('outputs'),patch=total('patches'),
            pngWork=total('inflates'),hits=total('hits'),posts=len(posts),lost=len(posts)-len(replies),
            slow=sum(t>1000/24 for t in replies),posted95=pct(replies),
            sender=sender,parser=parser,cpu=sender+parser,KiB=total('bytes')*.75/1024,
            rgb=sum(e.get('rgb',0) for e in ev),p95=sum(pct(s['ready']) for s in scenes)/len(scenes)))
    for name,runs in variants.items():
        ref=variants['base']
        assert [r['run'] for r in runs]==[r['run'] for r in ref]
        mid={k:round(median(r[k] for r in runs),2) for k in runs[0] if k!='run' and all(r[k]!=None for r in runs)}
        print(path.stem,name,mid,'routes',dict(routes[name]),'slow/answered',
            sum(r['slow'] for r in runs),sum(r['posts']-r['lost'] for r in runs),
            'out',[r['out'] for r in runs],'cpu wins',sum(r['cpu']<b['cpu'] for r,b in zip(runs,ref)))

for arg in sys.argv[1:]:
    path=Path(arg)
    if path.name.startswith('oracle'):
        for r in rows(path):
            print(path.stem,r['name'],r['patchCount'],{k:round(median(x[k]['cpu'] for x in r['results']),2)
                for k in r['results'][0]})
    elif path.name.startswith(('compare','single','onset','portable')):
        for r in rows(path):
            for key in ('samples','cpu'):
                ref,*others=r[key]
                print(path.stem,r['scene'],key,[(round(median(100*(a/b-1) for a,b in zip(xs,ref)),1),
                    sum(a<b for a,b in zip(xs,ref))) for xs in others])
    else:
        summarize(path)
