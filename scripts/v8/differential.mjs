// Load the synchronous algorithms from the two trusted checkouts.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
async function load(repo,proposed=false){
 const src=readFileSync(repo+'/lib/png-patch.js','utf8').split("parentPort.on('message'")[0];
 const extra=proposed && src.includes('function denseCenter(') ? ',denseCenter' : '';
 return import('data:text/javascript;base64,'+Buffer.from(src+'export {compare'+extra+'}').toString('base64'));
}
const a=await load(process.argv[2] || '../casty'),b=await load(process.argv[3] || 'proposed',true);
let n=374765;function next(max){n=(Math.imul(n,1664525)+1013904223)>>>0;return Math.floor(n*max/4294967296)}
const counts={cases:0,early:0,patch:0,full:0,identical:0};
for(let k=0;k<10000;k++){
 const h=1+next(8),w=1+next(8),cols=2+next(28),rows=2+next(28);
 const width=w*cols+(k%21===3?1:0),height=h*rows+(k%21===4?1:0),stride=3*width+1;
 const old=Buffer.alloc(stride*height),pixels=Buffer.alloc(stride*height);
 const local=k%17!==5, filter=k%19===7?0:2, slowFull=k%2===1;
 const param={width,height,stride,filter};
 for(let y=0;y<height;y++)old[y*stride]=pixels[y*stride]=filter;
 const add=(i,j,d,c=0)=>pixels[j*stride+1+i*3+c]+=d;
 const x=width>>2,y=height>>2,last=height-y,far=width-x;
 if(x&&y&&k%3!==0){
   // Interleave cancellation and adjacent witnesses. The final point may
   // be the only change on a cell boundary.
   for(let i=0;i<=4;i++){
     if(k%7===0&&i===k%5)continue;
     const xx=x+Math.floor((far-x)*i/4),c=next(3);
     add(xx,y,1,c);if(k%3===1)add(xx,y+1,-1,c);
   }
   for(let j=y+2*h;j<last;j+=2*h){
     if(k%11===0&&next(5)===0)continue;
     add(width>>1,j,1);if(k%3===1)add(width>>1,j+1,-1);
   }
   add(width>>1,last,-1);
 }
 const amount=next(k%4===0?6:40);
 for(let i=0;i<amount;i++){
   const xx=next(width),yy=next(height),d=1+next(250),c=next(3);
   add(xx,yy,d,c);if(yy<height-1&&next(2)===0)add(xx,yy+1,-d,c);
 }
 const check=m=>m.compare({...param,pixels:old},{...param,pixels},cols,rows,local,Infinity,slowFull);
 const expected=check(a),actual=check(b);
 assert.deepEqual(actual,expected,'case '+JSON.stringify({k,width,height,rows,cols,filter,local}));
 counts.cases++;if(expected==null)counts.full++;else if(expected.length===0)counts.identical++;else counts.patch++;
 if(b.denseCenter && filter===2 && local && width%cols===0 && height%rows===0 && b.denseCenter(old,pixels,width,height,stride,h)){
   counts.early++;
   assert.equal(expected,undefined);
 }
}
console.log(counts);
