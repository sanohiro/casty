// Offline upper bounds only. Both complete streams are inflated and indexed
// before checking whether a DEFLATE suffix could be reused at the same offset.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { inflateSync } from 'node:zlib';
import { fastIndex } from './fast-index.mjs';
import { unpackIDAT } from './restart.mjs';

function read(dir,scene,i) {
  const png=readFileSync(resolve(dir,scene,i+'.png'));
  const wire=unpackIDAT(png);
  const bytes=inflateSync(wire);
  const stride=png.readUInt32BE(16)*3+1;
  assert.equal(bytes.length,stride*png.readUInt32BE(20));
  const points=fastIndex(wire);
  return {wire,bytes,stride,points};
}
// Exclude stored blocks since they align their contents to a byte boundary.
// Compare through the last one bit, allowing only zero padding afterwards.
// This is a diagnostic for already inflated fixtures, never an equality gate.
function shifted(a,start,b,other) {
  function normalized({wire,points},from) {
    for (const {bit} of points) if (bit>=from) {
      const i=bit>>>3;
      if (!(((wire[i]|wire[i+1]<<8) >>> ((bit&7)+1))&3)) return;
    }
    const length=(wire.length-4)*8-from;
    const bytes=Buffer.alloc(Math.ceil(length/8));
    for (let i=0, j=from>>>3;i<bytes.length;i++,j++)
      bytes[i]=(wire[j]|wire[j+1]<<8) >>> (from&7);
    if (length&7) bytes[bytes.length-1]&=(1<<(length&7))-1;
    return bytes;
  }
  const da=(a.wire.length-4)*8-start,db=(b.wire.length-4)*8-other;
  if (Math.abs(da-db)>7) return false;
  const x=normalized(a,start),y=normalized(b,other);
  if (!x || !y) return false;
  const n=Math.min(x.length,y.length);
  return !x.compare(y,0,n,0,n) && !(x[n]||y[n]);
}
function match(a,b) {
  const n=a.bytes.length;
  assert.equal(n,b.bytes.length);
  let end=n;
  while (end>=a.stride && !a.bytes.compare(b.bytes,end-a.stride,end,end-a.stride,end)) end-=a.stride;
  const byOut=new Map(a.points.map(p=>[p.out,p.bit]));
  let dict=0,sameBit=0,exact=0,realigned=0;
  for (const {bit,out} of b.points) {
    if (out<end+32768 || out>=n || !byOut.has(out)) continue;
    dict=Math.max(dict,n-out);
    const other=byOut.get(out);
    if ((bit&7)!==(other&7)) {
      if (process.env.SHIFTED && !realigned && shifted(a,other,b,bit)) realigned=n-out;
      continue;
    }
    sameBit=Math.max(sameBit,n-out);
    const i=other>>>3,j=bit>>>3;
    if (a.wire.length-i!==b.wire.length-j) continue;
    if ((a.wire[i]^b.wire[j])>>>(bit&7)) continue;
    if (a.wire.compare(b.wire,j+1,b.wire.length-4,i+1,a.wire.length-4)) continue;
    exact=n-out;
    break;
  }
  const result=[n-end,dict,sameBit,exact];
  if (process.env.SHIFTED) result.push(realigned);
  return result;
}
for (const dir of process.argv.slice(2)) {
  for (const scene of readdirSync(dir).sort()) {
    if (scene==='profile') continue;
    const base=read(dir,scene,0);
    let prev=base;
    const fixed=[],adjacent=[];
    for(let i=1;i<24;i++) {
      const next=read(dir,scene,i);
      if (!base.wire.equals(next.wire)) fixed.push(match(base,next));
      if (!prev.wire.equals(next.wire)) adjacent.push(match(prev,next));
      prev=next;
    }
    console.log(JSON.stringify({dir:basename(dir),scene,size:base.bytes.length,fixed,adjacent}));
  }
}
