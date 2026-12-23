"""Test one older exact crop on two- and three-state recurrences."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from crop_cache import older_crop

kit = Path(__file__).resolve().parents[2] / 'kit'
out = Path(sys.argv[1]).resolve()
out.mkdir()
node = sys.argv[2] if len(sys.argv) > 2 else 'node'
with TemporaryDirectory() as tmp:
    lab = Path(tmp)
    shutil.copy(kit / 'package.json', lab)
    workers = [kit / 'base', kit / 'reuseCrop']
    predict = '--predict' in sys.argv
    for mode in ('two', 'predictTwo' if predict else 'largeOnly'):
        dest = lab / mode
        shutil.copytree(kit / 'reuseCrop', dest)
        path = dest / 'lib/png-patch.js'
        older_crop(path, mode)
        workers.append(dest)
    subprocess.run([node, Path(__file__).with_name('x64-check.mjs'), *workers], check=True)
    scenes = {}
    for states in (2, 3, 4):
        # Each six-frame group has one photo but six different marker positions.
        order = [1 + (i % states)*6 + (i // states)%6 for i in range(23)]
        scenes[f'cycle{states}'] = ('cadenceSlow', [0] + order)
    scenes['switch'] = ('cadenceSlow', scenes['cycle2'][1][:13] + scenes['cycle3'][1][13:])
    for name in ('cadenceStill', 'cadenceFull'):
        scenes[name] = (name, list(range(24)))
    inputs = lab / 'frames'
    for name, (source, order) in scenes.items():
        (inputs / name).mkdir(parents=True)
        for i, frame in enumerate(order):
            (inputs / name / f'{i}.png').symlink_to(kit / 'cadence' / source / f'{frame}.png')
    (out / 'inputs.json').write_text(json.dumps(scenes) + '\n')
    if '--long' in sys.argv:
        (inputs / 'cycle2').rename(inputs / 'cycleTwo')
        with (out / 'long.jsonl').open('w') as log:
            subprocess.run([sys.executable, Path(__file__).with_name('live.py'), inputs, '6',
                '--replay', '--decode', '--parser', '--shm', '--cycle-crops', '--timeline', '--parser-spans'],
                env=dict(os.environ, HZ='30', REPEATS='4', SCENES='cycleTwo'), stdout=log, check=True)
        sys.exit(0)
    if '--paced' in sys.argv:
        # replay.mjs interprets a numeric suffix as a frame period.
        for n, word in [(2, 'Two'), (3, 'Three'), (4, 'Four')]:
            (inputs / f'cycle{n}').rename(inputs / ('cycle' + word))
        for hz, rounds, flags in [(12, 1, ['--pixels']), (30, 6, ['--timeline', '--parser-spans'])]:
            with (out / f'replay{hz}.jsonl').open('w') as log:
                subprocess.run([sys.executable, Path(__file__).with_name('live.py'), inputs, str(rounds),
                    '--replay', '--decode', '--parser', '--shm', '--cycle-crops', *flags],
                    env=dict(os.environ, HZ=str(hz), REPEATS='1', SCENES='cycleTwo,cycleThree,switch,cadenceFull'),
                    stdout=log, check=True)
        sys.exit(0)
    target = 'predict.jsonl' if predict else 'cycles.jsonl'
    if predict:
        # Count retained payload after each frame separately from timed runs.
        for root in workers[2:]:
            path = root / 'lib/png-patch.js'
            src = path.read_text()
            src = src.replace('  const transfer =', '''  const stats = {held:older.reduce((n,c) => n + (c?.raw ? c.raw.length+c.png.length : 0),0), hits};
  hits = 0;
  const transfer =''').replace('{ patch, buffer:', '{ stats, patch, buffer:')
            src = 'let hits = 0;\n' + src.replace('return copyCrop(second.png);', 'hits++; return copyCrop(second.png);')
            (root / 'lib/counted.js').write_text(src)
        with (out / 'held.jsonl').open('w') as log:
            subprocess.run([node, Path(__file__).with_name('x64-held.mjs'), inputs, *workers[2:]],
                           stdout=log, check=True)
    with (out / target).open('w') as log:
        subprocess.run([node, 'roundtrip.mjs', inputs, *workers], cwd=kit, stdout=log,
                       env=dict(os.environ, SCENES=','.join(scenes), BATCH_FRAMES='24'), check=True)
