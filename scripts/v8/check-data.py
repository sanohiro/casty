"""Check offline artifacts without a browser or any captured page data."""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode=True
from suite import compare
from startup import first_reply
from volume import volumes
from catchup import measure

here=Path(__file__).resolve().parent
notes=here.parents[1]/'docs/v8'
directory=notes/'data/kitty'

def read(path):
    text=path.read_text()
    assert not re.search(r'/Users/|/var/folders/|/home/[^/ ]+/',text),path
    return text

count=0
for path in (notes/'data').rglob('*'):
    if path.suffix in ('.json','.cpuprofile'):
        json.loads(read(path))
        count+=1
    if path.suffix=='.jsonl':
        lines=read(path).splitlines()
        assert lines,path
        for line in lines:
            json.loads(line)
            count+=1
for name in ('blend','ratio','visible','precise','precision26'):
    inputs=['ratio-paced'] if name=='ratio' else [name+'-frames',name+'-holdout']
    source=[directory/(key+'.jsonl') for key in inputs]
    summary=json.loads(json.dumps(compare(source)))
    assert summary==json.loads((directory/(name+'.json')).read_text()),name
if (directory/'general.json').exists():
    summary=compare([directory/f'general-{name}.jsonl' for name in ('frames','holdout')])
    assert json.loads(json.dumps(summary))==json.loads((directory/'general.json').read_text())
for suffix,sources in [('', ['frames','holdout']),('-parser',['parser'])]:
    expected=directory/('stages'+suffix+'.jsonl')
    if not expected.exists():
        continue
    inputs=[directory/('timeline-'+key+'.jsonl') for key in sources]
    actual=subprocess.check_output([sys.executable,here/'stages.py',*inputs])
    assert actual==expected.read_bytes(),expected
for page in notes.glob('*.md'):
    text=page.read_text()
    anchors={re.sub(r'[^\w -]','',h.lower()).replace(' ','-')
             for h in re.findall(r'^#+ (.*)',text,re.M)}
    for target in re.findall(r'\]\(([^)]+)\)',text):
        if '://' in target:
            continue
        file,_,anchor=target.partition('#')
        if file:
            assert (notes/file).exists(),(page,target)
        else:
            assert anchor in anchors,(page,target)
for file in directory.glob('guards-*.jsonl'):
    for line in file.read_text().splitlines():
        row=json.loads(line)
        scenes={k for k in row if k.startswith('guard')}
        assert len(scenes)==4 and all(row[k]['outputs']==24 for k in scenes)
for path in directory.glob('suffix-*.jsonl'):
    for line in path.read_text().splitlines():
        row=json.loads(line)
        for key in ('fixed','adjacent'):
            for values in row[key]:
                assert row['size']>=values[0]>=values[1]>=values[2]>=values[3]>=0
                if len(values)>4:
                    assert 0<=values[4]<=values[1]
html=read(notes/'explorer.html')
from statistics import median
pairs=json.loads(re.search(r'^const pairs = (.*);$',html,re.M)[1])
for row in map(json.loads,(directory/'bands24.jsonl').read_text().splitlines()):
    assert [p[:6] for p in pairs[row['scene']]]==[[sum(p['hits']),int(p['patch']),int(p['delta']<=p['length']*0.0006),
                                  *p['hints']] for p in row['pairs']]
for source in ('shift-proof.jsonl','shift-proof-fresh.jsonl'):
    if not (directory/source).exists():continue
    for row in map(json.loads,(directory/source).read_text().splitlines()):
        items=pairs[row['scene']]
        for i,key in enumerate(['pooled','split']):
            assert row[key]==[sum(r[6+i] for r in items if r[1]==v) for v in (1,0)]
signals=json.loads(re.search(r'^const signals = (.*);$',html,re.M)[1])
for version in ('24','26'):
    rows=list(map(json.loads,(directory/f'window{version}.jsonl').read_text().splitlines()))
    assert set(signals)=={r['scene'] for r in rows}
    for row in rows:
        for test in row['rows']:
            item=signals[row['scene']][str(test['radius'])+'-'+str(test['shifts'])]
            assert re.fullmatch('[0-7]{23}',item['hits']) and item['hits']==test['hits']
            assert item[version]==round(median(test['sample']),3)
indices=json.loads(re.search(r'^const indexTimes = (.*);$',html,re.M)[1])
for group,cases in indices.items():
    for version in ('24','26'):
        rows=(directory/f'{group}{version}.jsonl').read_text().splitlines()
        assert len(rows)-1==len(cases)
        for item in map(json.loads,rows[1:]):
            case=cases[f"{item['scene']}-{item['width']}"][version]
            assert all(len(times)==15 and median(times)==case[method]
                       for method,times in item['timings'].items())
motion=json.loads(re.search(r'^const motionPaths = (.*);$',html,re.M)[1])
for row in map(json.loads,(directory/'grow-paths.jsonl').read_text().splitlines()):
    path=motion[row['scene']]
    assert all(path[k]==row[k] for k in ('stride','height','changes'))
    assert len(path['changes'])==23
    for name in ('fastOverrun','growIndex','growNow'):
        assert path[name]==[p['skipped'] for p in row['paths'][name]]
        assert len(path[name])==23
        assert all(0<=n<=(y+1)*row['stride'] for n,y in zip(path[name],path['changes']))
windows=json.loads(re.search(r'^const windows = (.*);$',html,re.M)[1])
for row in map(json.loads,(directory/'index-window.jsonl').read_text().splitlines()):
    if row['dir']=='tiles':
        continue
    key=row['dir']+'/'+row['scene']
    w=windows[key]
    first,*rest=row['samples']
    assert w['common']==first['common'] and w['last']==(first['bit']+7)//8
    assert w['points']==[p for p in row['points'] if p[0]<=first['common']]
    assert w['targets']==[r['byte'] for r in rest]
    assert w['last']<=w['common'] and w['common']-w['limit']<32768
sets=json.loads(re.search(r'^const samples = (.*);$',html,re.M)[1])
runs=0
for key,scenes in sets.items():
    source=directory/(key+'.jsonl')
    for line in source.read_text().splitlines():
        entry=json.loads(line)
        run=entry.pop('run')-1
        method=entry.pop('variant')
        assert entry.keys()==scenes.keys()
        for scene,data in entry.items():
            sample=scenes[scene][method][run]
            assert sample['outputs']==len(data['ready'])==data['outputs']
            if 'catch50' in sample:
                age=measure(data)
                assert sample['catch50']==round(age['p50'],6) and sample['catch95']==round(age['p95'],6)
                assert sample['cpuPerOutput']==round(age['perOutput'],6)
            if 'wrongBase' in data:
                assert data['inflates']==data['workerBytes']==0
                assert data['patches']+data['wrongBase']<=data['planned']
            if 'workerBytes' in data:
                width,height={'retina':(2560,1440),'fhd':(1920,1080)}.get(key.split('-')[-1],(1280,720))
                v=volumes(data,width,height,method)
                for field,metric in [('workerFrames','worker'),('parserFrames','receiver'),('totalFrames','total')]:
                    assert sample[field]==round(v[metric],6),(key,scene,field)
            if 'reserve' in sample:
                reserved=max(e.get('reserved',0) for e in data['events'])
                assert reserved<=20*1024*1024
                assert sample['reserve']==round(reserved/1048576,6)
            if key.startswith(('only-','phases24','depth','quiet-','guardretry-','win-','startwin-','denseseed-','slowseed-','edges-')):
                assert data['rgbs']==0
            if 'firstReply' in sample:
                assert sample['firstReply']==first_reply(data['events'])
            if 'events' in data:
                assert len(data['events'])==len(sample['slices'])
                assert all('post' in e for e in data['events'] if 'return' in e),(key,scene)
                for e in data['events']:
                    if 'originalClock' in e:
                        assert e['arrival']<=e['post']<=e['return']<=e['sent']<=e['reply']
                assert sum(s is not None for s in sample['slices'])<=data['outputs']
            runs+=1
print(f'Checked {count} records and profiles, {len(sets)} comparisons, {runs} scene runs')

arm=notes/'data/arm64'
def records(file):
    return list(map(json.loads,read(file).splitlines()))

listings=records(arm/'instructions.jsonl')
assert len(listings)==28
for row in listings:
    key=f"{row['mode']}-{row['node']}"
    lines=read(arm/(key+'.txt')).splitlines()[2:]
    assert len(lines)==row['listing']
    assert all(int(line.split()[0],16)==4*i and re.fullmatch('[0-9a-f]{8}',line.split()[1])
               for i,line in enumerate(lines))
    for op in ('sxtw','b.lt','rev','b.hs','b.vs','lsr','ldrh','tbnz'):
        assert sum(line.split()[2]==op for line in lines)==row[op],(key,op)
    assert '(addr ' not in ''.join(lines)
for v in (24,26):
    for label in ('arm','return'):
        r=records(arm/f'{label}-index{v}.jsonl')
        assert r[0]==dict(checks=640,points=9168,offsets=628*len(r[1]["timings"]))
        assert all(len(t)==15 for scene in r[1:] for t in scene['timings'].values())
    for i in (1,2,3):
        rows=records(arm/f'ret{v}-{i}.jsonl')
        assert any(r['variant']=='slotReturn' and r['function']=='scanSymbols' for r in rows)
        assert not any(r['variant']=='slotReturn' and r['function']=='scanSymbols'
                       and 'feedback' in r['event'] for r in rows)
    for prefix in ('block','tails','more'):
        assert records(arm/f'{prefix}-check{v}.jsonl')[0]['cases']==4104
    for p in arm.glob(f'asm-prof-*{v}.jsonl'):
        for row in records(p):
            profile=json.loads(read(p.with_suffix('')/(row['scene']+'.cpuprofile')))
            assert len(profile['samples'])==row['samples']
            assert all(not n['callFrame']['url'].startswith('file:') or
                       n['callFrame']['url'].startswith('file:///lab/') for n in profile['nodes'])
for label in ('align','wide','harbor','wide-harbor'):
    pairs=[p for r in records(directory/f'end-{label}.jsonl') for p in r['result']]
    assert len(pairs)==(184 if 'harbor' in label else 994)
    assert all(0<=a<=b<=c<=n<=15 for pair in pairs for n,a,b,c in pair[4:])
print(f'Checked {len(listings)} ARM64 listings and Worker profiles')

def compact_set(paths,rounds,variants,scenes):
    seen={}
    for path in paths:
        for row in records(path):
            name=row.pop('variant')
            run=row.pop('run')
            current=seen.setdefault((run,name),set())
            assert not current.intersection(row)
            current.update(row)
            for scene,s in row.items():
                assert len(s['ready'])==s['outputs'] and 0<=s['patches']<=s['outputs']<=24
                assert 0<=s['workerBytes']<=(s['inflates']+s.get('partialCalls',0))*3841*720
                assert abs(s['volume']-s['workerBytes']/(3841*720)-s['pngCells']/5120)<1e-8
                assert (s['input50'] is None)==(s['input95'] is None)
                if s['input50'] is not None:assert 0<=s['input50']<=s['input95']
    assert {run for run,_ in seen}==set(range(1,rounds+1))
    assert len({m for _,m in seen})==variants and len(seen)==rounds*variants
    assert all(s==next(iter(seen.values())) and len(s)==scenes for s in seen.values())

compact=directory/'compact'
for v in (24,26):
    compact_set([arm/'repeat'/f'arm-replay{v}.jsonl'],6,6,3)
    compact_set([arm/'repeat'/f'block-replay{v}.jsonl'],4,4,8)
    compact_set([arm/f'wide-replay{v}.jsonl'],4,4,8)
    compact_set(compact.glob(f'cross{v}-*.jsonl'),4,4,29)
for label,rounds,methods in [('align',4,4),('controlalign',3,3)]:
    compact_set([compact/f'{label}-{group}.jsonl' for group in ('harbor','fresh','frames')],rounds,methods,16)
for label,rounds,methods in [('lane',5,5),('lanewait',4,4)]:
    compact_set([compact/f'{label}-{group}.jsonl' for group in ('harbor','frames')],rounds,methods,9)
for path in (arm/'worker').glob('*.txt'):
    text=read(path)
    assert '(addr ' not in text and not re.search(r'(?<!#)0x[0-9a-f]{10,}',text)
    assert all(int(line.split()[0],16)==4*i for i,line in enumerate(text.splitlines()))
print('Checked compact rotations and relative Worker listings')
compact_set([compact/f'latelane-{group}.jsonl' for group in ('harbor','frames','fresh')],4,4,14)
compact_set([compact/'edge-test.jsonl'],4,4,6)
for name,total,good,bad in [('late',1178,115,0),('edge',138,69,46)]:
    data=list(records(compact/f'row-{name}.jsonl'))
    for chunks in (1,2,4):
        pairs=[s for row in data if row['chunks']==chunks for s in row['spans']]
        assert len(pairs)==total
    assert sum(s[1]*s[8] for s in pairs)==good
    assert sum((1-s[1])*s[8] for s in pairs)==bad
compact_set([compact/f'middle-{group}.jsonl' for group in ('edge','harbor')],3,3,10)
compact_set([compact/f'refine-{group}.jsonl' for group in ('edge','harbor')],4,4,5)
for v in (24,26):
    for prefix,sizes in [('demo',[32,512,4096]),('noinline',[512])]:
        timed=records(arm/'demo'/f'{prefix}{v}.jsonl')
        keys={(r['fn'],r['n'],r['run']) for r in timed}
        assert len(timed)==len(keys)==48*len(sizes)
        assert all(r['arch']=='arm64' and r['node'].startswith(f'v{v}.') and
                   r['bytes']==67108864+r['n'] and r['ms']>0 for r in timed)
        for fn in ('packedFlag','packedDispatch','packedBE','packedLE'):
            for n in sizes:
                assert all((fn,n,i) in keys for i in range(1,13))
            body=read(arm/'demo'/f'{fn}{v}.txt')
            assert '(addr' not in body and body.count(' rev ')==(0 if fn=='packedLE' else 4)
            assert body.count(' cbnz ')==(4 if fn=='packedFlag' else 0)
            assert body.count(' str w')==(2 if fn=='packedDispatch' else 1)
print('Checked DataView timings and normal-entry loops')
samples=records(compact/'row-spread.jsonl')
assert len(samples)==16
assert all(len(r['samples'])==23 and all(len(s)==17 and all(0<=x<=255 for x in s[2:]) for s in r['samples']) for r in samples)
for v in (24,26):
    compact_set([compact/f'ridge{v}.jsonl'],4,4,6)
    search=arm/'search'
    cost=records(search/f'cost{v}.jsonl')
    assert len(cost)==72 and all(r['n']==384 and 0<r['us50']<=r['us95'] for r in cost)
    for run in range(1,13):
        grouped={r['method']:r['hits'] for r in cost if r['run']==run}
        assert len(grouped)==6
        assert all(grouped[k]==208 for k in ('spread','batchSpread','skipSpread','viewSpread'))
    for fn in ('scanView','scanBytes'):
        listing=read(search/f'{fn}{v}.txt')
        assert all(int(line.split()[0],16)==4*j for j,line in enumerate(listing.splitlines()))
        assert '(addr' not in listing
        assert listing.count(' b.vs ')==(0 if fn=='scanView' else 6)
        assert listing.count(' ldrh ')==int(fn=='scanView')
print('Checked search profiles, timings and ARM64 scans')
compact_set([compact/f'spread-{group}.jsonl' for group in ('ridge','edge','harbor')],4,4,13)
for v in (24,26):
    for label,n in [('profiles',3),('controls',64),('repeat',64),('natural',48),('cold',32),('small',72),('rotate',108)]:
        group=records(search/f'{label}{v}.jsonl')
        assert len(group)==n
        if label=='profiles':
            assert all(r['total']>=sum(c for _,c in r['samples'])>0 for r in group)
        elif label in ('cold','small','rotate'):
            assert all(len(r['samples'])==8 and all(len(s['times'])==6 and min(s['times'])>0 for s in r['samples']) for r in group)
        else:assert all(r['us']>0 for r in group)
print('Checked cold starts, controls and distributed probes')
for v in (24,26):
    assert len(records(search/f'midcontrols{v}.jsonl'))==64
    for label in ('tiers','bytecaps'):
        capped=records(search/f'{label}{v}.jsonl')
        assert len(capped)==64
        assert {r['cap'] for r in capped}==set(range(4))
        assert len({(r['cap'],r['variant'],r['run']) for r in capped})==64
    for method in ('View','Bytes'):
        listing=read(search/f'magscan{method}{v}.txt')
        assert len(listing.splitlines())==77 and '(addr' not in listing
        assert ('getUint16' in listing)==(method=='View')
    traces=records(search/f'actual{v}.jsonl')
    assert len(traces)==3 and all(len(r['scenes'])==6 for r in traces)
    assert all(sum(len(s.get('scans',[])) for s in r['scenes'].values())==3 for r in traces)
    compact_set([search/f'sparse{v}.jsonl'],6,3,3)
print('Checked compiler tier controls and sparse dispatch')
sums=arm/'checksum'
for v in (24,26):
    scopes=records(sums/f'scopes{v}.jsonl')
    assert len(scopes)==40
    for scene in ('feed','bottomvideo'):
        rows=records(sums/f'interval-{scene}{v}.jsonl')
        assert sorted(r['interval'] for r in rows)==sorted([0,100,250,500,1000]*5)
        for r in rows+scopes:
            assert r['us']>0 and all(c['us']>=0 for c in r['cost'].values())
            assert bool(r['stats'])==bool(r['interval'])
    chunks=records(sums/f'chunk{v}.jsonl')
    assert len(chunks)==15 and sum(r['count'] for r in chunks)==382
    for r in chunks:
        assert len(r['stats'])==6
        for c in r['stats'].values():
            assert c['bytes']==r['stats']['base']['bytes'] and not c.get('different')
            assert len(c['us'])==9 and min(c['us'])>0
    compact_set([sums/f'replay-{name}{v}.jsonl' for name in ('frames','holdout','tiles')],4,4,9)
    for name in ('frames','holdout','tiles'):
        workers=records(sums/f'worker-{name}{v}.jsonl')
        assert len(workers)==3 and all(list(map(len,w['samples']))==[8]*3 for w in workers)
    for label,length in [('col',34),('signed',16)]:
        runs=records(sums/f'{label}{v}.jsonl')
        assert [r['scene'] for r in runs]==['tile','max','again']
        assert all(len(t)==length for r in runs for t in r['times'].values())
    deopt=json.loads(read(sums/f'deopt{v}.json'))
    assert [d['resume'] for d in deopt['deopts']]==[7]*4
    for j,op in enumerate(['sbfiz','fmul'],1):
        body=read(sums/f'sumMultiply-{v}-{j}.txt')
        assert len(body.splitlines())==64 and f' {op} ' in body
audit=records(sums/'profile-time.jsonl')
assert len(audit)==218
for item in audit:
    profile=json.loads(read(notes/'data'/item['profile']))
    assert item['groups']['all']['count']==len(profile['samples'])
    assert item['groups']['all']['before']==sum(profile['timeDeltas'])
print('Checked checksum variants and profile interval audit')

cells=arm/'cells'
for v in (24,26):
    for group,n in [('band',4),('cells',5)]:
        for label,scenes,repeats in [('loop',8,12),('worker',14,8)]:
            data=records(arm/group/f'{label}{v}.jsonl')
            assert len({r['scene'] for r in data})==len(data)==scenes
            for r in data:
                assert list(map(len,r['samples']))==[repeats]*n
                assert min(map(min,r['samples']))>=0
    case,=records(cells/f'check{v}.jsonl')
    assert case['accepted']+case['full']==case['trials']==12000
    assert case['hits'][3]==case['hits'][6]==case['hits'][7]>0
    checks=records(cells/f'pixel{v}.jsonl')
    assert {r['variant'] for r in checks}=={'base','double','cells','cellsOnly'}
    for row in checks:
        scenes=[x for x in row.values() if isinstance(x,dict)]
        assert len(scenes)==8 and sum(x['outputs'] for x in scenes)==180
        skips=sum(x['comparisons']-x['accumulated'] for x in scenes)
        assert skips==(6 if row['variant'].startswith('cells') else 0)
    compact_set([cells/f'replay{v}.jsonl'],4,4,8)
    hot=records(cells/f'hot{v}.jsonl')
    assert len(hot)==8
    for r in hot:
        assert len(r['expected'])==7 and list(map(len,r['samples']))==[12]*3
    data=records(cells/f'partial{v}.jsonl')
    assert len(data)==len({(r['scene'],r['percent'],r['mode']) for r in data})==21*8*3
    for r in data:
        assert 0<=r['hits']<=r['partial']<=23
        assert 24-r['hits']<=r['full']<=24
        assert r['full']<=r['screens']<=r['full']+r['partial']
for r in records(cells/'asm/instructions.jsonl'):
    key=f"{r['mode']}-{r['node']}"
    lines=read(cells/'asm'/(key+'.txt')).splitlines()[2:]
    assert len(lines)==r['listing']
    assert all(int(line.split()[0],16)==4*i for i,line in enumerate(lines))
print('Checked area bounds, partial decoding and ARM64 cell loops')

for v in (24,26):
    for label in ('area','carry'):
        compact_set([cells/f'{label}-paced{v}.jsonl'],4,4,8)
        pixel=records(cells/f'{label}-pixel{v}.jsonl')
        assert len(pixel)==4
        for r in pixel:
            scenes=[x for x in r.values() if isinstance(x,dict)]
            assert len(scenes)==8 and all(x['outputs']==24 for x in scenes)
        for r in records(cells/f'{label}-paced{v}.jsonl'):
            for x in r.values():
                if not isinstance(x,dict):continue
                assert x['workerBytes']>=x['inflates']*3841*720
                assert x['partialCalls']>=0
    actual=records(cells/f'actual{v}.jsonl')
    adaptive=records(cells/f'adaptive{v}.jsonl')
    assert len(actual)==len(adaptive)==21
    for a,b in zip(actual,adaptive):
        assert a['scene']==b['scene'] and list(map(len,a['samples']))==[8]*4
        assert [x['mode'] for x in b['stats']]==['full','fixed','36','90']
        for x in b['stats']:
            assert len(x['ms'])==4 and min(x['ms'])>0
            assert x['full']<=x['screens']<=x['full']+x['partial']
feedback=records(cells/'feedback.jsonl')
assert len(feedback)==12
for r in feedback:
    assert r['compiles']==1+int(r['prelude']=='hit')
    assert [x['op'] for x in r['deopts']]==(['Inc'] if r['prelude']=='hit' else [])
print('Checked area replay, retained predictions and feedback paths')

for v in (24,26):
    compact_set([cells/f'reset-paced{v}.jsonl'],4,4,3)
    controls=records(cells/f'reset-pixel{v}.jsonl')
    assert len(controls)==4
    for row in controls:
        assert sum(row[name]['outputs'] for name in ('gallery','pan','pause'))==72
    unroll=cells/'unroll'
    modes=records(unroll/f'code{v}.jsonl')
    assert [m['config'] for m in modes]==list(range(4))
    for m in modes:
        listing=read(unroll/f"walk-{v}-{m['config']}.txt").splitlines()
        assert len(listing)==m['length'] and sum(s.split()[2]=='ldrb' for s in listing)==m['loads']
    times=records(unroll/f'time{v}.jsonl')
    assert len(times)==len({(r['config'],r['run']) for r in times})==32
    assert all(len(r['scenes'])==8 and all(len(t)==12 for t in r['scenes'].values()) for r in times)
for folder in [arm/'feedback',arm/'feedback/fresh']:
    traces=records(folder/'traces.jsonl')
    assert len(traces)==12
    for trace in traces:
        for obj in trace['listings']:
            lines=read(folder/obj['file']).splitlines()
            assert len(lines)==obj['instructions']
            assert sum(line.split()[2]=='ldrb' for line in lines)==obj['loads']
    for v in (24,26):
        timings=records(folder/f'time{v}.jsonl')
        assert len(timings)==len({(r['run'],r['name'],r['training']) for r in timings})==108
        assert all(len(r['hot'])==7 and min(r['hot'])>0 and r['firstLateNs']>=0 for r in timings)
print('Checked reset controls, feedback demo and unrolling')

cross=notes/'data/cross'
manifest=read(cross/'SHA256SUMS')
kit=hashlib.sha256(manifest.encode()).hexdigest()
assert len({line.split('  ')[1] for line in manifest.splitlines() if line.endswith('.png')})==96
for v in [24,26]:
    for name in ('m1','rosetta','intel-vm','amd-vm','epyc-vm'):
        translated = name == 'rosetta'
        folder=cross/f'{name}-{v}'
        info=json.loads(read(folder/'environment.json'))
        assert info['kit']==kit and info['translated']==translated
        assert info['node'].startswith(f'v{v}.') and info['arch']==('arm64' if name == 'm1' else 'x64')
        for fn in ['packedFlag','packedDispatch']:
            assert read(folder/f'{fn}.txt').startswith(fn+' TurboFan '+info['arch'])
        if translated:
            assert info['action']=='--code-only' and not list(folder.glob('*.jsonl'))
            assert not (folder/'summary.json').exists()
            continue
        assert info['action']=='--native'
        demo=records(folder/'dispatch.jsonl')
        cases={}
        for n in (32,512,4096):
            cases[f'dispatch {n} B']=[[r['ms'] for r in demo if r['n']==n and r['fn']==fn]
                                       for fn in ('packedFlag','packedDispatch')]
        for row in records(folder/'crops.jsonl'):
            base,reuse,probe=row['samples']
            cases[row['scene']+' reuseCrop']=[base,reuse]
            cases[row['scene']+' probeCrop']=[base,probe]
        summary=json.loads(read(folder/'summary.json'))
        assert len(cases)==len(summary)==11
        for row in summary:
            a,b=cases.pop(row['label'])
            assert len(a)==len(b)==row['count']==(12 if row['label'].startswith('dispatch') else 8)
            assert (median(a),median(b))==(row['base'],row['trial'])
            assert sum(y<x for x,y in zip(a,b))==row['wins']
            assert abs(median(100*(y/x-1) for x,y in zip(a,b))-row['delta'])<1e-9
print('Checked portable kit results and separate translated listings')

for v in (24,26):
    for cpu in ('intel','amd'):
        block = cross/f'{cpu}-block-{v}'
        rows = records(block/'blocks.jsonl')
        assert len(rows) == 144
        for fn in ('aligned','carry','four','carryFour'):
            assert read(block/f'{fn}.txt').startswith('Instructions (size = ')
            for size in (32,512,4096):
                assert [r['run'] for r in rows if r['fn']==fn and r['n']==size] == list(range(1,13))
        assert len(records(block/'workers.jsonl')) == 4
    for mode,filename,n,m in [('cycle','cycles',6,4),('predict','predict',6,4),
                              ('cache','cache',5,5),('overflow','times',2,5)]:
        rows = records(cross/f'amd-{mode}-{v}'/f'{filename}.jsonl')
        assert len(rows) == len({r['scene'] for r in rows}) == n
        assert all(len(r['samples']) == m and all(len(a)==8 and min(a)>0 for a in r['samples']) for r in rows)
    for mode in ('cold','repeat','nomaglev'):
        cold = records(cross/f'amd-{mode}-{v}/cold.jsonl')
        assert len(cold) == len({(r['run'],r['index']) for r in cold}) == 60
        assert all(len(r['ms']) == 6 and r['ms'] == sorted(r['ms']) for r in cold)
    held = records(cross/f'amd-predict-{v}/held.jsonl')
    assert len(held) == 6 and all(len(row['stats']) == 23 for row in held)
    for row in held:
        assert all(len(pair) == 2 and all(s['held'] >= 0 and s['hits'] >= 0 for s in pair)
                   for pair in row['stats'])
    for folder,check,pace in [('ryzen-parser',f'check{v}',f'paced{v}'),
                              (f'amd-paced-{v}','replay12','replay30')]:
        for stem,count in [(check,3),(pace,18)]:
            rows = records(cross/folder/f'{stem}.jsonl')
            assert len(rows) == count
            for row in rows:
                scenes = [val for key,val in row.items() if key not in ('run','variant')]
                assert len(scenes) == 4 and all(len(d['ready']) == d['outputs'] == 24 for d in scenes)
print('Checked x64 block, cache, cold Worker and parser replay records')

for v in (24,26):
    rows = records(cross/f'ryzen-long/long{v}.jsonl')
    assert len(rows) == 18
    for method in ('base','reuseCrop','two'):
        series = [row['cycleTwo'] for row in rows if row['variant'] == method]
        assert len(series) == 6
        assert all(len(s['ready']) == len(s['events']) == s['outputs'] == 96 for s in series)
print('Checked 96-frame replay rotations')
