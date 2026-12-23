// Differential tests with gaps, cancellation rows, sparse stripes and uneven grids.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const modes=['scalar','proof','guard','cells','byte','pair','walk','short'];
const versions=await Promise.all(modes.map(async name=>{
  const file=resolve(process.argv[2],name,'lib/png-patch.js');
  const code=readFileSync(file,'utf8').split("parentPort.on('message'")[0];
  const body=code.replace('function crop(', 'function crop(){return Buffer.alloc(1)}\nfunction unused(');
  const exports=name==='scalar'?'compare':'compare,tooLarge';
  return import('data:text/javascript;base64,'+Buffer.from(body+'export {'+exports+'}').toString('base64'));
}));
let state=117;
function pick(n){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return Math.floor(state*n/4294967296);
}
const hits=modes.map(()=>0);
let accepted=0,full=0;
const trials=12000;
for(let t=0;t<trials;t++){
  const cols=1+pick(49),rows=2+pick(49);
  const width=cols*(1+pick(6))+(t%9===0?1:0), height=rows*(1+pick(4))+(t%19===0?1:0);
  const stride=width*3+1;
  const make=()=>({pixels:Buffer.alloc(height*stride),filter:2,width,height,stride});
  const base=make(),frame=make(),p=frame.pixels;
  for(let y=0;y<height;y++)base.pixels[y*stride]=p[y*stride]=2;
  const n=1+pick(6);
  for(let i=0;i<n;i++){
    const x=pick(width),w=1+pick(width-x),start=pick(height),end=start+1+pick(height-start);
    const step=[1,2,3,5,9,17][pick(6)],dy=1+pick(4);
    const sum=Buffer.alloc(3*w);
    for(let y=start;y<end;y+=dy){
      const a=y*stride+1+3*x;
      for(let j=0;j<3*w;j+=step){
        const v=pick(255)+1;
        p[a+j]+=v;
        sum[j]+=v;
      }
    }
    if(end<height&&pick(4))for(let j=0;j<3*w;j++)p[end*stride+1+x*3+j]-=sum[j];
  }
  const local=!!pick(2),slow=!!pick(2);
  const args=[base,frame,cols,rows,local,Infinity,slow];
  const expected=versions[0].compare(...args);
  if(expected)accepted++;else full++;
  for(let k=1;k<versions.length;k++){
    assert.deepEqual(versions[k].compare(...args),expected,modes[k]+' trial '+t);
    const cw=width%cols?width:width/cols,ch=height%rows?height:height/rows;
    const cap=width*height*(!local?0.5:slow&&width%cols?0.375:0.25);
    if(ch!==height&&versions[k].tooLarge(frame,base.pixels,cw,ch,cap)){
      assert.equal(expected,undefined);
      hits[k]++;
    }
  }
}
console.log(JSON.stringify({trials,accepted,full,modes,hits}));
