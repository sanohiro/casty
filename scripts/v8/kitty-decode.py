"""Run under kitty +runpy. Only local synthetic PNGs are read."""
from kitty.fast_data_types import load_png_data
from pathlib import Path
import json
import os
import time

for manifest in sorted(Path(os.environ['PNG_PLANS']).glob('*/manifest.json')):
    plans = json.loads(manifest.read_text())
    full = [Path(path).read_bytes() for path in plans.pop('full')]
    images = {'full':full}
    counts = {}
    for name, plan in plans.items():
        base, width, height = load_png_data(full[0])
        assert len(base) == width*height*4
        inputs = images[name] = [full[0]]
        counts[name] = 0
        for i, group in enumerate(plan,1):
            if group is None:
                inputs.append(full[i])
                base, _, _ = load_png_data(full[i])
                continue
            counts[name] += 1
            pixels = bytearray(base)
            for rect in group:
                png = Path(rect['path']).read_bytes()
                inputs.append(png)
                decoded, w, h = load_png_data(png)
                for row in range(h):
                    offset = ((rect['y']+row)*width+rect['x'])*4
                    pixels[offset:offset+4*w] = decoded[row*4*w:(row+1)*4*w]
            assert pixels == load_png_data(full[i])[0], (manifest.parent.name,name,i)
    keys = list(images)
    results = {k:dict(ms=[],count=len(v),bytes=sum(map(len,v)),patches=counts.get(k,0)) for k,v in images.items()}
    for run in range(10):
        pos = run%len(keys)
        for key in keys[pos:]+keys[:pos]:
            start = time.perf_counter_ns()
            for png in images[key]:
                load_png_data(png)
            ms = (time.perf_counter_ns()-start)/1e6
            if run>=2:
                results[key]['ms'].append(round(ms,3))
    print(json.dumps(dict(scene=manifest.parent.name, decoder=results)),flush=True)
