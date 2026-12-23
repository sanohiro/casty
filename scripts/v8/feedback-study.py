"""Rotate six independent processes per round. Keep traces out of timed runs."""
from pathlib import Path
import json,subprocess,sys,itertools
folder=Path(sys.argv[1])
folder.mkdir(parents=True,exist_ok=True)
script=Path(__file__).with_name('feedback-demo.mjs')
v=subprocess.check_output(['node','-p','process.versions.node.split(".")[0]'],text=True).strip()
cases=list(itertools.product(['first','advance','add'],['hit','mixed']))
for name,training in cases:
    with (folder/f'{name}-{training}{v}.log').open('w') as out:
        subprocess.run(['node','--no-concurrent-recompilation','--trace-deopt','--trace-opt',
            '--print-opt-code',f'--print-opt-code-filter={name}',
            '--print-bytecode',f'--print-bytecode-filter={name}',script,name,training],stdout=out,check=True)
with (folder/f'time{v}.jsonl').open('w') as out:
    for i in range(18):
        for j in range(6):
            name,training=cases[(i+j)%6]
            data=json.loads(subprocess.check_output(['node',script,name,training]))
            print(json.dumps(dict(run=i+1,**data)),file=out,flush=True)
