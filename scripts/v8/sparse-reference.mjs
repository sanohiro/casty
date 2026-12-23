// Keep the compressed key and one differing interval per alternate prefix.
// The current visible base supplies every other byte up to the checkpoint.
import {indexBlocks,resume} from './restart.mjs';
import {grouped} from './prefix-sum.mjs';

// Sampled keys only predict the indexing range. A learned point always
// retains its complete compressed prefix for future byte comparisons.
const hints=USE_HINTS, reuseSpare=REUSE_SPARE, step=SAMPLE_STEP;
function sampleKey(data) {
  const end=Math.min(cap,data.length);
  const samples=Buffer.allocUnsafeSlow(4*(1+Math.floor((end-gate)/step)));
  for(let i=0;i<samples.length;i+=4)
    samples.writeUInt32LE(data.readUInt32LE(gate-4+i*(step/4)),i);
  return samples;
}

const gate=128*1024, cap=512*1024, interval=128*1024;
function chooseReference(base,data,size) {
  // Undo the preceding alternate before any ordinary restart can see it.
  if(reuseSpare && base?.restore) {
    const {from,delta,point}=base.restore;
    base.pixels.copy(base.spare,from,from,from+delta.length);
    base.known=point.out;
    base.restore=null;
  }
  if(!base?.compressed || base.pixels.length!==size || data.length<gate) return;
  const key=data.readUInt32LE(gate-4);
  const matches=p=>p.length>=gate && p.readUInt32LE(gate-4)===key && !data.compare(p,0,gate,0,gate);
  if(matches(base.compressed)) return;
  const family=base.family??={items:[],reserved:0};
  const at=family.items.findIndex(p=>hints && !p.point ? p.prefix.readUInt32LE(0)===key : matches(p.prefix));
  if(at<0) {
    const prefix=hints ? sampleKey(data) : Buffer.from(data.subarray(0,cap));
    return {first:prefix};
  }
  const [item]=family.items.splice(at,1);
  family.items.unshift(item);
  if(item.point) {
    if (!item.prefix.equals(data.subarray(0,item.prefix.length))) return {};
    const {point,from,delta}=item;
    const pixels=base.spare??=Buffer.allocUnsafeSlow(size+2).subarray(0,size);
    // This spare no longer agrees with the visible base. Compare from row zero.
    const valid=reuseSpare ? base.known : 0;
    if(valid<point.out) base.pixels.copy(pixels,valid,valid,point.out);
    base.known=0;
    if(reuseSpare) base.restore=item;
    delta.copy(pixels,from);
    const tail=resume(data,pixels,point,size);
    if (tail.length!==size-point.out) throw Error('Unexpected alternate suffix');
    tail.copy(pixels,point.out);
    tail.buffer.transfer?.(0);
    globalThis.resumed?.(point.out);
    return {pixels};
  }
  if(item.failed || data.length>2*1024*1024) return {};
  return {item,stream:Buffer.from(data)};
}

function learnReference(base,frame) {
  const {first,item,stream}=frame.reference;
  const family=base.family;
  if(first) {
    if(family.items.length===REFERENCE_SLOTS) {
      const old=family.items.pop();
      family.reserved-=old.prefix.length+(old.delta?.length||0);
    }
    family.items.unshift({prefix:first});
    family.reserved+=first.length;
    return;
  }
  if(!item) return;
  const {pixels}=frame;
  item.failed=true;
  let limit=gate;
  if(hints) {
    for(let i=4;i<item.prefix.length && limit+step<=stream.length;i+=4) {
      if(item.prefix.readUInt32LE(i)!==stream.readUInt32LE(limit+step-4)) break;
      limit+=step;
    }
  } else {
    while(limit+4096<=Math.min(item.prefix.length,stream.length) &&
      !stream.compare(item.prefix,limit,limit+4096,limit,limit+4096)) limit+=4096;
  }
  const point=indexBlocks(stream,limit).findLast(p=>p.out>=pixels.length/5 && p.out<pixels.length &&
    (hints ? p.bit<=limit*8 : p.bit<=item.prefix.length*8 &&
      !stream.compare(item.prefix,0,Math.ceil(p.bit/8),0,Math.ceil(p.bit/8))));
  if(!point) return;
  let from=0,to=point.out;
  const old=base.pixels;
  while(from+4096<=to && !pixels.compare(old,from,from+4096,from,from+4096)) from+=4096;
  while(to-4096>=from && !pixels.compare(old,to-4096,to,to-4096,to)) to-=4096;
  if(to-from>interval) return;
  item.delta=Buffer.from(pixels.subarray(from,to));
  item.from=from;
  family.reserved+=item.delta.length-item.prefix.length;
  item.prefix=Buffer.from(stream.subarray(0,Math.ceil(point.bit/8)));
  family.reserved+=item.prefix.length;
  point.sum=grouped(pixels.subarray(0,point.out));
  item.point=point;
}
