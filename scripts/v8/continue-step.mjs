// The first 4 bytes of an interior scanline cover only part of a cell.
// A mismatch proves a changed cell. A match proves nothing, so it is safe
// to miss narrow changes as long as we only use this to reject a patch.
export function lowerBound(left,right) {
  const a=new DataView(left.buffer,left.byteOffset,left.length);
  const b=new DataView(right.buffer,right.byteOffset,right.length);
  let cells=0;
  const end=Math.min(left.length,right.length);
  for(let row=3841;row+3841<=end;row+=18*3841) {
    if(left[row]!==right[row] || (left[row]!==0 && left[row]!==2)) continue;
    for(let x=row+1;x<row+3841;x+=30) {
      if(a.getUint32(x,true)!==b.getUint32(x,true) && ++cells>1280) return cells;
    }
  }
  return cells;
}
