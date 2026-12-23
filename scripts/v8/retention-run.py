"""Run each stage separately under one Node version."""
import json
import os
from pathlib import Path
import subprocess
import sys
from retention import build, root

lab = Path(sys.argv[1]).resolve()
stage = sys.argv[2]
v = subprocess.check_output(['node','-p','process.versions.node.split(".")[0]'],text=True).strip()
scripts = root/'scripts/v8'
frames = lab/'frames'
modes = ['view','four','memo','short','keyed','combined']
scenes = 'cadenceStill,cycleTwo,cycleThree,cycleFour,switch,cadenceFull'


def run(cmd, log=None, **env):
    if log:
        with (lab/log).open('x') as out:
            subprocess.run(cmd, cwd=root, env=dict(os.environ, **env), stdout=out, check=True)
    else:
        subprocess.run(cmd, cwd=root, env=dict(os.environ, **env), check=True)


if stage == 'prepare':
    lab.mkdir(exist_ok=True)
    names = dict(cycle2='cycleTwo',cycle3='cycleThree',cycle4='cycleFour')
    for key,(source,indices) in json.loads((root/'docs/v8/data/cross/m1-predict-24/inputs.json').read_text()).items():
        folder = frames/names.get(key,key)
        folder.mkdir(parents=True)
        for i,index in enumerate(indices):
            (folder/f'{i}.png').symlink_to(root/'kit/cadence'/source/f'{index}.png')
    for mode in [*modes, "gated"]:
        build(lab/mode,mode)
elif stage == 'worker':
    run(['node',scripts/'x64-check.mjs','kit/base',*[lab/m for m in modes]])
    for group, names in [('ret',modes[:3]),('keys',modes[3:])]:
        run(['node','kit/roundtrip.mjs',frames,'.',*[lab/m for m in names]],group+v+'.jsonl',
            SCENES=scenes,BATCH_FRAMES='24')
elif stage == 'shape':
    path = lab/f'shape{v}'
    build(path,'shape')
    run(['node','kit/roundtrip.mjs',frames,lab/'four',path],f'shape{v}.jsonl',
        SCENES=scenes,BATCH_FRAMES='24')
    run([sys.executable,'-B',scripts/'adaptive-code.py',lab/f'code{v}-shape',path])
elif stage == 'profile':
    for mode in ['adaptive','view','four','combined']:
        path = root if mode=='adaptive' else lab/mode
        run([sys.executable,'-B',scripts/'adaptive-code.py',lab/f'code{v}-{mode}',path])
        if mode != 'view':
            run(['node',scripts/'profile-scenes.mjs',frames,lab/f'cpu{v}-{mode}'],
                f'cpu{v}-{mode}.jsonl',PROFILE_WORKER=str(path/'lib/png-patch.js'),
                SCENES='cycleTwo,cycleThree,cycleFour,cadenceFull')
elif stage in ('live','capture'):
    cmd = [sys.executable,'-B',scripts/'live.py',frames,'1','--replay','--decode','--parser','--shm']
    if stage == 'capture':
        (lab/'wire').mkdir()
        run([*cmd,'--adaptive-crops','--pixels','--lockstep'],'capture.jsonl',HZ='60',CAPTURE_SHM=str(lab/'wire'))
        for n,log in enumerate(['parser.jsonl','load.jsonl']):
            run([sys.executable,'-B',scripts/'parser-sweep.py',lab/'wire',str(n)],log)
    else:
        run([*cmd,'--retention','--pixels','--lockstep'],f'pixels{v}.jsonl',HZ='60')
        cmd[4]='3'
        run([*cmd,'--retention','--timeline','--parser-spans'],f'live{v}.jsonl',HZ='30')
else:
    sys.exit('Choose prepare, worker, profile, shape, capture or live')
