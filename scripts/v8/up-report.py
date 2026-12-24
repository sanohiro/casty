"""Separate useful early exits from existing ones and compare like rotations."""
import json,sys
from collections import Counter
from pathlib import Path
from statistics import median
root=Path(sys.argv[1])
def read(name):
    return list(map(json.loads,(root/(name+'.jsonl')).read_text().splitlines()))
for v in ('24','26'):
    checks=read('check'+v)
    assert len(checks)==14 and sum(r['patches'] for r in checks)==230
    assert [sum(r['stops'][j] for r in checks) for j in range(4)]==[46,92,92,92]
    for name in ('compare-up','compare-hint'):
        rows=read(name+v)
        assert len(rows)==11
        for r in rows:
            def paired(key):
                a,b,c,d=r[key]
                assert len(a)==len(b)==len(c)==len(d)==8
                return [(round(median(100*(y/x-1) for x,y in zip(b,trial)),1),
                         sum(y<x for x,y in zip(b,trial))) for trial in [c,d]]
            print(v,name,r['scene'],paired('cpu'),paired('samples'))
    scenes=read('chrome'+v)
    assert len(scenes)==49
    events=[p for r in scenes for p in r['results']]
    print(v,len(events),Counter(tuple(p['stops']) for p in events))
    for r in scenes:
        changed=[p for p in r['results'] if p['sizes'][0]!=p['sizes'][1]]
        if changed: print(v,r['scene'],len(changed),sum(p['sizes'][0]-p['sizes'][1] for p in changed))
    for r in read('compare-next'+v):
        for key in ('cpu','samples'):
            _,old,new,rows=r[key]
            assert len(old)==len(new)==len(rows)==8
            print(v,'next',r['scene'],key,
                  round(median(100*(b/a-1) for a,b in zip(old,new)),1),sum(b<a for a,b in zip(old,new)))
    for variant in ('columns','rows','nextColumn'):
        prefix='next'+v if variant=='nextColumn' else 'code'+v+'-upBound'
        path=root/prefix/(variant+'-normal')
        code=json.loads(path.with_suffix('.json').read_text())
        instructions=Counter(line.split()[1] for line in path.with_suffix('.txt').read_text().splitlines())
        print(v,variant,code['blocks'][-1],instructions['udiv'],instructions['msub'],
              sum(e.startswith('[bailout') for e in code['events']))
    for name in ('check-fade','fade'):
        runs=read(name+v)
        assert len(runs)==(4 if name=='check-fade' else 16)
        for r in runs:
            assert len(r)==6
            assert all(len(s['ready'])==s['outputs'] and 0<s['outputs']<=24 for s in list(r.values())[2:])
            total=sum(s['outputs'] for s in list(r.values())[2:])
            if name=='check-fade': assert total==96
            if total!=96: print('displaced',v,r['run'],r['variant'],96-total)
            assert r['fadeLimit']['patches']==23
    for mode in ('base','evalDensity','upHint','upBand'):
        group=[r for r in runs if r['variant']==mode]
        assert len(group)==4
        print(v,mode,'stops by scene',
              {s:sum(e.get('route')==2 for r in group for e in r[s]['events']) for s in list(group[0])[2:]})
    band=read('band'+v)
    assert len(band)==53
    for group in [band[:49],band[49:]]:
        entries=[e for s in group for e in s['results']]
        print(v,'band',len(entries),Counter(tuple(e['stops']) for e in entries),
              sum(e['sizes'][0]!=e['sizes'][1] for e in entries))
    paired=read('paired'+v)
    assert len(paired)==8
    for scope in ('fade','control','all'):
        groups=[]
        for method in ('evalDensity','upBand'):
            runs=[]
            for r in paired:
                if r['variant']!=method: continue
                scenes=[s for k,s in list(r.items())[2:] if scope=='all' or k.startswith('fade')==(scope=='fade')]
                assert len(scenes)==dict(fade=4,control=2,all=6)[scope]
                total=lambda key:sum(s[key] for s in scenes)
                runs.append((total('outputs'),total('inflates'),total('cpuMs'),total('cpuMs')+total('decodeMs')))
            assert len(runs)==4
            groups.append(runs)
            print(v,scope,method,[r[0] for r in runs],[round(median(col),2) for col in zip(*runs)])
        print(v,scope,'wins',[sum(y[i]<x[i] for x,y in zip(*groups)) for i in (2,3)])
    review=read('review'+v)
    assert len(review)==27
    cases={r['name']:r for r in review if 'name' in r}
    assert cases['limit']['patch'] and not any(cases['limit']['stops'])
    assert cases['schedule']['stops']==[True,True,True,False,True]
    assert not any(cases['different']['stops'])
    assert all(cases[k]['stops'][-1] for k in ('green','blue','mixed','plusOne'))
    channels=read('compare-channel'+v)
    assert len(channels)==9
    for r in channels:
        base,density,hint,channel=r['cpu']
        assert len(base)==len(density)==len(hint)==len(channel)==8
        print(v,'channel',r['scene'],[round(median(100*(b/a-1) for a,b in zip(group,channel)),1)
                                      for group in (base,density,hint)])
    colors=read('colors'+v)
    lockstep=read('check-colors'+v)
    assert len(lockstep)==2 and len(colors)==8
    for run in lockstep:
        assert all(s['outputs']==len(s['ready'])==24 for s in list(run.values())[2:])
    for label,names in [('color',['fadeBlue','fadeGreen']),('others',['fadeLimit','hud']),
                        ('overall',['fadeBlue','fadeGreen','fadeLimit','hud'])]:
        results=[]
        for method in ('evalDensity','upChannel'):
            samples=[]
            for r in colors:
                if r['variant']!=method: continue
                scenes=[r[name] for name in names]
                total=lambda key:sum(s[key] for s in scenes)
                assert all(len(s['ready'])==s['outputs'] for s in scenes)
                p95=sum(sorted(s['ready'])[(95*len(s['ready'])-1)//100] for s in scenes)/len(names)
                stops=sum(e.get('route')==2 for s in scenes for e in s['events'])
                samples.append([total('outputs'),total('inflates'),stops,total('cpuMs'),
                                total('cpuMs')+total('decodeMs'),p95])
            assert len(samples)==4
            print(v,label,method,[r[0] for r in samples],[round(median(c),2) for c in zip(*samples)])
            results.append(samples)
        print(v,label,'wins',[sum(b[i]<a[i] for a,b in zip(*results)) for i in [3,4,5]])
    choices=read('choice'+v)
    assert len(choices)==8
    assert [r['stops'][-3:] for r in choices[-3:]]==[[True]*3,[False,True,True],[False,False,True]]
    trial=read('compare-choice'+v)
    assert len(trial)==6
    for r in trial:
        _,control,vote,retry=r['cpu']
        assert len(control)==len(vote)==len(retry)==8
        print(v,'choice',r['scene'],[(round(median(100*(b/a-1) for a,b in zip(control,group)),1),
              sum(b<a for a,b in zip(control,group))) for group in (vote,retry)])
