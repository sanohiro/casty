"""Summarize all expand compilations. Last emitted does not imply hottest."""
from pathlib import Path
import re,sys,json
for path in sorted(Path(sys.argv[1]).glob('code-*-*')):
    for block in path.read_text().split('--- Optimized code ---')[1:]:
        header=block.split('Instructions (size = ')
        if len(header)<2:continue
        body=header[1].split('Source positions:')[0]
        ops=re.findall(r'^0x\w+\s+\w+\s+[0-9a-f]{8}\s+((?:ldr|str)b? w\d+|and w\d+|eor w\d+|add w\d+)[^\n]*',body,re.M)
        print(json.dumps(dict(name=path.name,compiler=re.search(r'compiler = (\w+)',block)[1],
            size=int(body.split(')')[0]),ops=[op.split()[0] for op in ops])))
