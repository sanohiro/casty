"""Capture one function compiled inside a real comparison Worker."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

lab=Path(sys.argv[1]).resolve()
version=subprocess.check_output(['node','-p','process.versions.node.split(".")[0]'],text=True).strip()
x64=subprocess.check_output(['node','-p','process.arch'],text=True).strip()=='x64'
focus=os.getenv('FRONT_FUNCTION')
assert focus in (None,'input','nearby','upBound')
out=lab/(f'code{version}' if not focus else f'code{version}-{focus}')
out.mkdir()
variants=['tight','byte'] if len(sys.argv)==2 else sys.argv[2:]
for variant in variants:
    target='lowerBound' if variant in ('step','word','wide','refine','density','evalDensity') else 'exceedsQuarter'
    target=focus or target
    for tier,flags in [('normal',[]),('early',['--no-maglev','--no-concurrent-recompilation',
                                              '--invocation-count-for-turbofan=100'])]:
        log=subprocess.check_output(['node',*flags,'--trace-opt','--trace-deopt','--print-opt-code',
            '--print-opt-code-filter='+target,'scripts/v8/front-worker.mjs',lab/'test',lab/variant],
            text=True,env=dict(os.environ,SCENES='wide2,wideLight2,quarter2,edges2,window2' if focus=='upBound' else 'allRows,after9,topOnly,after14,after36' if focus else 'pan,allRows,topOnly'))
        blocks=[]
        for obj in log.split('--- Optimized code ---')[1:]:
            if not re.search(r'^name = '+target+r'$',obj,re.M):
                continue
            body=obj.split('Source positions:')[0].split('constant pool begin')[0]
            # Keep the relative offsets and opcodes only. Absolute addresses
            # and object references vary with the process and are not evidence.
            ops=re.findall(r'^0x[0-9a-f]+\s+([0-9a-f]+)\s+[0-9a-f]{8}\s+(\w+)',body,re.M)
            if x64:
                # x64 instructions have variable-length encodings. Preserve
                # the disassembler's mnemonic, including width suffixes.
                ops=re.findall(r'^0x[0-9a-f]+\s+([0-9a-f]+)\s+[0-9a-f]+\s+((?:REX\.W\s+)?\w+)',body,re.M)
            assert ops
            blocks.append(dict(tier=re.search(r'kind = (\w+)',body)[1],
                               size=int(re.search(r'Instructions \(size = (\d+)',body)[1]),
                               loads=None if x64 else sum(op=='ldrb' for _,op in ops)))
            (out/f'{variant}-{tier}.txt').write_text(''.join(f'{i} {op}\n' for i,op in ops))
        trace=[line for line in log.splitlines() if target in line and line.startswith('[')]
        events=[re.sub('0x[0-9a-f]+','<address>',s.split(' - took')[0]) for s in trace]
        (out/f'{variant}-{tier}.json').write_text(json.dumps(dict(blocks=blocks,events=events),indent=2)+'\n')
