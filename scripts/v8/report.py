"""Summarize replay, profile or comparison JSONL without pooling different scenes."""
import json
import sys
from statistics import median

with open(sys.argv[1]) as source:
    rows = [json.loads(line) for line in source if line.strip()]
if not rows:
    sys.exit('No measurements yet')
if 'callbackTree' in rows[0]:
    print('mode samples idle gc callbackTree callbackSelf')
    for row in rows:
        print(*(row.get(k,0) for k in ('mode','samples','idle','gc','callbackTree','callbackSelf')))
elif 'values' in rows[0] and 'us' in rows[0]:
    print('scene prefix_bytes output_bytes active neutral similar repeated median_us')
    for row in rows:
        print(row['scene'],row['size'],*(median(column) for column in zip(*row['values'])),
              round(median(row['us']),2))
elif 'relaxed' in rows[0]:
    print('scene min_repeated max_repeated accepted relaxed max_ratio')
    for row in rows:
        print(row['scene'], min(row['counts']), max(row['counts']), row['accepted'],
              row['relaxed'], max(row['ratios']))
elif 'timings' in rows[0]:
    print('scene mode elapsed_ms node_ms parser_ms KiB_per_frame')
    for row in rows:
        if row.get('verified'):
            print(row['scene'], 'verified', row['verified'])
            continue
        for mode, t in row['timings'].items():
            print(row['scene'], mode, *(round(median(t[k]),2) for k in ('elapsed','cpu','receiver')),
                  round(t['bytes']/1024,1))
    if '--sum' in sys.argv and not rows[0].get('verified'):
        for mode in rows[0]['timings']:
            timings = [row['timings'][mode] for row in rows]
            print('equal-weight',mode,*(round(sum(median(t[k]) for t in timings),2)
                  for k in ('elapsed','cpu','receiver')),round(sum(t['bytes'] for t in timings)/1024,1))
elif 'decoder' in rows[0]:
    print('scene then plan decode_ms PNG_KiB')
    for row in rows:
        print(row['scene'], *(f"{mode} {median(data['ms']):.1f} {data['bytes']/1024:.1f}"
              for mode, data in row['decoder'].items()))
elif 'cases' in rows[0]:
    print('scene pairs median_us then hit counts at each sample point', rows[0]['points'])
    for row in rows:
        counts = [sum(col) for col in zip(*(pair['matches'] for pair in row['cases']))]
        print(row['scene'], len(row['cases']), round(median(row['us']), 2), *counts)
elif 'plans' in rows[0]:
    print('scene plan frames ms KiB incorrect')
    for row in rows:
        for plan, result in row['plans'].items():
            print(row['scene'], plan, len(result['ms']), round(median(result['ms']), 2),
                  round(median(result['bytes'])/1024, 2), result['wrong'])
elif 'stats' in rows[0]:
    print('scene kind crops then codec microseconds/crop and bytes relative to base')
    for row in rows:
        stats = row['stats']
        print(row['scene'], row['kind'], row['count'], *(f"{key} {median(s['us']):.1f} {s['bytes']/stats['base']['bytes']:.2f}x"
              for key, s in stats.items()))
elif 'resumed' in rows[0]:
    print('scene blocks resumed rows')
    for row in rows:
        print(*(row[k] for k in ('scene', 'blocks', 'resumed', 'rows')))
elif 'verified' in rows[0]:
    print('variant verified removed reused peak_bytes')
    for row in rows:
        print(*(row[k] for k in ('variant', 'verified', 'removed', 'reused', 'peak')))
elif 'variant' in rows[0]:
    scenes = sorted(rows[0].keys() - {'run', 'variant'})
    example = rows[0][scenes[0]]
    if 'ready' in example:
        for row in rows:
            for scene in scenes:
                data = row[scene]
                ready = sorted(data['ready'])
                data['p50'] = median(ready)
                data['p95'] = ready[(len(ready)*95-1)//100]
                if 'input' in data:
                    if 'capture' in data:
                        data['capture50'] = median(data['capture'])
                    data['input50'] = median(data['input'])
                    data['inputMax'] = max(data['input'])
                if 'ticks' in data:
                    for name,percent in (('sync',95),('ticks',99)):
                        ordered = sorted(data[name])
                        data[name+str(percent)] = ordered[(len(ordered)*percent-1)//100]
                        data[name+'Max'] = ordered[-1]
                    data['sync50'] = median(data['sync'])
                data['sumCPU'] = data['cpuMs']+data['decodeMs']
    fields = {'frames':1, 'capture50':1, 'input50':1, 'inputMax':1, 'sync50':1, 'sync95':1, 'syncMax':1, 'ticks99':1, 'ticksMax':1, 'outputs': 1, 'aborts':1, 'patches': 1, 'first': 1, 'inflates': 1, 'inflateUs': .001,
              'cpuMs': 1, 'bytes': .75 / 1024, 'reused': 1, 'peak': 2**-20,
              'heapChange':2**-20, 'logical': 2**-20, 'released': 2**-20, 'decodeMs':1, 'sumCPU':1, 'p50':1, 'p95':1}
    labels = {'inflateUs': 'inflate_ms', 'bytes': 'payload_KiB', 'peak': 'peak_MiB',
              'heapChange':'heap_delta_MiB', 'logical': 'logical_MiB', 'released': 'released_MiB'}
    keys = [key for key in fields if key in example]
    print('scene variant runs', *(labels.get(key, key) for key in keys))
    for name in scenes:
        for variant in dict.fromkeys(row['variant'] for row in rows):
            runs = [row[name] for row in rows if row['variant'] == variant]
            print(name, variant, len(runs),
                  *(round(median(run[k] for run in runs) * fields[k], 2) for k in keys))
elif 'inflate' in rows[0]:
    groups = ['inflate', 'compare', 'deflate', 'idle', 'other']
    if any('index' in r or 'restart' in r for r in rows):
        groups.extend(['index', 'restart'])
    if any('checksumSelf' in r for r in rows):
        groups.append('checksumSelf')
    print('scene samples', *(k+'%' for k in groups))
    for row in rows:
        print(row['scene'], row['samples'], *(round(100 * row.get(k, 0) / row['samples'], 1)
              for k in groups))
else:
    unit = rows[0].get('unit','ms')
    print(f'scene baseline_{unit} then each candidate {unit}, % saved, faster batches, median paired % saved')
    for row in rows:
        base, *candidates = row['samples']
        print(row['scene'], round(median(base), 4), end='')
        for samples in candidates:
            diff = 100 * (1 - median(samples) / median(base)) if median(base) else float("nan")
            assert len(base) == len(samples)
            wins = sum(b < a for a, b in zip(base, samples))
            ratios = [100*(1-b/a) for a,b in zip(base,samples) if a]
            paired = median(ratios) if ratios else float('nan')
            print(f' | {median(samples):.4f} {diff:+.1f}% {wins}/{len(base)} paired {paired:+.1f}%', end='')
        print()
