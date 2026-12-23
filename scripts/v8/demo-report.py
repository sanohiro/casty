"""Extract just the innermost ARM64 loop and report plain Node medians."""
from pathlib import Path
from statistics import median
import json,re,sys

root=Path(sys.argv[1])
for v in (24,26):
    log=(root/f'demo{v}.log').read_text()
    data=list(map(json.loads,(root/f'demo{v}.jsonl').read_text().splitlines()))
    for fn in ['packedBE','packedLE','packedFlag','packedDispatch']:
        block=[s for s in log.split('--- Optimized code ---') if f'name = {fn}\n' in s and 'kind = TURBOFAN_JS' in s][-1]
        size=int(re.search(r'Instructions \(size = (\d+)',block)[1])
        ops={}
        loops=[]
        for offset,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',block.split('Source positions:')[0],re.M):
            pos=int(offset,16)
            op=asm.split('(addr')[0].split(';;')[0].strip()
            ops[pos]=f'{offset:>4} {word} {op}'
            branch=re.match(r'cbz w\d+, #-0x([0-9a-f]+)',op)
            if branch:
                start=pos-int(branch[1],16)
                body=[ops[i] for i in range(start,pos+4,4)]
                if any(' str w' in line for line in body):
                    loops.append(body)
        assert len(loops)==(2 if fn=='packedDispatch' else 1),(fn,len(loops))
        result={}
        for n in (32,512,4096):
            samples=[r['ms'] for r in data if r['fn']==fn and r['n']==n]
            assert len(samples)==12
            result[n]=round(median(samples),3)
        print(v,fn,size,[len(loop) for loop in loops],result)
        (root/f'{fn}{v}.txt').write_text(f'{fn} TurboFan ARM64, V8 reports {size} bytes\n'+'\n\n'.join('\n'.join(loop) for loop in loops)+'\n')
