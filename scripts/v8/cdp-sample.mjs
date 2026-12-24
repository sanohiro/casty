// Four cheap probes can reject equality. A hit still requires an exact
// comparison against privately owned bytes. Never retain the ws view.
function payload(root,data,start,end) {
  const n=end-start;
  if(n<262144 || n>2097152) return data.toString('latin1',start,end);
  const a=data.readUInt32LE(start+128), b=data.readUInt32LE(start+(n>>>1));
  const c=data.readUInt32LE(end-128), d=data.readUInt32LE(end-4);
  const state=root._sample??={};
  const possible=n===state.length && a===state.a && b===state.b && c===state.c && d===state.d;
  if(possible && state.bytes){
    if(state.bytes.compare(data,start,end)===0) return state.text;
    // Repeated misses between sample positions should not copy a full
    // payload again on every frame. Back off after an exact mismatch.
    state.wait=16;
  }
  state.bytes=null;
  state.text=null;
  if(!possible){
    state.length=n;
    state.a=a; state.b=b; state.c=c; state.d=d;
    state.wait=0;
  }
  const text=data.toString('latin1',start,end);
  if(possible && !state.wait){
    state.bytes=Buffer.from(data.subarray(start,end));
    state.text=text;
  }else if(state.wait) state.wait--;
  return text;
}
