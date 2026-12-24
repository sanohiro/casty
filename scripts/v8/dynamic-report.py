"""Compare process-matched DSR, DA1 and CPU. Never pool tail latencies."""
from pathlib import Path
from statistics import median
import json,sys
root=Path(sys.argv[1])
def read(path):return list(map(json.loads,path.read_text().splitlines()))
def stats(groups,f):
    a,b=([f(r) for r in g] for g in groups)
    return [round(median(g),3) for g in (a,b)]+[round(median(100*(y/x-1) for x,y in zip(a,b)),1),sum(y<x for x,y in zip(a,b))]
def p95(a):return sorted(a)[(len(a)*95-1)//100]
cpu=lambda r:sum(r['cpu'].values())/1000
if (root/'terminal.jsonl').exists():
    rs=read(root/'terminal.jsonl')
    assert len(rs)==72
    for version,scene in sorted({(r['node'],r['scene']) for r in rs}):
        groups=[[r for r in rs if (r['node'],r['scene'],r['job'])==(version,scene,m)] for m in ('base','trial')]
        for g in groups:
            assert [r['round'] for r in g]==[1,2,3,4]
            assert all(len(r['times'])==len(r['input'])==len(r['gaps'])==72 and r['cols']>=160 and r['rows']>=41 for r in g)
        print(version,scene,'cpu',stats(groups,cpu),'DA1',stats(groups,lambda r:median(r['times'])),
              'tail',stats(groups,lambda r:p95(r['times'])),'DSR',stats(groups,lambda r:p95(r['input'])))
if (root/'audit.jsonl').exists():
    audit=read(root/'audit.jsonl')
    assert len(audit)==18
    for r in audit:
        assert r['patches']=='0'+'1'*80 and not r['backoff']
        assert len({t['bytes'] for t in audit if t['node']==r['node'] and t['scene']==r['scene']})==1
for f in sorted((root/'perf').glob('base*.jsonl')):
    groups=[read(f),read(f.with_name(f.name.replace('base','trial')))]
    assert all(len(g)==6 for g in groups)
    assert len({r['counts'] for g in groups for r in g})==1
    print(f.stem,'CPU',stats(groups,cpu),'wall',stats(groups,lambda r:r['wall']),'p95',stats(groups,lambda r:p95(r['latencies'])))
for f in sorted((root/'history').glob('check*.jsonl')):
    rs=read(f)
    for hz in (24,60):
        for scene in sorted({r['scene'] for r in rs}):
            base,*vs=[r for r in rs if r['scene']==scene and r['hz']==hz]
            assert [r['mode'] for r in (base,*vs)]==['base','once','twice','short']
            if not any(r['early'] for r in vs):continue
            print(f.stem,hz,scene,base['patches'],[(r['early'],r['wins'],r['patches']-base['patches'],
                  r['comparisons']+r['seeds']-base['comparisons']-base['seeds'],round(100*(r['bytes']/base['bytes']-1),1)) for r in vs])
for path in sorted(root.glob('codec*.jsonl')):
    records=read(path)
    for name in sorted({r['name'] for r in records}):
        rows=[r for r in records if r['name']==name]
        base=[r for r in rows if r['label']=='base']
        assert len(rows)==36
        for label in sorted({r['label'] for r in rows}-{'base'}):
            trial=[r for r in rows if r['label']==label]
            assert [r['r'] for r in trial]==list(range(6))
            assert len({r['sent'] for r in trial})==1
            t=trial[0]
            if t['changed'] or label=='probe':
                print(path.stem,name,label,t['n'],t['changed'],t['rejected'],round(100*(t['sent']/base[0]['sent']-1),2),stats([base,trial],cpu))
for f in sorted((root/'overlap').glob('trial*.jsonl')):
    checks=read(f.with_name(f.name.replace('trial','verify')))
    assert len(checks)==3 and len({r['digest'] for r in checks})==1
    rows=read(f)
    assert len({r['patches'] for r in rows})==1
    groups=[[r for r in rows if r['mode']==m] for m in ('current','ahead','plain')]
    assert all([int(r['round']) for r in g]==list(range(1,7)) for g in groups)
    for trial in groups[1:]:
        print(f.stem,trial[0]['mode'],*[stats([groups[0],trial],fn) for fn in (cpu,lambda r:r['wall'],lambda r:p95(r['latencies']),lambda r:r['peak'])])
for f in sorted((root/'rle').glob('trial*.jsonl')):
    rs=read(f)
    checks=read(f.with_name(f.name.replace('trial','verify')))
    groups=[[r for r in rs if r['mode']==m] for m in ('trial','runs','guard')]
    for g in groups:
        assert [int(r['round']) for r in g]==list(range(1,7))
        assert len({(r['comparisons'],r['sent'],r['patches']) for r in g+checks if r['mode']==g[0]['mode']})==1
    for g in groups[1:]:
        print('rle',f.stem,g[0]['mode'],[row[0]['patches'] for row in (groups[0],g)],
              *[stats([groups[0],g],fn) for fn in (cpu,lambda r:r['wall'],lambda r:p95(r['times']),lambda r:r['sent'])])
for folder in sorted((root/'fallback').glob('bands*')):
    for path in sorted(folder.glob('combo*.jsonl')):
        groups=[read(path),read(path.with_name(path.name.replace('combo','fallback')))]
        assert all(len(g)==6 and all(r['counts']==240 for r in g) for g in groups)
        print('fallback',folder.name,path.stem,stats(groups,cpu),stats(groups,lambda r:r['wall']))
for schedule in ('play','short'):
    if not (root/schedule).exists():continue
    rs=read(root/schedule/'terminal.jsonl')
    assert len(rs)==16
    for node in sorted({r['node'] for r in rs}):
        a,b=([r for r in rs if r['job']==m and r['node']==node] for m in ('trial','runs'))
        assert all([r['round'] for r in g]==[1,2,3,4] for g in [a,b])
        print(schedule,node,*[stats([a,b],fn) for fn in (cpu,lambda r:median(r['times']),lambda r:p95(r['times']),lambda r:p95(r['input']))])
    for r in read(root/schedule/'audit.jsonl'):
        print(r['node'],r['job'],r['patches'].count('1'),r['bytes'],r['backoff'])
for path in sorted(root.glob('board*/loop*.jsonl')):
    rows=read(path)
    labels=('base','streak','low') if path.parent.name=='board' else ('base','copyData','onRepeat')
    checks=read(path.with_name(path.name.replace('loop','check')))
    assert len(checks)==2 and all(r['verified']==rows[0]['n']+read(root/'board/frequency.jsonl')[0]['phases']['game']['events'] for r in checks)
    groups=[[r for r in rows if r['mode']==m] for m in labels]
    assert all([r['round'] for r in g]==list(range(1,7)) for g in groups)
    assert len({(r['n'],r['duplicates']) for r in rows})==1
    for g in groups[1:]:
        print(path.stem,g[0]['mode'],*[stats([groups[0],g],fn) for fn in (cpu,lambda r:r['wall'],lambda r:p95(r['latency']),lambda r:r['peak'])])
if (root/'clicks.jsonl').exists():
    rs=read(root/'clicks.jsonl')
    assert len(rs)==16
    assert len({r.get('jitter',False) for r in rs})==1
    expected=48 if rs[0].get('jitter') else 24
    for version in sorted({r['node'] for r in rs}):
        groups=[[r for r in rs if r['node']==version and r['mode']==m] for m in ('base','trial')]
        for g in groups:
            assert [r['round'] for r in g]==[1,2,3,4]
            for k in ('dispatch','page'):
                assert all(len(r[k])==expected and None not in r[k] for r in g)
                tails=[p95(r[k]) for r in g]
                print(version,g[0]['mode'],k,'p95 ms',tails,'median',median(tails),
                      'median of medians',median(median(r[k]) for r in g))
            print('patches/frames',sum(r['patches'] for r in g),sum(r['frames'] for r in g),'backoffs',sum(r['backoffs'] for r in g))
        print('sent/s',stats(groups,lambda r:1000*r['frames']/r['wall']))
