"""Reduce Node trace lines to comparable counts without addresses or local paths."""
from collections import Counter
import json
import re
import sys

events=Counter()
stage=''
for line in sys.stdin:
    if line.startswith('stage='):
        stage='-'+line.strip().split('=')[1]
    if 'bailout' not in line and 'completed optimizing' not in line:
        continue
    match=re.search(r'<JSFunction (\S+) <file:.*?/(base|skip|both|stable|objects|inPlace|checkedRows|interval|afterSum|splitLoop|bothLoop|wordMask|inlineMask|signShift|lowBits|matchMask|signedWord|signedBits|typedLength|tableMask|slotReturn|arrayReturn|earlyReturn|uintIndex|separateLoop|separateShape|separateState|familyBase|familyThree|sparseSeven|hintSeven)/lib/([\w.-]+)>',line)
    generated=re.search(r'<JSFunction ((?:scalar|grouped)\d+)\b',line)
    window=re.search(r'<JSFunction (\S+) <file:.*?/scripts/v8/(window-cost|probe-window)\.mjs>',line)
    if window:
        function,variant,module=window[1],'windows',window[2]+'.mjs'
    elif generated:
        function,variant,module=generated[1],'sum'+stage,'sum-loop.mjs'
    elif match:
        function,variant,module=match.groups()
    else:
        continue
    reason=re.search(r'reason: (.*?)\): begin',line)
    tier=re.search(r'(?:target |<Code )([A-Z_]+)',line)
    offset=re.search(r'bytecode offset (\d+)',line)
    events[variant,module,function,tier[1] if tier else '?',reason[1] if reason else
           ('optimized' if 'completed optimizing' in line else 'other'),int(offset[1]) if offset else -1]+=1
assert events
for (variant,module,function,tier,event,offset),count in sorted(events.items()):
    print(json.dumps(dict(variant=variant,module=module,function=function,tier=tier,event=event,offset=offset,count=count)))
