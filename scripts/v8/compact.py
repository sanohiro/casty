"""Keep per-scene costs and input lag for cross-version rotations."""
import json
import sys

sys.dont_write_bytecode=True
from volume import volumes
from catchup import measure

for row in map(json.loads,sys.stdin):
    method=row.pop('variant')
    result=dict(run=row.pop('run'),variant=method)
    for name,scene in row.items():
        expected={'edgeLower':8,'edgeLong':7,'edgeTwin':6,'harborDual':14,'harborNorth':14}[name] if '--late-start' in sys.argv else 24
        assert ('--mixed-output' in sys.argv or not scene['rgbs']) and len(scene['events'])==expected
        volume=volumes(scene,1280,720,method)
        # An unchanged final input need not produce a reply. Do not invent
        # a latency or silently drop that input from the percentile.
        lag=measure(scene) if 'reply' in scene['events'][-1] else {}
        result[name]={k:scene[k] for k in ('outputs','patches','bytes','inflates','workerBytes',
            'pngCells','cpuMs','decodeMs','inflateUs','ready')}
        if '--prefix-area' in sys.argv:
            result[name]['partialCalls']=scene['hits']
        if '--mixed-output' in sys.argv:
            result[name].update({key:scene[key] for key in ('pngs','rgbs','hits','probes')})
        if 'laneStats' in scene:result[name]['laneStats']=scene['laneStats']
        result[name].update(volume=volume['total'],input50=lag.get('p50'),input95=lag.get('p95'))
    print(json.dumps(result,separators=(',',':')),flush=True)
