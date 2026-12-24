"""Check archived measurements without Chrome, kitty or access to private PNGs."""
import json
from pathlib import Path

root=Path('docs/v8/data/allocation/m1')
fixed=root.parents[1]/'evaluation/m1'
assert (root/'scenes.sha256').read_bytes()==(fixed/'inputs.sha256').read_bytes()
assert set((fixed/'pair/inputs.sha256').read_text().splitlines()) <= set((root/'inputs.sha256').read_text().splitlines())

def read(name):
    return [json.loads(s) for s in (root/(name+'.jsonl')).read_text().splitlines()]

for v in ('24','26'):
    for name,methods,n in [('check-replay',3,4),('check-mix',4,3)]:
        rows=read(name+v)
        assert len(rows)==len({r['variant'] for r in rows})==methods
        for r in rows:
            scenes=[s for s in r.values() if isinstance(s,dict)]
            assert len(scenes)==n and all(len(s['ready'])==s['outputs']==24 for s in scenes)
    for name,m in [('compare',6),('compare-phase',5),('compare-edge',5)]:
        records=read(name+v)
        assert len(records)==(5 if name=='compare' else 10)
        for row in records:
            for key in ('samples','cpu'):
                assert len(row[key])==m and all(len(values)==8 for values in row[key])
    ledger=read('count'+v)
    assert len(ledger)==25
    for r in ledger:
        assert r['stops']==(23 if r['scene'] in ('allRows','after9') else 0)
        assert r['output'] and r['input'] and r['idatCopy']
        if not r['mode'].startswith('half'):
            assert r['join']==0
    for name,methods in [('broad',3),('mix',4)]:
        rows=read(name+v)
        assert len(rows)==methods*3
        for run in (1,2,3):
            variants=[r for r in rows if r['run']==run]
            assert len({r['variant'] for r in variants})==methods
            assert all(len(r)==(16 if name=='broad' else 10) for r in variants)
    for name in ('check','check-phase','check-edge','factor-queue'):
        checks=read(name+v)
        assert checks and all(r['queued']==9 for r in checks)
    full=read('factor-check'+v)
    assert sum(r['pairs'] for r in full[:-1])==276
    assert full[-1]==dict(rejected=4,detached=2,retained=True,blocked=True)
    assert len(read('factor'+v))==96
    print('Node',v,'verified comparison matrices, 576 lockstep outputs and 276 ownership checks')
assert len(read('audit'))==55
from statistics import median
pairs={(s['group'],s['scene'],p['i']):p for s in read('audit') for p in s['pairs'] if s['group']!='test'}
assert len(pairs)==902
for limit in (0,8192,16384,32768,65536):
    candidates=[p for p in pairs.values() if p['broad'] and (not limit or p['delta']>limit)]
    print('delta',limit,len(candidates),sum(p['patch'] for p in candidates),sum(p['saved'] for p in candidates))
tail=[p for s in read('tail') if s['group']!='test' for p in s['trials'] if p['broad']]
assert len(tail)==142 and sum(p['saved'] for p in tail)==366162
for v in ('24','26'):
    for name,group in [('broad','normal'),('mix','MIX_SCENES')]:
        hits=[]
        posts=0
        for r in read(name+v):
            if r['variant']!='evalDensity': continue
            for scene,b in list(r.items())[2:]:
                for i,e in enumerate(b['events']):
                    posts+=int('post' in e)
                    p=pairs.get((group,scene,i))
                    if p and p['delta']>8192 and p['broad'] and e.get('route') in (1,2):
                        hits.append((scene,i,e['route'],p['delta']))
        print(v,name,len(hits),posts,sorted(set(hits)))
    for name,m,n in [('factor-live',5,5),('reseed',3,3),('predict',3,3)]:
        check=read('check-'+name+v)
        assert len(check)==len({r['variant'] for r in check})==m
        assert all(len(r)==6 and all(len(b['ready'])==b['outputs']==24 for b in list(r.values())[2:]) for r in check)
        rows=read(('combined' if m==5 else name)+v)
        assert len(rows)==m*n
        for method in sorted({r['variant'] for r in check}):
            runs=[r for r in rows if r['variant']==method]
            assert [r['run'] for r in runs]==list(range(1,n+1))
            peaks=[max(b['peakKiB'] for b in list(r.values())[2:])/1024 for r in runs]
            print(v,name,method,'peak MiB',round(median(peaks),1))
        # Pair only the same scene and input index, including detection
        # cost and the returned buffer. Report unpaired events separately.
        control,trial=('release','reseed') if name=='reseed' else ('reseed','predictFull')
        def posted(method,route):
            return {(r['run'],scene,i):e for r in rows if r['variant']==method
                    for scene,b in list(r.items())[2:] for i,e in enumerate(b['events'])
                    if e.get('route')==route}
        a=posted(control,2)
        b=posted(trial,2 if name=='reseed' else 7)
        common=sorted(a.keys() & b.keys())
        if name!='factor-live':
            assert common and len(common)==len(b)
            for end in ('return','reply'):
                print(v,trial,end,len(common),len(a),[round(median(t[k][end]-t[k]['post'] for k in common)/1000,3) for t in (a,b)])
gaps=[p for r in read('gaps') for p in r['pairs']]
assert len(read('gaps'))==43
for limit in (8192,16384,32768,65536):
    selected=[p for p in gaps if p['broad'] and p['delta']>limit]
    print('gaps',len(gaps),limit,len(selected),sum(p['patch'] for p in selected),sum(p['saved'] for p in selected))
distances=read('distance')
assert len(distances)==143+565
for length in (16,12,8,6,4):
    for limit in (8192,16384):
        selected=[p for p in distances if p['delta']>limit and max(p['lengths'])<length]
        print('short samples',length,limit,len(selected),sum(p['saved']>0 for p in selected))
panels=read('panel-distance')
raw=[p for name in ('panels','panel-gaps') for s in read(name) for p in s['pairs']]
assert len(panels)==sum(p['broad'] and p['delta']>8192 for p in raw)
for limit in (16384,32768,65536,131072):
    for length in (17,12):
        selected=[p for p in panels if p['delta']>limit and max(p['lengths'])<length]
        print('new panels',len(raw),limit,length,len(selected),sum(p['saved']>0 for p in selected),
              sum(p['saved'] for p in selected),sorted({p['scene'] for p in selected if p['saved']}))
# Compare decoded geometry separately from the size chosen by deflate.
standard=read('counter/pairs24')
system=read('counter/pairs26')
bundled=read('counter/bundled-pairs26')
assert len(standard)==len(system)==322 and standard==bundled
def geometry(p):
    return {**p,'rects':[{k:v for k,v in rect.items() if k!='bytes'} for rect in p['rects']],
            'saved':None,'extra':None}
assert list(map(geometry,standard))==list(map(geometry,system))
assert sum(p!=q for p,q in zip(standard,system))==59
assert read('counter/sequences24')==read('counter/bundled-sequences26')
for rows in (standard,system):
    print('predictions, losses, bytes',sum(p['route']==7 for p in rows),
          sum(p['extra']>0 for p in rows),sum(p['extra'] for p in rows))
