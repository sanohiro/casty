"""Report partial work as bytes and calls, separate from complete inflations."""
import json
from pathlib import Path
from statistics import median
import sys
from suite import compare

directory = Path(sys.argv[1])


def rows(path):
    return list(map(json.loads,path.read_text().splitlines()))


audit = rows(directory/'pairs.jsonl')
pairs = [p for r in audit for p in r['pairs']]
print('scenes, pairs, patchable',len(audit),len(pairs),sum(p['patch'] for p in pairs))
for probe,line in [(0,0),(0,1),(1,2),(2,3)]:
    chosen=[p for p in pairs if p['tests'][probe][line]]
    print('KiB, rows, selected, missed patches',[4,16,64][probe],2**line,
          len(chosen),sum(p['patch'] for p in chosen))

for r in rows(directory/'first.jsonl'):
    s=r['topOnly']
    print(r['variant'],'topOnly',s['patches'],s['inflates'],round(s['cpuMs']+s['decodeMs'],1))
for v in (24,26):
    live=directory/f'live{v}.jsonl'
    if not live.exists() or len(rows(live))!=9:
        continue
    report=compare([live])
    assert report['rotations']==3
    for mode,data in report['methods'].items():
        assert len(data['scenes'])==8
        partial,probes,total=[],[],[]
        for r in rows(live):
            if r['variant']!=mode:
                continue
            inputs=[x for k,x in r.items() if k not in ('run','variant')]
            probes.append(sum(x['probes'] for x in inputs))
            partial.append(sum(x['hits'] for x in inputs)/2765520)
            total.append(partial[-1]+sum(x['inflates'] for x in inputs))
        print(v,mode,data['totals'])
        print('outputs',[int(t['outputs']) for t in data['runs'].values()],
              'partial calls',probes,'partial equivalents',round(median(partial),3),
              'total equivalents',round(median(total),3))
        print('pan, topOnly sender CPU ms',*[data['scenes'][s]['sender'] for s in ('pan','topOnly')])
    pixels=directory/f'pixels{v}.jsonl'
    if pixels.exists() and len(rows(pixels))==3:
        for r in rows(pixels):
            assert all(s['outputs']==24 for k,s in r.items() if k not in ('run','variant'))
            assert r['topOnly']['patches']==23
    worker=directory/f'worker{v}.jsonl'
    if worker.exists():
        for r in rows(worker):
            base,proof,tight,byte=r['samples']
            assert all(len(x)==8 for x in r['samples'])
            print(v,r['scene'],'ms',*[round(median(x),3) for x in r['samples']],
                  'proof, tight vs base and byte vs tight %',
                  *[round(median(100*(y/x-1) for x,y in zip(a,b)),1)
                    for a,b in [(base,proof),(base,tight),(tight,byte)]])
    for variant in ['tight','byte']:
        for mode in ['normal','early']:
            code=directory/f'code{v}'/f'{variant}-{mode}.json'
            if code.exists():
                print(v,variant,mode,json.loads(code.read_text())['blocks'])
    verify=directory/f'verify{v}.jsonl'
    if verify.exists():
        checks=rows(verify)
        assert len(checks)==len(audit)
        for r,a in zip(checks,audit):
            assert (r['scene'],r['group'])==(a['scene'],a['group'])
            assert [p[0] for p in r['decisions']]==[p['i'] for p in a['pairs']]
        for index,name in enumerate(['hint','proof','tight'],1):
            stats=[p[index] for r in checks for p in r['decisions']]
            skips,calls,work,errors=map(sum,zip(*stats))
            print(v,name,skips,'skipped pairs',calls,'prefix calls',errors,'failed probes',
                  round(work/2765520,2),'equivalents')

sweep=directory/'sweep.jsonl'
if sweep.exists():
    decisions=[d for group in rows(sweep) for d in group['decisions']]
    for step in zip(*(d['trials'] for d in decisions)):
        pct=step[0][0]
        assert all(i==pct for i,_,_ in step)
        hits=sum(s for _,s,_ in step)
        work=sum(n for _,_,n in step)/2765520
        print(pct,'%',hits,'rejections',round(work,2),'partial + full',round(work+2*(len(step)-hits),2))
for v in (24,26):
    portable=directory/f'portable{v}.jsonl'
    if portable.exists():
        for r in rows(portable):
            a,_,b,_=r['samples']
            print(v,'portable',r['scene'],round(median(100*(y/x-1) for x,y in zip(a,b)),1))
    for prefix in ('short','short-real'):
        path=directory/f'{prefix}{v}.jsonl'
        if path.exists():
            for r in rows(path):
                a,b,c=r['samples']
                assert len(a)==len(b)==len(c)==8
                print(v,prefix,r['scene'],'27 vs 30',round(median(100*(y/x-1) for x,y in zip(b,c)),1),
                      '27 vs base',round(median(100*(y/x-1) for x,y in zip(a,c)),1))
