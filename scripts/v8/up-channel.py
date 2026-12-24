"""Keep the original checkpoint if one was planned. Follow one RGB channel."""
import sys,shutil,subprocess
from pathlib import Path
from up_band import build
lab=Path(sys.argv[1])
work=lab/'upChannel'
(work/'lib').mkdir(parents=True,exist_ok=True)
shutil.copy('kit/base/lib/png-patch.js',work/'lib')
(work/'package.json').write_text('{"type":"module"}')
build(work,'upBand')
path=work/'lib/continue.mjs'
s=path.read_text()
start=s.index('      let hint=false;')
end=s.index('      const enough=',start)
s=s[:start]+'''      let hint=0;
      if (cells<=1280 && left[stride]===2 && right[stride]===2) {
        const end=Math.min(left.length,right.length,stride*96);
        // The three matching channel offsets must come from one line.
        // Follow only that channel for the entire proof, including resets.
        scan: for(let p=0;p+stride<=end;p+=stride){
          for(let c=0;c<3;c++){
            if(left[p+1+c]!==right[p+1+c] && left[p+mid+c]!==right[p+mid+c] &&
               left[p+stride-3+c]!==right[p+stride-3+c]) {
              hint=c+1;
              break scan;
            }
          }
        }
      }
'''+s[end:]
s=s.replace('upBound(left,right,w,h)', 'upBound(left,right,w,h,hint)').replace('i=0,x=pos+1;', 'i=0,x=pos+hint;')
s=s.replace('          cells=Math.max(cells,upBound(left,right,w,h,hint));','''      {
        const n=upBound(left,right,w,h,hint);
        // Increasing a partial count can move the next test too early
        // and miss a later band. Preserve every planned checkpoint.
        if(n>1280 || cells<256) cells=Math.max(cells,n);
      }''',1)
assert s.count('upBound(left,right,w,h,hint)')==3 and 'x=pos+hint;' in s
path.write_text(s)
rev='f58224493bf168119f3e8890dcfd57a8827e9519'
review=subprocess.check_output(['git','show',rev+':scripts/v8/up-review.mjs'],text=True)
# Keep the independent reference and add a fifth Worker to the review.
assert "'upHint']" in review
review=review.replace("'upHint']", "'upHint','upChannel']")
review=review.replace("'green','mixed'","'green','blue','mixed'").replace("name==='green'?1:0","name==='green'?1:name==='blue'?2:0")
for src in ('rgb.mjs','up-rows.mjs','up-columns.mjs'):
    shutil.copy('scripts/v8/'+src,lab/src)
(lab/'channel-review.mjs').write_text(review)
