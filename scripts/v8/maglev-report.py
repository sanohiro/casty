"""Save only the opening ARM64 search loop through the first table check."""
from pathlib import Path
import sys,re
root=Path(sys.argv[1])
dest=Path(sys.argv[2])
for v in (24,26):
    for method in ('bytes','view'):
        name='scan'+method.title()
        src=(root/f'mag-{method}{v}.log').read_text()
        blocks=[s for s in src.split(' - kind: MAGLEV') if f'name = {name}\n' in s]
        assert blocks
        block=blocks[-1].split('Source positions:')[0]
        lines=[]
        for off,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',block,re.M):
            pos=int(off,16)
            if pos>0x130:break
            assert pos==4*len(lines)
            op=asm.split(';;')[0].split('(addr')[0].strip()
            if '<JSFunction getUint16 ' in asm:op+='  ;; getUint16'
            assert not re.search(r'(?<!#)0x[0-9a-f]{10,}|/Users/',op)
            lines.append(f'{off:>4} {word} {op}')
        text='\n'.join(lines)+'\n'
        assert len(lines)==77
        if method=='view':assert 'getUint16' in text and ' blr ' in text
        print(v,method,[line for line in lines if re.search(r'getUint16| blr | orr | ldrb ',line)])
        (dest/f'mag{name}{v}.txt').write_text(text)
