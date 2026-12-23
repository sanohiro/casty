"""Repair split animation events from the original last-equal-input clock."""
import json
import sys
from pathlib import Path

source,frames=map(Path,sys.argv[1:])
fixed=0
for line in source.read_text().splitlines():
    record=json.loads(line)
    sample=record['animation']
    events=sample['events']
    for i,event in enumerate(events):
        if 'return' not in event or 'post' in event:
            continue
        prev=events[i-1]
        assert i%2 and 'post' in prev and 'return' not in prev and 'sent' not in prev
        assert prev['post']<=event['arrival']<=event['return']<=event['sent']<=event['reply']
        assert event.get('prepare',event['reply'])>=event['reply']
        assert (frames/f'{i-1}.png').read_bytes()==(frames/f'{i}.png').read_bytes()
        pos=sum('reply' in e for e in events[:i])
        prev['originalClock']={'index':i,'ready':sample['ready'][pos],'lag':sample['lag'][pos]}
        for key in ('return','sent','reply','parser','parserWall'):
            prev[key]=event.pop(key)
        for key in ('lag','ready'):
            sample[key][pos]=round(sample[key][pos]+(event['arrival']-prev['arrival'])/1000,2)
        fixed+=1
    print(json.dumps(record))
print(f'Corrected {fixed} duplicate inputs',file=sys.stderr)
