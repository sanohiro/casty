"""Keep relative scan instructions and aggregate profile samples by function."""
from collections import Counter
import json,re,sys
from pathlib import Path
from statistics import median

root=Path(sys.argv[1])
dest=Path(sys.argv[2])
dest.mkdir(parents=True,exist_ok=True)
for v in (24,26):
    rows=list(map(json.loads,(root/f'cost{v}.jsonl').read_text().splitlines()))
    for fn in dict.fromkeys(r['method'] for r in rows):
        data=[r for r in rows if r['method']==fn]
        assert len(data)==12
        print(v,fn,*[round(median(r[k] for r in data),2) for k in ('us50','us95')])
    reports=[]
    for mode in ('SPREAD','SKIP','VIEW'):
        profile=json.loads((root/f'{mode}{v}.cpuprofile').read_text())
        samples=Counter()
        for entry in profile['nodes']:
            name=entry['callFrame']['functionName']
            if entry['hitCount']:samples[name]+=entry['hitCount']
        reports.append(dict(mode=mode,total=sum(samples.values()),samples=samples.most_common(20)))
        print(v,mode,sum(samples.values()),samples.most_common(4))
    (dest/f'profiles{v}.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in reports))
    log=(root/f'scan{v}.log').read_text()
    for fn in ('scanBytes','scanView'):
        block=[s for s in log.split('--- Optimized code ---') if f'name = {fn}\n' in s and 'kind = TURBOFAN_JS' in s][-1]
        lines=[]
        counts=Counter()
        for off,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',block.split('Source positions:')[0],re.M):
            if 'constant pool' in asm:break
            op=asm.split(';;')[0].split('(addr')[0].strip()
            if not op:break
            assert int(off,16)==4*len(lines)
            assert not re.search(r'(?<!#)0x[0-9a-f]{10,}',op)
            lines.append(f'{off:>4} {word} {op}')
            counts[op.split()[0]]+=1
        assert lines
        print(v,fn,len(lines),{op:counts[op] for op in ['ldrb','ldrh','orr','b.hs','b.vs']})
        (dest/f'{fn}{v}.txt').write_text('\n'.join(lines)+'\n')
