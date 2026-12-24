// An almost uniform byte histogram can still come from a repeating tile.
// This test can change compression only. Never infer pixel equality.
const bins=new Uint16Array(256);
const normal={level:1},store={level:0};
export function choose(raw,budget,strict){
  if(raw.length<65536 || raw.length*1.02+256>=budget) return normal;
  bins.fill(0);
  let collisions=0,same=0;
  // With uniform independent bytes, 1024 observations yield about 2046
  // equal pairs. Limit runs separately to reject flat fills quickly.
  for(let j=0;j<1024;j++){
    const i=Math.floor((j+0.5)*raw.length/1024);
    if(raw[i]===raw[i-3] && ++same>15) return normal;
    collisions+=bins[raw[i]]++;
    if(collisions>2250) return normal;
  }
  if(strict){
    // Original pixels from a texture atlas can repeat byte for byte.
    // Check nearby matches at dispersed locations before choosing store.
    for(let j=1;j<=16;j++){
      const i=Math.floor(j*raw.length/17);
      if(raw.subarray(Math.max(0,i-32768),i).includes(raw.subarray(i,i+8))) return normal;
    }
  }
  return store;
}
