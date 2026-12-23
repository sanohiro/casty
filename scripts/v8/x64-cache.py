"""Isolate raw buffer rotation and retaining the deflate output on misses."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

kit = Path(__file__).resolve().parents[2] / 'kit'
out = Path(sys.argv[1]).resolve()
out.mkdir()
node = sys.argv[2] if len(sys.argv) > 2 else 'node'


def variant(src, rotate, body):
    def change(old, new):
        nonlocal src
        assert src.count(old) == 1, old
        src = src.replace(old, new)

    policy = '  const cache = slot >= 0 && size >= 16384 && size <= 256*1024;'
    change(policy + '\n', '')
    change('  if (!scratch || scratch.length < size)', policy + '''
  const old = cache ? recentCrops[slot] : undefined;
  if (!scratch || scratch.length < size)''')
    change('    const old = recentCrops[slot];\n', '')
    saved = 'copyCrop(raw)'
    if rotate:
        # The spare is independent of scratch, which also assembles IDAT chunks.
        change('const recentCrops = [];', 'const recentCrops = [];\nlet spare;')
        change('  const raw = scratch.subarray(0, size);', '''  if (cache && (!spare || spare.length < size)) spare = Buffer.allocUnsafeSlow(size);
  const raw = (cache ? spare : scratch).subarray(0, size);''')
        change('      recentCrops.length = 0;', '      recentCrops.length = 0;\n      spare = null;')
        saved = 'raw'
    if body:
        change('''  if (cache) {
    if (old?.width === width && old.raw?.equals(raw)) {
      return copyCrop(old.png);
    }
  }
  const body = deflateSync(raw, { level: 1 });''', '''  const hit = old?.width === width && old.raw.equals(raw);
  const body = hit ? old.body : deflateSync(raw, { level: 1 });''')
    gate = 'cache && !hit' if body else 'cache'
    payload = 'body' if body else 'png:copyCrop(png)'
    swap = '    spare = old?.raw;\n' if rotate else ''
    change('  if (cache) recentCrops[slot] = {width,raw:copyCrop(raw),png:copyCrop(png)};',
           f'  if ({gate}) {{\n{swap}    recentCrops[slot] = {{width,raw:{saved},{payload}}};\n  }}')
    return src


with TemporaryDirectory() as tmp:
    lab = Path(tmp)
    shutil.copy(kit / 'package.json', lab)
    modes = ['base', 'reuseCrop', 'rotate', 'body', 'both']
    workers = [kit / 'base', kit / 'reuseCrop']
    for mode in modes[2:]:
        dest = lab / mode
        shutil.copytree(kit / 'reuseCrop', dest)
        path = dest / 'lib/png-patch.js'
        path.write_text(variant(path.read_text(), mode != 'body', mode != 'rotate'))
        workers.append(dest)
    with (out / 'check.json').open('w') as log:
        subprocess.run([node, Path(__file__).with_name('x64-check.mjs'), *workers],
                       stdout=log, check=True)
    if '--check' in sys.argv:
        sys.exit(0)
    # A new photo every frame, then a stationary one, then motion again.
    # All frames, including the marker position, come from the frozen kit.
    scenes = ['cadenceStill', 'cadenceSlow', 'cadenceHalf', 'cadenceFull', 'transition']
    inputs = lab / 'frames'
    for scene in scenes:
        (inputs / scene).mkdir(parents=True)
        for i in range(24):
            source = scene
            if scene == 'transition':
                source = 'cadenceStill' if 8 <= i < 16 else 'cadenceFull'
            (inputs / scene / f'{i}.png').symlink_to(kit / 'cadence' / source / f'{i}.png')
    env = dict(os.environ, SCENES=','.join(scenes), BATCH_FRAMES='24')
    (out / 'modes.json').write_text(json.dumps(modes) + '\n')
    with (out / 'cache.jsonl').open('w') as log:
        subprocess.run([node, 'roundtrip.mjs', inputs, *workers], cwd=kit,
                       stdout=log, env=env, check=True)
