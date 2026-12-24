"""Apply a red-channel proof after a cheap width hint."""
from pathlib import Path
from evaluation import build as install

def build(work,mode,stats=False):
    assert mode in ('upHint','upBand')
    install(work,'evalDensity',stats)
    path=work/'lib/continue.mjs'
    s=path.read_text()
    hint='''      const mid=1+3*w/2;
      const hint=cells<=1280 && left[3*w+1]===2 && right[3*w+1]===2 &&
        left[1]!==right[1] && left[mid]!==right[mid] && left[3*w-2]!==right[3*w-2];'''
    if mode=='upBand':
        hint='''      // A toolbar can precede a full-width transition. A residual
      // mismatch can schedule a scan but never prove a changed pixel.
      const stride=3*w+1, mid=1+3*w/2;
      let hint=false;
      if (cells<=1280 && left[stride]===2 && right[stride]===2) {
        const end=Math.min(left.length,right.length,stride*96);
        for(let p=0;p+stride<=end;p+=stride){
          if(left[p+1]!==right[p+1] && left[p+mid]!==right[p+mid] &&
             left[p+stride-3]!==right[p+stride-3]) { hint=true; break; }
        }
      }'''
    for indent,keyword in [('      ','let '),('        ','')]:
        old=indent+keyword+'cells=lowerBound(left,right,w,h);'
        assert s.count(old)==1
        extra=hint+'\n      const enough=(h/4+1)*(3*w+1);\n' if keyword else ''
        s=s.replace(old,old+'\n'+extra+indent+'''if (hint && cells<=1280 && Math.min(left.length,right.length)>=enough)
          cells=Math.max(cells,upBound(left,right,w,h));''')
    path.write_text(s+'\n'+Path('scripts/v8/up-rows.mjs').read_text())
