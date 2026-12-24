"""Use the same proof and checkpoint policy in isolated and paced runs."""
from up_band import build as band

def build(work,mode,stats=False):
    assert mode=='upChannel'
    band(work,'upBand',stats)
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
