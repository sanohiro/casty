// Read each filter once. State belongs to a single synchronous scan.
// Do not add this count to lowerBound, which may cover the same cells.
const deltas=new Uint8Array(128);
export function upBound(left,right,w,h) {
  const stride=3*w+1, span=3*w/128, height=h/40;
  const end=Math.min(left.length,right.length,h*stride);
  let cells=0, next=0;
  deltas.fill(0);
  for(let pos=0;pos+stride<=end;pos+=stride){
    const filter=left[pos];
    if(filter!==right[pos] || (filter!==0 && filter!==2)) break;
    if(filter===0) deltas.fill(0);
    for(let i=0,x=pos+1;i<128;i++,x+=span)
      deltas[i]+=left[x]-right[x];
    if(pos===next){
      next+=height*stride;
      for(let i=0;i<128;i++) cells+=deltas[i]!==0;
      if(cells>1280) return cells;
    }
  }
  return cells;
}
