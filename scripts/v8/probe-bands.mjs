// Spend extra probes only when the PNG size has nearly settled.
// A small video near the top can leave several islands near the end.
import {windowMatch} from './probe-window.mjs';

export function bands(a,b){
  let early=0,mid=0,late=0;
  for(let i=1;i<=15;i++){
    if(!windowMatch(a,b,i/4))continue;
    if(i<5)early++;
    else if(i<10)mid++;
    else late++;
  }
  return [early,mid,late];
}

export function edgeMatch(a,b,mode){
  if(Math.abs(a.length-b.length)>a.length*0.0006)return false;
  const [early,mid,late]=bands(a,b);
  if(mode==='many')return early+mid+late>=6;
  if(mode==='edge')return late>=3 && early===0 || early>=3 && mid>=1 || early+mid+late>=10;
  return late>=3 && early===0;
}
