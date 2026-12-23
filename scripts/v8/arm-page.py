"""Build an offline side-by-side view using the preserved compiler output."""
from pathlib import Path
import json
import statistics

here=Path(__file__).resolve().parent
notes=here.parents[1]/'docs/v8'
root=notes/'data/arm64'
def rows(name):
    return list(map(json.loads,(root/(name+'.jsonl')).read_text().splitlines()))

data={}
for row in rows('instructions'):
    mode=row['mode']
    v=row['node']
    key=f'{mode}-{v}'
    lines=(root/(key+'.txt')).read_text().splitlines()[2:]
    assert len(lines)==row['listing']
    group='block' if row['name']=='addBlock' else 'return' if mode.endswith('Return') else 'arm'
    if group=='block':
        index=['dense','little','bias','aligned','double'].index(mode)
        samples=[r['samples'][index] for i in [1,2,3] for r in rows(f'block-hot{v}-{i}') if r.get('scene')=='0.5']
        # Preserve equal weight per process.
        times=[statistics.median(s) for s in samples]
    else:
        times=next(r['timings'][mode] for r in rows(f'{group}-index{v}') if r.get('scene')=='film')
    data[key]=dict(code=lines,size=row['size'],time=round(statistics.median(times),4),group=group)
    if mode=='tableMask':
        data[key]['returnTime']=round(statistics.median(next(r['timings'][mode] for r in rows(f'return-index{v}') if r.get('scene')=='film')),4)
for v in (24,26):
    timed=rows(f'demo/demo{v}')
    for fn in ('packedBE','packedLE','packedFlag','packedDispatch'):
        header,*code=(root/f'demo/{fn}{v}.txt').read_text().splitlines()
        ms=statistics.median(r['ms'] for r in timed if r['fn']==fn and r['n']==512)
        data[f'{fn}-{v}']=dict(code=[s for s in code if s],size=int(header.split()[-2]),time=ms)
    costs=rows(f'search/cost{v}')
    for fn,method in [('scanBytes','skipSpread'),('scanView','viewSpread')]:
        code=(root/f'search/{fn}{v}.txt').read_text().splitlines()
        us=statistics.median(r['us50'] for r in costs if r['method']==method)
        data[f'{fn}-{v}']=dict(code=code,size=len(code)*4,time=us)
    for cap in (2,3):
        for mode,method in [('scanBytes','bytes'),('scanView','view')]:
            samples=[r['samples'] for r in rows(f'search/bytecaps{v}') if r['cap']==cap and r['variant']==method]
            us=statistics.median(statistics.mean(sum(s['times']) for s in run[-4:]) for run in samples)
            key=('mag' if cap==2 else '')+mode
            code=(root/f'search/{key}{v}.txt').read_text().splitlines()[:77]
            label=('Maglev' if cap==2 else 'TurboFan')+mode[4:]
            data[f'{label}-{v}']=dict(code=code,size=len(code)*4,time=us)
    for row in rows(f'checksum/counts{v}'):
        fn=row['fn']
        if fn not in ('sumMultiply','sumUnsigned','sumSigned','sumOffset'):continue
        j=row['compilation']
        code=(root/f'checksum/{fn}-{v}-{j}.txt').read_text().splitlines()
        data[f'{fn}{j}-{v}']=dict(code=code,size=row['size'],time=row['b.vs'])
    feed=next(r for r in rows(f'cells/hot{v}') if r['scene']=='feed')
    for item in rows('cells/asm/instructions'):
        if item['node']!=v:continue
        mode=item['mode']
        code=(root/f'cells/asm/{mode}-{v}.txt').read_text().splitlines()[2:]
        us=statistics.median(feed['samples'][feed['modes'].index(mode)])
        data[f'{mode}-{v}']=dict(code=code,size=item['size'],time=us)
    for item in rows('feedback/traces'):
        if item['node']!=v:continue
        label=item['name']+item['training'].title()
        for i,listing in enumerate(item['listings']):
            key=label+(str(i+1) if label=='firstHit' else '')
            if key not in ('firstHit1','firstHit2','firstMixed','advanceHit','addHit') or (i and key=='addHit'):continue
            code=(root/'feedback'/listing['file']).read_text().splitlines()
            data[f'{key}-{v}']=dict(code=code,size=len(code)*4,time=len(code))
    for i,label in enumerate(['normal','noUnroll','noPeel','neither']):
        code=(root/f'cells/unroll/walk-{v}-{i}.txt').read_text().splitlines()
        samples=[statistics.median(r['scenes']['feed']) for r in rows(f'cells/unroll/time{v}') if r['config']==i]
        assert len(samples)==8
        data[f'{label}-{v}']=dict(code=code,size=len(code)*4,time=statistics.median(samples))
page=(here/'arm-page.html').read_text()
assert page.count('__DATA__')==1
(notes/'arm64.html').write_text(page.replace('__DATA__',json.dumps(data,separators=(',',':')).replace('<',r'\u003c')))

intervals=[]
for v in (24,26):
    for scene in ('bottomvideo','feed'):
        intervals.extend(rows(f'checksum/interval-{scene}{v}'))
assert len(intervals)==100
page=(here/'interval-page.html').read_text()
assert page.count('__DATA__')==1
(notes/'sampling.html').write_text(page.replace('__DATA__',json.dumps(intervals,separators=(',',':')).replace('<',r'\u003c')))
