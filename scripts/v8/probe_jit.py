"""Keep only named compiler events and decision counters from a trace run."""
import json
import re

def extract(text,run):
    events=[]
    for line in text.splitlines():
        if not ('row-batch.mjs' in line or 'scanView' in line):continue
        fn=re.search(r'JSFunction (scanView|skipMask|viewWindow|viewSpread|measureSpread)\b',line)
        if not fn:continue
        tier=re.search(r'(MAGLEV|TURBOFAN_JS)',line)
        if 'completed compiling' in line or 'completed optimizing' in line:
            events.append([fn[1],tier[1] if tier else 'unknown',' OSR' in line])
        if 'bailout' in line:events.append([fn[1],'bailout',False])
    result=json.JSONDecoder().raw_decode(text[text.index('{"ridgeBand":'):])[0]
    return dict(run=run,events=events,scenes={k:v['laneStats'] for k,v in result.items()})
