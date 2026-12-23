"""Compare parser CPU totals and paired Worker rotations, never pool Node builds."""
import json
from pathlib import Path
from statistics import median
import sys

root = Path(sys.argv[1])
scenes = ['cadenceStill','cycleTwo','cycleThree','cycleFour','switch','cadenceFull']


def rows(file):
    return list(map(json.loads, file.read_text().splitlines()))


for name in ('parser','load'):
    path = root/(name+'.jsonl')
    if not path.exists():
        continue
    data = rows(path)
    assert len(data) == 96
    for mode in sorted({r['mode'] for r in data}):
        totals, cycle, delta = [], [], []
        for run in range(1,5):
            samples = {r['scene']:r['samples'] for r in data if r['mode']==mode and r['run']==run}
            assert sorted(samples) == sorted(scenes) and all(len(s)==24 for s in samples.values())
            totals.append(sum(e[2] for group in samples.values() for e in group)/1000)
            cycle.append(sum(e[2] for e in samples['cycleTwo'][1:])/1000)
            delta.extend(abs(e[1]-e[0]) for group in samples.values() for e in group)
        print(name, mode, 'total ms', round(median(totals),1), 'cycleTwo after seed ms',
              round(median(cycle),1), 'median schedule error us', median(delta))

for v in (24,26):
    for name, variants in [('ret','view four memo'), ('keys','short keyed combined')]:
        path = root/f'{name}{v}.jsonl'
        if not path.exists():
            continue
        records = rows(path)
        assert [r['scene'] for r in records] == scenes
        print(v, variants)
        for r in records:
            base,*others = r['samples']
            assert len(others)==3 and all(len(a)==8 and min(a)>0 for a in r['samples'])
            changes = [[100*(y/x-1) for x,y in zip(base,trial)] for trial in others]
            print(r['scene'], *(f'{median(c):+.1f}% ({sum(x<0 for x in c)}/8)' for c in changes))

for v in (24,26):
    control = root/f'control{v}.jsonl'
    if control.exists():
        records = rows(control)
        assert [r['scene'] for r in records] == ['repeat','collision','different','steady']
        for r in records:
            base,combined,gated = r['samples']
            assert len(base)==len(combined)==len(gated)==8
            print(v, r['scene'], 'combined, gated vs four',
                  *(round(median(100*(y/x-1) for x,y in zip(base,a)),1) for a in [combined,gated]))
    live = root/f'live{v}.jsonl'
    if live.exists():
        from suite import compare
        checks = rows(root/f'pixels{v}.jsonl')
        assert [r['variant'] for r in checks] == ['base','fourCrops','combinedCrops']
        for scene in scenes:
            assert all(r[scene]['outputs']==24 and r[scene]['bytes']==checks[0][scene]['bytes'] for r in checks)
        assert checks[2]['cycleTwo']['inflates']==13
        report = compare([live])
        assert report['rotations']==3
        for name,result in report['methods'].items():
            print(v,name,result['totals'],[a['outputs'] for a in result['runs'].values()])
    shape = root/f'shape{v}.jsonl'
    if shape.exists():
        for r in rows(shape):
            a,b = r['samples']
            assert len(a)==len(b)==8
            print(v,'shape',r['scene'],round(median(100*(y/x-1) for x,y in zip(a,b)),1))
    audit = root/f'full{v}.jsonl'
    if audit.exists():
        extra = [r for r in rows(audit) if r['scene'] not in scenes]
        assert len(extra)==21
        for i in range(4):
            print(v,i,'crops/frames/bytes',*[sum(r['counts'][i][k] for r in extra)
                  for k in ('crops','frames','bytes')])
