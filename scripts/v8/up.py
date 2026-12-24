"""Recreate the peer fixtures and compare two independent cell proofs."""
from pathlib import Path
import shutil,subprocess,sys
from evaluation import build

lab=Path(sys.argv[1])
rev='b77b0c07eb9961638437f34ae45bd2cd36475724'
source=subprocess.check_output(['git','show',rev+':scripts/v8/predict-counter.mjs'],text=True)
generator=source[source.index('const width='):source.index('function start(')]
(lab/'up-input.mjs').write_text("""import {mkdirSync,writeFileSync} from 'node:fs';
import {crc32,deflateSync} from 'node:zlib';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
"""+generator+"""
for(const name of Object.keys(scenes)) for(const filter of [0,2]){
  const path=resolve(process.argv[2],name+filter);
  mkdirSync(path,{recursive:true});
  for(let i=0;i<24;i++) writeFileSync(resolve(path,i+'.png'),encode(paint(name,i),filter));
}
""")
for variant in ('columns','rows'):
    work=lab/variant
    (work/'lib').mkdir(parents=True,exist_ok=True)
    shutil.copy('kit/base/lib/png-patch.js',work/'lib')
    (work/'package.json').write_text('{"type":"module"}')
    build(work,'evalDensity')
    path=work/'lib/continue.mjs'
    s=path.read_text()
    # Try only after the existing second checkpoint. At least 181
    # complete rows are needed for 11 distinct cell rows at 720p.
    old='        cells=lowerBound(left,right,w,h);'
    assert s.count(old)==1
    s=s.replace(old,old+'''
        if (cells<=1280 && Math.min(left.length,right.length)>=(h/4+1)*(3*w+1)
            && left[3*w+1]===2 && right[3*w+1]===2)
          cells=Math.max(cells,upBound(left,right,w,h));''')
    path.write_text(s+'\n'+Path(f'scripts/v8/up-{variant}.mjs').read_text())

# A first-line hint may schedule a proof but can never decide area.
work=lab/'upHint'
shutil.copytree(lab/'rows',work,dirs_exist_ok=True)
path=work/'lib/continue.mjs'
s=path.read_text()
start=s.index('        if (cells<=1280')
end=s.index('\n      }',start)
s=s[:start]+s[end:]
s=s.replace('      let cells=lowerBound(left,right,w,h);','''      let cells=lowerBound(left,right,w,h);
      const mid=1+3*w/2;
      const hint=cells<=1280 && left[3*w+1]===2 && right[3*w+1]===2 &&
        left[1]!==right[1] && left[mid]!==right[mid] && left[3*w-2]!==right[3*w-2];
      const enough=(h/4+1)*(3*w+1);
      if (hint && Math.min(left.length,right.length)>=enough)
        cells=Math.max(cells,upBound(left,right,w,h));''')
s=s.replace('        cells=lowerBound(left,right,w,h);','''        cells=lowerBound(left,right,w,h);
        if (hint && cells<=1280 && Math.min(left.length,right.length)>=enough)
          cells=Math.max(cells,upBound(left,right,w,h));''')
path.write_text(s)
