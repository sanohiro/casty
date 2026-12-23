"""Control automatic unrolling and loop peeling without changing JavaScript."""
from pathlib import Path
import json,subprocess,sys,re
root=Path(sys.argv[1]).resolve()
dest=root/'cells/unroll'
dest.mkdir(exist_ok=True)
src=Path(__file__).with_name('cell-hot.mjs')
v=subprocess.check_output(['node','-p','process.versions.node.split(".")[0]'],text=True).strip()
flags=[[],['--no-turboshaft-loop-unrolling'],['--no-turbo-loop-peeling'],
       ['--no-turboshaft-loop-unrolling','--no-turbo-loop-peeling']]
args=[src,root/'frames',root/'cells/walk']
with (dest/f'code{v}.jsonl').open('w') as out:
    for i,config in enumerate(flags):
        log=subprocess.check_output(['node',*config,'--no-concurrent-recompilation','--print-opt-code',
            '--print-opt-code-filter=tooLarge',*args],text=True)
        blocks=re.findall(r'--- Optimized code ---(.*?)--- End code ---',log,re.S)
        block=blocks[-1]
        assert 'kind = TURBOFAN_JS' in block
        body=block.split('Source positions:')[0].split('constant pool begin')[0]
        listing=[]
        for off,word,asm in re.findall(r'^0x[0-9a-f]+ +([0-9a-f]+) +([0-9a-f]{8}) +(.+)$',body,re.M):
            asm=asm.split(';;')[0].split('(addr')[0].strip()
            if not asm:break
            assert not re.search(r'(?<!#)0x[0-9a-f]{10,}|/Users|/private/',asm)
            assert int(off,16)==4*len(listing)
            listing.append(f'{off:>4}  {word}  {asm}')
        ops=[line.split()[2] for line in listing]
        assert ops.count('ldrb')
        (dest/f'walk-{v}-{i}.txt').write_text('\n'.join(listing)+'\n')
        print(json.dumps(dict(config=i,flags=config,compiles=len(blocks),length=len(ops),
            loads=ops.count('ldrb'),bounds=ops.count('b.hs'),overflow=ops.count('b.vs'))),file=out)
with (dest/f'time{v}.jsonl').open('w') as out:
    for run in range(8):
        for j in range(4):
            i=(j+run)%4
            rows=list(map(json.loads,subprocess.check_output(['node',*flags[i],*args],text=True).splitlines()))
            print(json.dumps(dict(config=i,run=run+1,scenes={r['scene']:r['samples'][0] for r in rows})),file=out,flush=True)
