"""Retain checksum timings, deopt source positions and short return sequences."""
import json,re,sys
from pathlib import Path
from statistics import median
root=Path(sys.argv[1])
dest=Path(sys.argv[2])
dest.mkdir(parents=True,exist_ok=True)
for v in (24,26):
    for label in ('col','signed'):
        for r in map(json.loads,(root/f'{label}{v}.jsonl').read_text().splitlines()):
            print(v,label,r['scene'],{k:round(median(t),3) for k,t in r['times'].items()
                  if k in ('grouped','columns8','columns8Int','columns16Int','sumMultiply','sumMultiplyIndex','sumSigned','sumUnsigned','sumOffset','sumDouble')})
    log=(root/f'signed{v}.log').read_text()
    traces=[]
    for phase in log.split('\nphase ')[1:]:
        match=re.match(r'(\w+) (\d+)',phase)
        for reason,name,resume,line,col in re.findall(r'\[bailout .*?reason: ([^)]+)\).*?<JSFunction (sum\w+) .*?bytecode offset (\d+),[^\n]+\n +;;; deoptimize at <unknown:(\d+):(\d+)>',phase):
            traces.append(dict(phase=match[1],value=int(match[2]),fn=name,reason=reason,resume=int(resume),line=int(line),column=int(col)))
    assert len(traces)==4,traces
    bc=[(int(off),op) for off,op in re.findall(r' @ +(\d+) : (?:[a-f0-9]{2} )+ *(\S+)',log)]
    assert bc[-1][1]=='Return' and dict(bc)[7]=='GetNamedProperty'
    assert 'MulSmi.ExtraWide' in dict(bc).values()
    events=dict(deopts=traces,bytecode=[(7,dict(bc)[7]),*bc[-8:]])
    (dest/f'deopt{v}.json').write_text(json.dumps(events,indent=2)+'\n')
    variants=[]
    for label,functions in [('col',['columns8','columns8Int','columns16Int','grouped']),
                            ('signed',['sumMultiply','sumMultiplyIndex','sumUnsigned','sumSigned','sumOffset','sumDouble'])]:
        log=(root/f'{label}{v}.log').read_text()
        for fn in functions:
            blocks=re.findall(r'^name = '+fn+r'\n(.*?)Source positions:',log,re.M|re.S)
            for j,block in enumerate(blocks):
                ins=[]
                for off,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',block,re.M):
                    if 'constant pool' in asm:break
                    op=asm.split(';;')[0].split('(addr')[0].strip()
                    if not op:break
                    assert int(off,16)==4*len(ins)
                    ins.append(f'{off:>4} {word} {op}')
                ops=[s.split()[2] for s in ins]
                variants.append(dict(fn=fn,compilation=j+1,size=int(re.search(r"Instructions \(size = (\d+)",block)[1]),**{k:ops.count(k) for k in ['b.vs','b.hs','ldrb','mul','fmul','str']}))
                if fn in ('sumMultiply','sumUnsigned','sumSigned','sumOffset'):
                    end=ops.index('ret')+1
                    excerpt='\n'.join(ins[end-64:end])+'\n'
                    assert not re.search(r'(?<!#)0x[0-9a-f]{10,}|/Users/',excerpt)
                    (dest/f'{fn}-{v}-{j+1}.txt').write_text(excerpt)
    (dest/f'counts{v}.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in variants))
