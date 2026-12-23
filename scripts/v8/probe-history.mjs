import {bands} from './probe-bands.mjs';

// Never retain a frame. The caller resets this history on gaps and cache resets.
let previousMany=false;
export function resetBandHistory(){
  previousMany=false;
}

export function edgeMatch(a,b){
  const previous=previousMany;
  previousMany=false;
  if(Math.abs(a.length-b.length)>a.length*0.0006)return false;
  const [early,mid,late]=bands(a,b);
  const total=early+mid+late;
  previousMany=total>=6;
  return (late>=3 && early===0) || (early>=3 && mid>=1) || total>=10 || (previous && previousMany);
}
