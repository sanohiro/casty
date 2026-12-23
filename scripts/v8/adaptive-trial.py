"""Compare the checked-out trial with the fixed kit. Run once per Node build."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
root = here.parents[1]
kit = root/'kit'
output = Path(sys.argv[1]).resolve()
output.mkdir()
order = json.loads((root/'docs/v8/data/cross/m1-predict-24/inputs.json').read_text())
names = dict(cycle2='cycleTwo', cycle3='cycleThree', cycle4='cycleFour')
with tempfile.TemporaryDirectory() as tmp:
    frames = Path(tmp)
    for key, (source, indices) in order.items():
        dest = frames/names.get(key,key)
        dest.mkdir()
        for i, index in enumerate(indices):
            (dest/f'{i}.png').symlink_to(kit/'cadence'/source/f'{index}.png')
    subprocess.run(['node', here/'x64-check.mjs', kit/'base', root], check=True)
    scenes = 'cycleTwo,cycleThree,cycleFour,switch,cadenceStill,cadenceFull'
    with (output/'worker.jsonl').open('w') as log:
        subprocess.run(['node', kit/'roundtrip.mjs', frames, kit/'base', kit/'reuseCrop', root],
                       env=dict(os.environ, SCENES=scenes, BATCH_FRAMES='24'), stdout=log, check=True)
    if '--worker-only' in sys.argv:
        sys.exit()
    for name, rounds, hz, flags in [('pixels',1,60,['--pixels','--lockstep']),
                                    ('paced',4,30,['--timeline','--parser-spans'])]:
        with (output/(name+'.jsonl')).open('w') as log:
            subprocess.run([sys.executable, '-B', here/'live.py', frames, str(rounds),
                            '--replay','--decode','--parser','--shm','--adaptive-crops',*flags],
                           env=dict(os.environ, HZ=str(hz), SCENES=scenes, REPEATS='1'), stdout=log, check=True)
