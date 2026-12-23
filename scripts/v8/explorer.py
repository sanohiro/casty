"""Refresh the offline explorer's embedded per-run measurements."""
import json
import math
import re
import sys
from pathlib import Path
from statistics import median
sys.dont_write_bytecode=True
from stages import breakdown, overlap
from startup import first_reply
from volume import volumes
from catchup import measure
from shift_rules import build

root = Path(__file__).resolve().parents[2]/'docs/v8'
page = root/'explorer.html'
data = {}
for key in ('area-stagger','stream-shm','stream-file','full24','shm-paced','full50','shm50',
            'panels','relative','budget60','budget90','budget120','retina-paced',
            'sparse-frames','sparse-retina','compress-frames','compress-retina',
            'ablation','ablation-long','pulse15','pulse30','typed15','typed30','deadline24','deadline30','deadline45',
            'reuse-paced','scroll-live','moved-replay','blend-frames','blend-holdout',
            'stripe-live','stripe-stress','ratio-paced','ratio-live','micro-alone','micro-paced',
            'borrow-paced','borrow-retina','strips-paced','strips-retina','cut-paced','settle-paced','recover-paced',
            'timeline-frames','timeline-holdout','timeline-parser','striptime24','striptime26','stripload24','stripload26',
            'first-frames','first-retina','first-30','first-45','first-low','first-fhd','first-mix-retina',
            'start-frames','start-fhd','start-retina','seed-retina','seed-fhd','count-frames','count-holdout','cadence-paced','slots-paced','visible-cadence','visible-frames','visible-holdout','control-film','control-texture','initial-fhd','initial-retina',
            'range-holdout','range-retina','precise-frames','precise-holdout',
            'precision26-frames','precision26-holdout','overrun-frames','overrun-holdout','grow-paced','now-paced','near-paced','after24','after26',
            'long-ref24','restore24','key24','family24','interval24','only-frames','only-holdout','depth24','depth-pan','quiet-frames','quiet-transitions','guardretry-frames','guardretry-transitions','phases24','win-transitions','win-frames','win-phases','startwin-transitions','startwin-phases','startwin-frames','startwin-holdout','startwin-mix','slowseed-fhd','slowseed-retina','motionrgb-frames','motionrgb-mix','plan-frames','plan-mix','denseseed-fhd','denseseed-retina','denseseed-motion','edges-frames','edges-phases','edges-mix','wake-motion','wake-mix','cluster-fresh','cluster-frames','cluster-mix','general-frames','general-holdout','pace30','pace90','loop90','confirmed30','confirmed90','direction30','live-sweepDown','live-sweepUp','live-sweepFixed'):
    source = root/'data/kitty'/(key+'.jsonl')
    if not source.exists():
        continue
    table = data[key] = {}
    for line in source.read_text().splitlines():
        row = json.loads(line)
        for scene, r in row.items():
            if scene in ('run','variant'):
                continue
            modes = table.setdefault(scene,{})
            runs = modes.setdefault(row['variant'],[])
            assert row['run']==len(runs)+1 and len(r['ready'])==r['outputs']
            times = sorted(r['ready'])
            metrics = dict(p50=median(times),p95=times[math.ceil(len(times)*.95)-1],
                cpu=r['cpuMs']+r['decodeMs'],sender=r['cpuMs'],receiver=r['decodeMs'],
                bytes=r['bytes']*.75/1048576,outputs=r['outputs'],crops=r['patches'],
                inflates=r['inflates'],zlib=r['inflateUs']/1000)
            if key.startswith(('timeline-','count-','visible-','control-','initial-','range-','precise-','precision26-','overrun-','grow-','now-','near-','after','confirmed','direction','loop90','depth24','depth-pan','quiet-','guardretry-','phases24','win-','startwin-','denseseed-','slowseed-','motionrgb-','plan-','edges-','wake-','cluster-','long-ref24','restore24','key24','family24','interval24','only-','general-','pace30','pace90')) or key in ('reuse-paced','blend-frames','blend-holdout','cut-paced','settle-paced','recover-paced'):
                metrics['restarts']=r['hits']
            if key.startswith(('borrow-','strips-','striptime','stripload','first-','start-','seed-')):
                metrics['borrowed']=r['hits']
            if key.startswith(('first-','start-','seed-','initial-')):
                metrics['firstReply']=first_reply(r['events'])
            if key in ('cadence-paced','slots-paced'):
                metrics['cropHits']=r['hits']
            if key in ('long-ref24','restore24','key24','family24','interval24','only-frames','only-holdout'):
                metrics['reserve']=max(e.get('reserved',0) for e in r['events'])/1048576
            if 'workerBytes' in r:
                width,height={'retina':(2560,1440),'fhd':(1920,1080)}.get(key.split('-')[-1],(1280,720))
                v=volumes(r,width,height,row['variant'])
                metrics.update(workerFrames=v['worker'],parserFrames=v['receiver'],totalFrames=v['total'],
                               pngs=v['pngs'],rgbs=v['rgbs'])
            if key.startswith(('denseseed-','slowseed-')) and scene=='film':
                age=measure(r)
                metrics.update(catch50=age['p50'],catch95=age['p95'],wallPerOutput=age['parserWall'],
                               cpuPerOutput=age['perOutput'])
            if 'ticks' in r:
                metrics['sync50']=median(r['sync'])
                metrics['sync95']=sorted(r['sync'])[math.ceil(len(r['sync'])*.95)-1]
                metrics['ticks99']=sorted(r['ticks'])[math.ceil(len(r['ticks'])*.99)-1]
            for field in ('frames','aborts','input','capture','moved','restarts'):
                if field in r:
                    metrics[field] = median(r[field]) if isinstance(r[field],list) else r[field]
            runs.append({k:round(v,6) for k,v in metrics.items()})
            if 'events' in r:
                slices=[]
                for e in r['events']:
                    parts=breakdown(e)
                    if not parts:
                        slices.append(None)
                        continue
                    spans=['queue','handoff','decode','compare','output','receiver']
                    values=[parts.get(k,0) for k in spans]
                    values[1]+=sum(parts.get(k,0) for k in ['dispatch','seed','back'])
                    assert sum(values)==e['reply']-e['arrival']
                    slices.append(values+[e['parser']]+[overlap(r[k],e['arrival'],e['reply'])
                                  for k in ['mainGC','workerGC']])
                if any('parserWall' in e for e in r['events']):
                    for e,part in zip(r['events'],slices):
                        if part:
                            part.extend([e['parserWall'],part[5]-e['parserWall']])
                runs[-1]['slices']=slices
    assert len({len(r) for modes in table.values() for r in modes.values()})==1
payload = json.dumps(data,separators=(',',':'),allow_nan=False)
assert '<' not in payload
text, n = re.subn('const samples = .*',lambda _: 'const samples = '+payload+';',page.read_text())
assert n==1
curves={}
for v in (24,26):
    def rows(suffix):
        return [json.loads(line) for line in (root/f'data/kitty/bounds{suffix}{v}.jsonl').read_text().splitlines()]
    before,_,after=rows('')
    _,reverse=rows('-reverse')
    assert before['modes']==after['modes']==reverse['modes']
    curves[v]={name:[round(median(row['samples'][i]),4) for row in (before,after,reverse)]
               for i,name in enumerate(before['modes'])}
text,n=re.subn('const curves = .*',lambda _:'const curves = '+json.dumps(curves)+';',text)
assert n==1
windows={}
for line in (root/'data/kitty/index-window.jsonl').read_text().splitlines():
    row=json.loads(line)
    if 'points' not in row or row['dir']=='tiles':
        continue
    first,*rest=row['samples']
    points=[p for p in row['points'] if p[0]<=first['common']]
    assert points and points[-1][0]==math.ceil(first['bit']/8)
    windows[row['dir']+'/'+row['scene']]=dict(limit=first['limit'],common=first['common'],
        last=points[-1][0],points=points,targets=[r['byte'] for r in rest],size=row['size'])
text,n=re.subn('const windows = .*',lambda _:'const windows = '+json.dumps(windows)+';',text)
assert n==1
paths={}
for line in (root/'data/kitty/grow-paths.jsonl').read_text().splitlines():
    r=json.loads(line)
    item=paths[r['scene']]={k:r[k] for k in ('height','stride','changes')}
    for method in ('fastOverrun','growIndex','growNow'):
        item[method]=[p['skipped'] for p in r['paths'][method]]
text,n=re.subn('const motionPaths = .*',lambda _:'const motionPaths = '+json.dumps(paths)+';',text)
assert n==1
index_times={}
for name in ('index-loop','pair-index','separate-index','number-index','mask-index','inline-index'):
    for version in ('24','26'):
        source=root/'data/kitty'/f'{name}{version}.jsonl'
        if not source.exists():
            continue
        cases=index_times.setdefault(name,{})
        for row in map(json.loads,source.read_text().splitlines()[1:]):
            key=f"{row['scene']}-{row['width']}"
            cases.setdefault(key,{})[version]={method:median(ms) for method,ms in row['timings'].items()}
text,n=re.subn('const indexTimes = .*',lambda _:'const indexTimes = '+json.dumps(index_times)+';',text)
assert n==1
signals={}
for version in ('24','26'):
    for row in map(json.loads,(root/'data/kitty'/f'window{version}.jsonl').read_text().splitlines()):
        item=signals.setdefault(row['scene'],{})
        for test in row['rows']:
            key=str(test['radius'])+'-'+str(test['shifts'])
            entry=item.setdefault(key,dict(hits=test['hits']))
            assert entry['hits']==test['hits'] and len(test['hits'])==23
            entry[version]=round(median(test['sample']),3)
text,n=re.subn('const signals = .*',lambda _:'const signals = '+json.dumps(signals)+';',text)
assert n==1
pairs={}
for name,distances in [('bands24.jsonl','shift-distance.jsonl'),('bands-fresh.jsonl','shift-fresh.jsonl')]:
    if (root/'data/kitty'/name).exists():
        for scene,row in build(root/'data/kitty',name,distances):
            pairs.setdefault(scene,[]).append(row)
text,n=re.subn('const pairs = .*',lambda _:'const pairs = '+json.dumps(pairs,separators=(',',':'))+';',text)
assert n==1
page.write_text(text)
