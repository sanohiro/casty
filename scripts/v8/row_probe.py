"""Asynchronously inspect a pair of prefixes while the terminal shows a full PNG."""
from pathlib import Path
from shutil import copyfile

def install(kitty,mode,edit):
    copies=3 if mode in ('laneThree','laneDeep') else 1
    deeper=mode in ('laneLate','laneSmart','laneMiddle','laneRefine','laneSpread','laneView','laneBytes')
    chunks=4 if deeper else 2 if mode=='laneDeep' else 1
    size=4*((33+4108*chunks+2)//3)
    copyfile(Path(__file__).with_name('probe-rows.mjs'),kitty.with_name('probe-rows.mjs'))
    edit(kitty,('let waitSeed=0;', '''let waitSeed=0;
let laneEpoch=0, laneCount=0, laneReady=false, laneBusy=false;
function clearLane() {
  laneEpoch++;
  laneCount=0;
  laneReady=laneBusy=false;
}
function sampleLane(data) {
  if (laneBusy || laneCount>=COPIES) return false;
  laneBusy=true;
  laneCount++;
  globalThis.laneStats.pairs++;
  worker.postMessage({laneEpoch, prefixA:lastFrameData.slice(0,SIZE), prefixB:data.slice(0,SIZE)});
  return false;
}'''.replace('COPIES',str(copies)).replace('SIZE',str(size))),
        ('    if (localDepth(data)<2) {','''    if (laneReady) {
      laneReady=false;
      globalThis.laneStats.used++;
    } else if (localDepth(data)<2) {'''),
        ('      if (Math.abs(data.length-lastFrameData.length)>data.length*0.002) return false;\n      let hits=0;',
         '      if (Math.abs(data.length-lastFrameData.length)>data.length*0.002) return sampleLane(data);\n      let hits=0;'),
        ("if (hits<3 && !edgeMatch(data,lastFrameData,'align')) return false;",
         "if (hits<3 && !edgeMatch(data,lastFrameData,'align')) return sampleLane(data);"),
        ('  if (lastFrameData) waitSeed=0;', '  if (lastFrameData) { waitSeed=0; clearLane(); }'),
        ('        if (current !== worker) return;', '''        if (current !== worker) return;
        if (reply?.laneEpoch!==undefined) {
          if (laneEpoch===reply.laneEpoch) {
            laneBusy=false;
            laneReady=reply.hint;
          }
          return;
        }'''),
        ('  waitSeed = rapidFrames = retryAfter', '  clearLane(); waitSeed = rapidFrames = retryAfter'),
        ('    waitSeed = retryAfter = backoff', '    clearLane(); waitSeed = retryAfter = backoff'))
    edit(kitty.with_name('png-patch.js'),
        ("parentPort.on('message', ({ seed, data,", """import {leading,topSpan,lane} from './probe-rows.mjs';
parentPort.on('message', ({ seed, data, laneEpoch, prefixA, prefixB,"""),
        ('  if (close) return parentPort.close();','''  if (close) return parentPort.close();
  if (laneEpoch!==undefined) {
    const span=topSpan(leading(prefixA,CHUNKS),leading(prefixB,CHUNKS));
    return parentPort.postMessage({laneEpoch,hint:lane(span)});
  }'''.replace('CHUNKS',str(chunks))))
    if deeper:
        worker=kitty.with_name('png-patch.js')
        edit(worker, ('import {leading,topSpan,lane}', 'import {leading,topSpan,late}'),
             ('hint:lane(span)', 'hint:late(span)'))
        if mode in ('laneSmart','laneMiddle','laneRefine','laneSpread','laneView','laneBytes'):
            # Expand a deeper prefix only if both short ones have complete
            # matching rows. Recheck all bounds on the larger prefixes.
            edit(worker, ('    const span=topSpan(leading(prefixA,4),leading(prefixB,4));',
                '''    let span=topSpan(leading(prefixA,1),leading(prefixB,1));
    if (span && !span.changed) {
      span=topSpan(leading(prefixA,4),leading(prefixB,4));
      return parentPort.postMessage({laneEpoch,hint:late(span),extra:true});
    }'''))
            edit(kitty, ('            laneBusy=false;', '''            if (reply.extra) globalThis.laneStats.extra=(globalThis.laneStats.extra||0)+1;
            laneBusy=false;'''))
    if deeper or mode in ('laneNow','laneLimit'):
        # Keep the current frame in the same slot used by an exact comparison.
        # The reply or deadline releases the slot. A stale hint is never a crop.
        edit(kitty,('function clearLane() {','''let laneWaiting=false, laneTimer;
function resumeLane() {
  if (!laneWaiting) return;
  const frame=comparing;
  laneWaiting=false;
  clearTimeout(laneTimer);
  comparing=null;
  if (!frame) return;
  if (blocked()) {
    if (pendingFrame===null) deferFrame(frame);
    return;
  }
  if (laneReady) {
    globalThis.laneStats.used++;
    clearLane();
    waitSeed=0;
    comparing=frame;
    try {
      compareFrame(frame,true);
      seeded=true;
    } catch { comparisonFailed(); }
    return;
  }
  outputFrame(frame);
  sendPendingFrame();
}
function clearLane() {
  clearTimeout(laneTimer); laneWaiting=false;'''),
             ('  laneBusy=true;', '''  laneBusy=true;
  laneWaiting=true;
  comparing=data;
  comparisonStart=Date.now();
  DEADLINE'''.replace('DEADLINE','laneTimer=setTimeout(resumeLane,2);' if mode=='laneLimit' else '')),
             ('            laneReady=reply.hint;', '''            laneReady=reply.hint;
            resumeLane();'''),
             ('  if (eligible && worker && lastFrameData', '''  if (laneWaiting) return;
  if (eligible && worker && lastFrameData'''),
             ('function supersedeComparison() {', '''function supersedeComparison() {
  if (laneWaiting) {
    clearLane();
    comparing=pendingFrame=probe=null;
    pendingScroll=seeded=false;
    return;
  }'''),
             ('function stopComparison() {','function stopComparison() { clearLane();'))
    if mode in ('laneMiddle','laneRefine','laneSpread','laneView','laneBytes'):
        copyfile(Path(__file__).with_name('row-middle.mjs'),kitty.with_name('row-middle.mjs'))
        edit(kitty,('let laneWaiting=false, laneTimer;',"""import {enoughMiddle} from './row-middle.mjs';
let laneWaiting=false, laneTimer;"""),
             ('            laneReady=reply.hint;',"""            laneReady=reply.hint && (!reply.extra ||
              !!(comparing && lastFrameData && enoughMiddle(comparing,lastFrameData)));"""))
        if mode=='laneRefine':
            edit(kitty, ('import {enoughMiddle}', 'import {refineMiddle}'),
                 ('&& enoughMiddle(comparing','&& refineMiddle(comparing'))
        if mode=='laneSpread':
            edit(kitty, ('import {enoughMiddle}', 'import {spread}'),
                 ('&& enoughMiddle(comparing','&& spread(comparing'))
        if mode in ('laneView','laneBytes'):
            copyfile(Path(__file__).with_name('row-batch.mjs'),kitty.with_name('row-batch.mjs'))
            import sys
            if '--probe-jit' in sys.argv or '--lane-sparse' in sys.argv:
                edit(kitty.with_name('row-batch.mjs'),
                     ('export function viewSpread(a,b){', '''export function viewSpread(a,b){
  const start=performance.now();
  const hit=measureSpread(a,b);
  globalThis.laneStats.scans??=[];
  globalThis.laneStats.scans.push([hit,(performance.now()-start)*1000]);
  return hit;
}
function measureSpread(a,b){'''))
            edit(kitty, ("import {enoughMiddle} from './row-middle.mjs';",
                         "import {viewSpread} from './row-batch.mjs';"),
                 ('&& enoughMiddle(comparing','&& viewSpread(comparing'))
            if mode=='laneBytes':
                edit(kitty.with_name('row-batch.mjs'),
                     ('for(let bits=viewWindow(a,b,i);','for(let bits=skipWindow(a,b,i);'))
        if mode=='laneSpread':
            import sys
            if '--lane-sparse' in sys.argv:
                edit(kitty.with_name('row-middle.mjs'),
                     ('export function spread(a,b){', '''export function spread(a,b){
  const start=performance.now();
  const hit=measureSpread(a,b);
  globalThis.laneStats.scans??=[];
  globalThis.laneStats.scans.push([hit,(performance.now()-start)*1000]);
  return hit;
}
function measureSpread(a,b){'''))
