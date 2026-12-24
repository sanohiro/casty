// Exercise the exact closure from the Worker on fresh uncached spans.
// Keep allocating rows and evicting entries in the normal prefix caller.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [file,mode]=process.argv.slice(2);
const src=readFileSync(file,'utf8');
const prefix=Function('const maxPatches=3;return '+src.slice(src.indexOf('function prefix('),src.indexOf('function crop(')))();
const stride=3841;
const pixels=Buffer.allocUnsafeSlow(720*stride);
let seed=7;
for(let i=0;i<pixels.length;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  pixels[i]=seed>>>24;
}
const base={pixels,stride};
if(mode==='check'){
  let count=0;
  for(const y of [0,1,2,3,4,5,31,255,719]){
    const touched=new Uint8Array(stride-1);
    for(const [a,b] of [[7,8],[9,12],[3,8],[10,19],[2,24],[3829,3840],[0,3840]]){
      const row=prefix(base,y,a,b);
      touched.fill(1,a,b);
      for(let j=0;j<row.length;j++){
        let sum=0;
        if(touched[j])for(let l=0;l<y;l++)sum+=pixels[l*stride+1+j];
        assert.equal(row[j],sum&255);
      }
      count++;
    }
  }
  console.log(count);
}else{
  let sink=0;
  for(const width of [48,384,1536]){
    const n=Math.ceil(60000000/(width*400));
    function run(k){
      for(let i=0;i<k;i++)sink+=prefix(base,360+(i%5)*20,24,24+width)[27];
    }
    run(Math.ceil(n/3));
    const start=performance.now(),usage=process.cpuUsage();
    run(n);
    console.log(JSON.stringify({width,n,wall:performance.now()-start,cpu:process.cpuUsage(usage),sink}));
  }
}
