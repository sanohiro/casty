"""Match each area-test deopt to its bytecode in the same process."""
from pathlib import Path
import json,re,sys
root=Path(sys.argv[1])
for version in (24,26):
    for mode in ('cells','walk','short'):
        for prelude in ('hit','mixed'):
            log=(root/f'{mode}-{prelude}{version}.log').read_text()
            ops={int(off):op for off,op in re.findall(r' @ +(\d+) : (?:[a-f0-9]{2} )+ *(\S+)',log)}
            assert 'Return' in ops.values()
            events=[]
            for reason,off in re.findall(r'\[bailout .*?reason: ([^)]+)\).*?<JSFunction tooLarge .*?bytecode offset (\d+)',log):
                events.append(dict(reason=reason,offset=int(off),op=ops[int(off)]))
            compiles=[s for s in log.splitlines() if 'JSFunction tooLarge ' in s and 'TURBOFAN' in s and 'compiling method' in s]
            assert compiles
            print(json.dumps(dict(node=version,mode=mode,prelude=prelude,compiles=len(compiles),deopts=events)))
