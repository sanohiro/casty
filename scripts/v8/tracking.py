"""Aggregate main-isolate V8 samples from the separate tracking profile runs."""
from collections import Counter
from pathlib import Path
import json
import sys

directory = Path(sys.argv[1])
for variant in ['base','fullrgb']:
    for i in range(2):
        profile = json.loads((directory/f'{variant}-{i}.cpuprofile').read_text())
        nodes = {node['id']:node for node in profile['nodes']}
        parents = {child:key for key,node in nodes.items() for child in node.get('children',[])}
        counts = Counter()
        for ident in profile['samples']:
            current = ident
            while current:
                frame = nodes[current]['callFrame']
                if frame['functionName']=='onFrame' and frame['url'].endswith('/stream.mjs'):
                    counts['callbackTree'] += 1
                    break
                current = parents.get(current)
            frame = nodes[ident]['callFrame']
            name = frame['functionName']
            if name == '(garbage collector)':
                counts['gc'] += 1
            if name == '(idle)':
                counts['idle'] += 1
            if name == 'onFrame' and frame['url'].endswith('/stream.mjs'):
                counts['callbackSelf'] += 1
            if name in ('set','get','MapPrototypeSet','MapPrototypeGet') and current:
                counts['map'] += 1
        print(json.dumps(dict(mode=variant+('-lean' if i else ''), samples=len(profile['samples']),
                              **counts)))
