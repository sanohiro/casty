"""Retain relative ARM64 instructions, feedback offsets and separate process timings."""
from pathlib import Path
from statistics import median
import json,re,sys,shutil

root=Path(sys.argv[1])
dest=Path(sys.argv[2])
dest.mkdir(exist_ok=True,parents=True)
with (dest/'traces.jsonl').open('w') as out:
    for v in (24,26):
        file=root/f'time{v}.jsonl'
        rows=list(map(json.loads,file.read_text().splitlines()))
        assert len(rows)==108
        shutil.copyfile(file,dest/file.name)
        for name in ('first','advance','add'):
            for train in ('hit','mixed'):
                key=f'{name}-{train}{v}'
                log=(root/f'{key}.log').read_text()
                ops={int(off):op for off,op in re.findall(r' @ +(\d+) : (?:[a-f0-9]{2} )+ *(\S+)',log)}
                assert 'Return' in ops.values()
                callers=re.findall(r'\[bailout .*?reason: ([^)]+)\).*?<JSFunction measure ',log)
                events=[]
                for reason,off in re.findall(r'\[bailout .*?reason: ([^)]+)\).*?<JSFunction '+name+r' .*?bytecode offset (\d+)',log):
                    events.append(dict(reason=reason,offset=int(off),op=ops[int(off)]))
                listings=[]
                for block in re.findall(r'--- Optimized code ---(.*?)--- End code ---',log,re.S):
                    if not re.search(r'^name = '+name+'$',block,re.M):continue
                    if 'kind = TURBOFAN_JS' not in block:continue
                    body=block.split('Source positions:')[0].split('constant pool begin')[0]
                    lines=[]
                    for off,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',body,re.M):
                        asm=asm.split(';;')[0].split('(addr')[0].strip()
                        if not asm:break
                        assert not re.search(r'(?<!#)0x[0-9a-f]{10,}|/Users|/private/',asm),asm
                        assert int(off,16)==4*len(lines)
                        lines.append(f'{off:>4}  {word}  {asm}')
                    assert lines
                    path=dest/f'{key}-{len(listings)+1}.txt'
                    path.write_text('\n'.join(lines)+'\n')
                    listings.append(dict(file=path.name,instructions=len(lines),loads=sum(s.split()[2]=='ldrb' for s in lines)))
                assert listings,key
                print(json.dumps(dict(node=v,name=name,training=train,callers=callers,events=events,listings=listings)),file=out)
                cases=[r for r in rows if r['name']==name and r['training']==train]
                assert len(cases)==18
                print(key,[(e['op'],e['offset']) for e in events],[(r['instructions'],r['loads']) for r in listings],
                      *[median(r[k] for r in cases) for k in ('firstLateNs','secondLateNs')],
                      round(median(median(r['hot']) for r in cases),3))
