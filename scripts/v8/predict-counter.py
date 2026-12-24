"""Run only the PNG Workers. No Chrome, pacing, or sender-side backoff."""
from pathlib import Path
import subprocess
import sys
import tempfile
import reseed

def edit(path, *changes):
    text = path.read_text()
    for old, new in changes:
        assert text.count(old) == 1, old
        text = text.replace(old, new)
    path.write_text(text)

out = Path(sys.argv[1])
nodes = sys.argv[2:]
assert len(nodes) == 2
out.mkdir(parents=True)
base = 'b0774960215e2ded4a014acd49fe7033bfb70cd4'
assert subprocess.check_output(['git','show',base+':lib/png-patch.js']) == Path('kit/base/lib/png-patch.js').read_bytes()
with tempfile.TemporaryDirectory() as tmp:
    lab = Path(tmp)
    for mode, build in [('reseed',reseed.build), ('predict',reseed.predict)]:
        work = lab / mode
        work.mkdir()
        archive = subprocess.check_output(['git','archive',base,'lib','package.json'])
        subprocess.run(['tar','xf','-'], input=archive, cwd=work, check=True)
        build(work,edit)
        # Feed the existing route recorder without changing the Worker reply.
        edit(work/'lib/png-patch.js', ('import { parentPort }', 'import { parentPort, workerData }'))
        with (work/'lib/png-patch.js').open('a') as f:
            f.write('\nconst eventId=0;\nfunction record(id,type,start,value) { workerData[6]=Math.round(value*1000); }\n')
    for version,node in zip(['24','26'],nodes):
        script = [node, 'scripts/v8/predict-counter.mjs', str(lab)]
        with (out/f'pairs{version}.jsonl').open('w') as f:
            subprocess.run([*script,version,str(out)],stdout=f,check=True)
