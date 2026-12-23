"""Read only named Worker code objects. Preserve compile order and inline metadata."""
import json
from pathlib import Path
import re
import sys

root=Path(sys.argv[1])
for v in (24,26):
    for mode in ('scalar','dense','aligned','double','separateLoop','tableMask','uintIndex'):
        log=(root/f'worker-code-{mode}-{v}.log').read_text()
        blocks=[]
        last={}
        for block in re.findall(r'--- Raw source ---(.*?)--- End code ---',log,re.S):
            match=re.search(r'^name = (compare|addBlock|scanSymbols|fastIndex)$',block,re.M)
            if not match:continue
            name=match[1]
            if name=='compare' and '(base, frame, cols, rows, local, budget, slowFull)' not in block:continue
            block=block.split('--- Optimized code ---')[-1]
            inline=block.split('Inlined functions')[-1].split('Deoptimization Input Data')[0]
            child=re.findall(r'<SharedFunctionInfo (addBlock|scanSymbols)>',inline)
            instructions=block.split('Source positions:')[0].split('constant pool begin')[0]
            ops=re.findall(r'^0x[0-9a-f]+ +[0-9a-f]+ +[0-9a-f]{8} +(\S+)',instructions,re.M)
            last[name]=instructions
            blocks.append(dict(name=name,kind=re.search(r'kind = (\w+)',block)[1],
                size=int(re.search(r'Instructions \(size = (\d+)',block)[1]),
                inline=child,rev=ops.count('rev'),sxtw=ops.count('sxtw')))
        if len(sys.argv)>2:
            dest=Path(sys.argv[2])
            dest.mkdir(parents=True,exist_ok=True)
            for name,body in last.items():
                listing=[]
                for offset,word,line in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',body,re.M):
                    asm=line.split(';;')[0].split('(addr')[0].strip()
                    if not asm:break
                    assert not re.search(r'(?<!#)0x[0-9a-f]{10,}|/Users|/private/',asm),asm
                    assert int(offset,16)==4*len(listing),(mode,name,offset)
                    listing.append(f'{offset:>4}  {word}  {asm}')
                assert listing
                (dest/f'{mode}-{name}-{v}.txt').write_text('\n'.join(listing)+'\n')
        assert blocks,mode
        print(json.dumps(dict(node=v,mode=mode,blocks=blocks)))
