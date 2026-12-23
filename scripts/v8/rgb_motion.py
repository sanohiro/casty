"""Try skipping the difference calculation when full RGB still needs decoding."""
from pathlib import Path
from shutil import copyfile

def install(kitty,variant,edit):
    here=Path(__file__).parent
    copyfile(here/'window-native.mjs',kitty.with_name('probe-window.mjs'))
    copyfile(here/'probe-bands.mjs',kitty.with_name('probe-bands.mjs'))
    first=variant!='afterMotion'
    edit(kitty,('function compareFrame(data, local, moving) {',"""import {edgeMatch} from './probe-bands.mjs';
let fullRun=0;
const motionHeader=Buffer.allocUnsafe(24);
function broadMotion(data,previous) {
  if (!previous || data.length<256*1024 || motionHeader.write(data.slice(0,32),0,'base64')!==24)
    return false;
  const area=motionHeader.readUInt32BE(16)*motionHeader.readUInt32BE(20);
  if (data.length<area*0.85) return false;
  if (data.startsWith(previous.slice(131072,131104),131072)) return false;
  return !edgeMatch(data,previous,'many');
}
function compareFrame(data, local, moving) {"""),
         ('    seed: seeded ? undefined : lastFrameData,', '    seed: seeded || moving ? undefined : lastFrameData,'),
         ('      compareFrame(data, local, scrolled);', '''      const direct=local && rawLocal && !overlays.length && (START || fullRun>0) &&
        fullRun<6 && broadMotion(data,lastFrameData);
      fullRun=direct ? fullRun+1 : 0;
      compareFrame(data, local, scrolled || direct);'''.replace('START','!seeded' if first else 'false')),
         ('  const frame = comparing;\n  comparing = null;', '''  const frame = comparing;
  comparing = null;
  fullRun=patches || fullRun>=6 ? 0 : Math.max(1,fullRun);'''),
         ('  if (now - lastArrival >= 250) { grace = 0;', '  if (now - lastArrival >= 250) { fullRun=0; grace = 0;'),
         ('  grace = 0; fullSentAt', '  fullRun=0; grace = 0; fullSentAt'))
    if first:
        edit(kitty,('      current.postMessage({ seed: data });', '''      if (local && rawLocal) return;
      current.postMessage({ seed: data });'''))
