// Delay the copy until six consecutive equal-length inputs. Length is a
// filter only. Reuse requires all bytes to match. Disallow multiplexed
// sessions and release retained content on a miss, close or idle timeout.
function payload(root,data,start,end){
  const n=end-start;
  const state=root._streak??={length:0,count:0};
  if(state.bytes){
    if(n===state.length && state.bytes.compare(data,start,end)===0){
      state.timer.refresh();
      return state.text;
    }
    clearTimeout(state.timer);
    state.bytes=state.text=state.timer=null;
    state.count=0;
  }
  const text=data.toString('latin1',start,end);
  if(n<262144 || n>2097152){state.count=0;return text;}
  if(n!==state.length){state.length=n;state.count=0;}
  if(++state.count===6){
    state.bytes=Buffer.from(data.subarray(start,end));
    state.text=text;
    state.timer=setTimeout(()=>{
      state.bytes=state.text=state.timer=null;
      state.count=0;
    },250).unref();
  }
  return text;
}
