"""Validate independent runs and summarize within-version contrasts."""
import json
import math
import sys
from pathlib import Path
from statistics import median

root = Path(sys.argv[1])
mib = 2**20
methods = ['base', 'evalDensity', 'release']
scenes = ['allRows', 'after14', 'topOnly']

def read(name):
    return [json.loads(line) for line in (root / (name + '.jsonl')).read_text().splitlines()]

def p95(values):
    return sorted(values)[math.ceil(.95 * len(values)) - 1]

def group(rows, scene, method, load, count):
    selected = sorted((r for r in rows if (r['scene'],r['method'],r['load']) == (scene,method,load)),
                      key=lambda r:r['round'])
    assert [r['round'] for r in selected] == list(range(1,count+1))
    return selected

def mid(rows, key):
    return round(median(key(r) for r in rows), 3)

for v in ['24','26']:
    print('Node',v)
    checks=read('check'+v)
    assert len(checks)==8 and sum(r['pairs'] for r in checks[:-1])==161
    assert checks[-1]==dict(rejected=4,detached=2,retained=True,blocked=True)
    assert [r['queued'] for r in read('queue'+v)]==[9]*11
    print('profile: scene method samples inflate compare deflate idle GC-self')
    for method in methods:
        for r in read('profile'+v+'-'+method):
            prof=json.loads((root/f'prof{v}-{method}'/(r['scene']+'.cpuprofile')).read_text())
            gc={n['id'] for n in prof['nodes'] if n['callFrame']['functionName']=='(garbage collector)'}
            assert len(prof['samples'])==r['samples']
            print(r['scene'],method,*(r.get(k,0) for k in ['samples','inflate','compare','deflate','idle']),
                  sum(i in gc for i in prof['samples']))
    print('diag: scene method open skip capacity written detached prefix other IDAT seed (MiB/pair), '
          'replyMaxAB collectedAB replyMaxHeap (MiB), minor major gcMs')
    rows=read('diag'+v)
    assert len(rows)==27
    for scene in scenes:
        for method in methods:
            ds=[r['diag'] for r in group(rows,scene,method,'diag',3)]
            for d in ds:
                assert len(d['replies'])==54
                assert d['open']==d['closed']==(0 if method=='base' else 108)
                assert d['skips']==(54 if method!='base' and scene=='allRows' else 0)
                assert d['prefixDetached']==(d['capacity'] if method=='release' and scene=='allRows' else 0)
            print(scene,method,ds[0]['open'],ds[0]['skips'],
                  *(mid(ds,lambda d:d[k]/54/mib) for k in
                    ['capacity','written','detached','prefixDetached','otherDetached','idat','seed']),
                  mid(ds,lambda d:max(s['arrayBuffers'] for s in d['replies'])/mib),
                  mid(ds,lambda d:d['collected']['arrayBuffers']/mib),
                  mid(ds,lambda d:max(s['heapUsed'] for s in d['replies'])/mib),
                  *(mid(ds,lambda d:sum(kind==k for kind,_ in d['gc'])) for k in [1,4]),
                  mid(ds,lambda d:sum(t for _,t in d['gc'])))
    print('burst: scene method streams skips replyMaxAB(MiB)')
    rows=read('burst'+v)
    assert len(rows)==9
    for scene in scenes:
        for method in methods:
            d=group(rows,scene,method,'burst',1)[0]['diag']
            assert len(d['replies'])==69
            assert d['open']==d['closed']==(0 if method=='base' else 138 if scene=='allRows' else 6)
            assert d['skips']==(69 if method!='base' and scene=='allRows' else 0)
            print(scene,method,d['open'],d['skips'],round(max(r['arrayBuffers'] for r in d['replies'])/mib,3))
    print('timing: scene load method CPUms/pair reply50 reply95 wallMs/pair peakMiB afterMiB read95')
    rows=read('time'+v)
    assert len(rows)==126
    for scene in scenes:
        for load in ['idle','busy']:
            for method in methods+(['io'] if load=='busy' else []):
                runs=group(rows,scene,method,load,6)
                for r in runs:
                    assert len(r['times'])==(0 if method=='io' else 46)
                    assert len(r['reads'])==(184 if load=='busy' else 0)
                print(scene,load,method,mid(runs,lambda r:r['cpuMs']/46),
                      mid(runs,lambda r:median(r['times'])) if method!='io' else '-',
                      mid(runs,lambda r:p95(r['times'])) if method!='io' else '-',
                      mid(runs,lambda r:r['elapsed']/46),mid(runs,lambda r:r['peakKiB']/1024),
                      mid(runs,lambda r:r['afterKiB']/1024),
                      mid(runs,lambda r:p95(r['reads'])) if load=='busy' else '-')
            ref=group(rows,scene,'evalDensity',load,6)
            trial=group(rows,scene,'release',load,6)
            for key in ['peakKiB','cpuMs','elapsed']:
                diff=[100*(a[key]/b[key]-1) for a,b in zip(trial,ref)]
                print('  release vs density',key,round(median(diff),2),'%',sum(x<0 for x in diff),'/6 lower')
