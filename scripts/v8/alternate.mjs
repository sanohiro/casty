// An alternate is only an inflate dictionary. It never owns a placement.
// Select using cheap hints, then let deferred() verify every byte used.
const slots=ALTERNATE_COUNT;
const budget=20*1024*1024;
const gate=128*1024;
function reference(base,stream,size) {
  if (!slots || !base?.compressed || base.pixels.length!==size ||
      stream.length<gate || size*2+stream.length+2>budget) return base;
  const family=base.family??={items:[],recent:[],reserved:0};
  const matches=b=>b.length>=gate && b.readUInt32LE(gate-4)===stream.readUInt32LE(gate-4)
    && !b.compare(stream,0,gate,0,gate);
  if(matches(base.compressed)) return base;
  const index=family.items.findIndex(p=>matches(p.compressed));
  if(index>=0){
    const [item]=family.items.splice(index,1);
    family.items.unshift(item);
    return item;
  }
  const hint=stream.readUInt32LE(gate-4);
  const repeated=family.recent.includes(hint);
  family.recent.push(hint);
  if(family.recent.length>8) family.recent.shift();
  if (!repeated && !EAGER_COPY) return base;
  return {candidate:Buffer.from(stream)};
}

function remember(base,frame) {
  const {family}=base;
  const compressed=frame.reference.candidate;
  const reserve=2*frame.pixels.length+compressed.length+2;
  while(family.items.length>=slots || family.reserved+reserve>budget)
    family.reserved-=family.items.pop().reserve;
  family.items.unshift({pixels:frame.pixels,compressed,reserve,known:0,
    limit:0,advance:0,blocks:null,spare:null});
  family.reserved+=reserve;
}
