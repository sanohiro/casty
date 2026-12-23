"""Preserve ARM64 opcode words and relative offsets without heap pointers."""
import re
import sys
import json
from pathlib import Path
from collections import Counter

root=Path(sys.argv[1])
dest=Path(sys.argv[2])
dest.mkdir(exist_ok=True,parents=True)
def decode(path):
    text=path.read_text()
    blocks=re.findall(r'--- Optimized code ---(.*?)--- End code ---',text,re.S)
    assert blocks,path
    block=blocks[-1]
    assert 'kind = TURBOFAN_JS' in block
    size=int(re.search(r'Instructions \(size = (\d+)',block)[1])
    name=re.search(r'^name = (\w+)',block,re.M)[1]
    body=block.split('Source positions:')[0].split('constant pool begin')[0]
    lines=[]
    counts=Counter()
    for offset,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',body,re.M):
        if 'constant pool' in asm:break
        if not asm.strip():break
        asm=asm.split(';;')[0].split('(addr')[0].strip()
        assert not re.search(r'(?<!#)0x[0-9a-f]{10,}|/Users|/private/',asm),asm
        assert int(offset,16)==4*len(lines),(path,offset)
        counts[asm.split()[0]]+=1
        lines.append(f'{offset:>4}  {word}  {asm}')
    assert lines
    (dest/(path.stem+'.txt')).write_text(f'{name}  TURBOFAN_JS  ARM64  {size} bytes reported by V8\nOffset  Encoding  Assembly (before constant pool)\n'+'\n'.join(lines)+'\n')
    return dict(name=name,blocks=len(blocks),size=size,listing=len(lines),
                **{k:counts[k] for k in ('ldrh','rev','lsr','sxtw','b.hs','b.lt','b.vs','tbnz')})
if '--cell-proof' in sys.argv:
    rows=[dict(node=v,mode=m,**decode(root/f'{m}-{v}.asm'))
          for v in (24,26) for m in ('cells','walk','short')]
    (dest/'instructions.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in rows))
    sys.exit()
rows=[]
for v in (24,26):
    for mode in 'separateLoop lowBits matchMask uintIndex tableMask tableOnly slotReturn arrayReturn earlyReturn dense little bias aligned double'.split():
        rows.append(dict(node=v,mode=mode,**decode(root/f'{mode}-{v}.asm')))
(dest/'instructions.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in rows))

returns=[]
for v in (24,26):
    for mode in ('arrayReturn','earlyReturn','slotReturn','tableMask'):
        text=(root/f'ret-{mode}-{v}.bc').read_text()
        ops=re.findall(r' @ +(\d+) : (?:[0-9a-f]{2} )+ +(\S+)',text)
        assert ops[-1][1]=='Return'
        returns.append(dict(node=v,mode=mode,ops={k:op for k,op in ops if int(k)>=424}))
(dest/'returns.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in returns))
