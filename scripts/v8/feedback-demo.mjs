// Standalone: node --trace-deopt feedback-demo.mjs first hit
// Change hit to mixed, or first to advance. Use plain node for timing.
import assert from 'node:assert/strict';

function first(a) {
  for(let i=0;i<8;i++) if(a[i]) return i;
  return -1;
}

function advance(a) {
  for(let i=0;i<8;) {
    const at=i++;
    if(a[at]) return at;
  }
  return -1;
}

function add(a) {
  for(let i=0;i<8;i=i+1) if(a[i]) return i;
  return -1;
}

const [name='first',training='hit']=process.argv.slice(2);
const scan={first,advance,add}[name];
assert.ok(scan && ['hit','mixed'].includes(training));
const a=new Uint8Array(8);
a[0]=a[7]=1;
let sum=0;
for(let k=0;k<4;k++){
  a[0]=training==='mixed' && k%2 ? 0 : 1;
  sum+=scan(a);
}
assert.equal(sum,training==='mixed'?14:0);
a[0]=1;
sum=0;
for(let k=0;k<250000;k++) sum+=scan(a);
assert.equal(sum,0);
const now=process.hrtime.bigint;
function measure(){
  const t=now();
  const at=scan(a);
  return [at,Number(now()-t)];
}
// An independent warmup avoids specializing the timed caller on early hits.
function prime(){
  const t=now();
  const at=scan(a);
  return [at,Number(now()-t)];
}
const warm=process.env.FRESH_CALLER?prime:measure;
for(let k=0;k<1000;k++)warm();
a[0]=0;
const [at,firstLateNs]=measure();
assert.equal(at,7);
const [,secondLateNs]=measure();
const hot=[];
for(let r=-3;r<7;r++){
  let total=0;
  const t=now();
  for(let k=0;k<200000;k++){
    a[0]=k&1;
    total+=scan(a);
  }
  const ns=Number(now()-t);
  assert.equal(total,700000);
  if(r>=0)hot.push(ns/200000);
}
a[7]=a[0]=0;
assert.equal(scan(a),-1);
console.log(JSON.stringify({node:process.version,name,training,firstLateNs,secondLateNs,hot}));
