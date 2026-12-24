// Up can preserve a color difference across many identical residuals.
// Follow one red sample per cell column. Only a nonzero reconstructed
// difference on the first scanline proves that the cell changed.
export function upBound(left,right,w,h) {
  const stride=3*w+1, span=3*w/128, height=h/40;
  const rows=Math.min(h,Math.floor(Math.min(left.length,right.length)/stride));
  let cells=0;
  for(let x=1;x<stride;x+=span){
    let delta=0;
    for(let y=0,pos=0;y<rows;y++,pos+=stride){
      const filter=left[pos];
      if(filter!==right[pos] || (filter!==0 && filter!==2)) break;
      if(filter===0) delta=0;
      delta=(delta+left[pos+x]-right[pos+x])&255;
      if(y%height===0 && delta && ++cells>1280) return cells;
    }
  }
  return cells;
}
