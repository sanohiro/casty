"""Keep cold-pair elapsed time, process CPU, and headless parser replies distinct."""
from collections import Counter
import json
from pathlib import Path
from statistics import median
import sys
from suite import compare

lab=Path(sys.argv[1])


def read(file):
    return list(map(json.loads,file.read_text().splitlines()))


def relative(ref,values):
    assert len(ref)==len(values)==8 and min(ref)>0
    changes=[100*(y/x-1) for x,y in zip(ref,values)]
    return f'{median(changes):+.1f}% ({sum(x<0 for x in changes)}/8)'


for v in [24,26]:
    for label,modes in [('worker','base tight serial gated stream bulk'),
                        ('pool{}-1','base stream bulk'),('pool{}-4','base stream bulk'),
                        ('step','stream word step wide'),('refine','stream step refine'),
                        ('cuts','refine density'),('late','base refine density'),
                        ('onset','base refine density'),('portable','base tight stream step bulk')]:
        file=lab/((label if '{}' in label else label+'{}').format(v)+'.jsonl')
        if not file.exists():
            continue
        print(file.name,modes)
        for r in read(file):
            for metric in ['samples','cpu']:
                if metric not in r:
                    continue
                arrays=r[metric]
                assert len(arrays)==len(modes.split())
                print(r['scene'],metric,*[round(median(a),3) for a in arrays],
                      *[relative(arrays[0],a) for a in arrays[1:]])
    file=lab/f'live{v}.jsonl'
    if file.exists() and len(read(file))==9:
        report=compare([file])
        assert report['rotations']==3
        for name,entry in report['methods'].items():
            assert len(entry['scenes'])==8
            print(v,name,entry['totals'])
            equivalents=[]
            first=[]
            for row in read(file):
                if row['variant']!=name:
                    continue
                scenes=[s for k,s in row.items() if k not in ('run','variant')]
                equivalents.append(sum(s['inflates']+s['hits']/2765520 for s in scenes))
                first.append(median(s['ready'][1] for s in scenes))
            print('outputs',[s['outputs'] for s in entry['runs'].values()],
                  'frame equivalents',round(median(equivalents),2),'second reply',round(median(first),2))
    file=lab/f'pixels{v}.jsonl'
    if file.exists() and len(read(file))==3:
        for row in read(file):
            assert all(s['outputs']==24 for k,s in row.items() if k not in ('run','variant'))
            assert row['topOnly']['patches']==23
    file=lab/f'audit{v}.jsonl'
    if file.exists():
        groups=read(file)
        trials=[t for g in groups for t in g['trials']]
        print(v,len(groups),Counter(t[1] for t in trials),'skipped prefix equivalents',
              round(sum(sum(t[2:]) for t in trials)/2765520,2))
    stages=lab/f'stages{v}.jsonl'
    if stages.exists():
        reference=read(lab/f'audit{v}.jsonl')
        groups=read(stages)
        assert len(groups)==len(reference)==69
        assert sum(len(g['trials']) for g in groups)==1557
        runs=[('stream',reference),('step',groups)]
        if (lab/f'verify{v}.jsonl').exists():
            runs.append(('refine',read(lab/f'verify{v}.jsonl')))
        if (lab/f'density{v}.jsonl').exists():
            runs.append(('density',read(lab/f'density{v}.jsonl')))
        for label,records in runs:
            assert [(g['group'],g['scene'],[t[0] for t in g['trials']]) for g in records]==[
                (g['group'],g['scene'],[t[0] for t in g['trials']]) for g in reference]
            trials=[t for g in records for t in g['trials']]
            assert len(trials)==1557
            counts=Counter(t[1] for t in trials)
            saved=2*counts['skip']-sum(sum(t[2:]) for t in trials)/2765520
            print(v,label,counts,'avoided frame equivalents',round(saved,2))
    for label,size,check in [('five',5,'checked'),('mix',10,'exact'),('tail',3,'tailcheck')]:
        path=lab/f'{label}{v}.jsonl'
        if path.exists() and len(read(path))==9:
            report=compare([path])
            assert report['rotations']==3
            expected={'base','stream','step'} if size==5 else {'base','step','resumeRefine'}
            if label=='tail':
                expected={'base','resumeRefine','density'}
            assert set(report['methods'])==expected
            for name,g in report['methods'].items():
                assert len(g['scenes'])==size
                work=[sum(s['inflates']+s['hits']/2765520 for k,s in row.items() if k not in ('run','variant'))
                      for row in read(path) if row['variant']==name]
                print(v,label,name,g['totals'],round(median(work),2),[r['outputs'] for r in g['runs'].values()])
        checked=lab/f'{check}{v}.jsonl'
        if checked.exists() and len(read(checked))==3:
            for row in read(checked):
                if label!='tail':
                    assert row['topOnly']['patches']==23
                assert len(row)==size+2
                assert all(s['outputs']==24 for k,s in row.items() if k not in ('run','variant'))

# Each row counts the extra checkpoint even when it fails to stop zlib.
# Cross-check the original setting against the asynchronous pair audit.
sweep=lab/'sweep24.jsonl'
if sweep.exists():
    groups=read(sweep)
    original=read(lab/'verify24.jsonl')
    assert len(groups)==len(original)==69
    for g,r in zip(groups,original):
        assert (g['group'],g['scene'])==(r['group'],r['scene'])
        expected={i:(status=='skip',sum(lengths)) for i,status,*lengths in r['trials'] if status!='fallback'}
        found={}
        for i,a,b,c,d in g['trials']:
            cells,n=c if 512<=a[0]<=1280 else a
            found[i]=(cells>1280,n if cells>1280 else 0)
        assert found==expected, g['scene']
    trials=[t for g in groups for t in g['trials']]
    for j,cut in enumerate([45,60,75],2):
        for minimum in [0,128,256,512,768,1024,1281]:
            attempts=stops=saved=0
            for t in trials:
                cells,n=t[1]
                if minimum<=cells<=1280:
                    attempts+=1
                    cells,n=t[j]
                if cells>1280:
                    stops+=1
                    saved+=2-n/2765520
            print('cut',cut,minimum,attempts,stops,round(saved,2))

    for v in (24,26):
        path=lab/f'density{v}.jsonl'
        if not path.exists():
            continue
        assert read(lab/f'sweep{v}.jsonl')==groups
        measured=read(path)
        assert len(measured)==len(groups)
        attempts=0
        for g,r in zip(groups,measured):
            assert (g['group'],g['scene'])==(r['group'],r['scene'])
            expected={i:(status=='skip',sum(lengths)) for i,status,*lengths in r['trials'] if status!='fallback'}
            found={}
            for i,a,b,c,d in g['trials']:
                cells,n=a
                if 256<=cells<=1280:
                    attempts+=1
                    cells,n=b if cells>=896 else c if cells>=512 else d
                found[i]=(cells>1280,n if cells>1280 else 0)
            assert found==expected, g['scene']
        print(v,'density checkpoints',attempts)

# Fail closed for the checked-in archive. A partial lab may contain just
# the two portable controls for one Node release.
archive=Path(__file__).resolve().parents[2]/'docs/v8/data/continue'
if lab.resolve()==archive:
    for v in (24,26):
        expected=dict(audit=69,stages=69,verify=69,density=69,sweep=69,
                      worker=6,step=4,refine=5,cuts=6,late=3,onset=5,portable=2,
                      live=9,pixels=3,five=9,checked=3,mix=9,exact=3,tail=9,tailcheck=3)
        for label,count in expected.items():
            assert len(read(lab/f'{label}{v}.jsonl'))==count,(label,v)
        for label in ('check','check-portable'):
            rows=read(lab/f'{label}{v}.jsonl')
            assert len({r['mode'] for r in rows})==9 and all(r['queued']==9 for r in rows)
        for threads in (1,4):
            assert len(read(lab/f'pool{v}-{threads}.jsonl'))==3
        for mode in ('base','step','stream'):
            for r in read(lab/f'prof{v}-{mode}.jsonl'):
                profile=json.loads((lab/f'prof{v}-{mode}'/(r['scene']+'.cpuprofile')).read_text())
                assert len(profile['samples'])==r['samples']
        for mode in ('stream','step','refine'):
            data=json.loads((lab/f'code{v}'/f'{mode}-normal.json').read_text())
            assert any('TURBOFAN' in b['tier'] for b in data['blocks'])
    print('Checked both Node archives')
