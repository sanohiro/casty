// This heuristic may only request the original full image. Matching
// or missing bytes must never be used to construct a partial update.
import {nearby} from './phase.mjs';

export function isBroad(seed,data){
  const n=typeof seed==='string' ? Buffer.byteLength(seed,'base64') : seed.length;
  if(n<262144 || data.length<262144 || Math.abs(n-data.length)<=8192) return false;
  const png=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  const first=typeof seed==='string' ? Buffer.from(seed.slice(0,5464),'base64') : seed;
  if(!png.compare(first,0,4096,0,4096)) return false;
  // Anchor on distance to the end so a larger first panel does not
  // hide unchanged material below it. Round only the Base64 read offset.
  for(const distance of [32768,98304]){
    const at=Math.floor((n-distance)/3)*3;
    if(nearby(seed,png,at,png.length-distance)) return false;
  }
  return true;
}
