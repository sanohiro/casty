"""Add local-only retry policies to the temporary frame sender."""
from pathlib import Path
from shutil import copyfile

def install(root, variant, edit):
    lib = root/'lib'
    copyfile(Path(__file__).with_name('motion-probe.mjs'), lib/'motion-probe.mjs')
    condition = 'true' if variant == 'quiet' else '''(matchBits(lastFrameData, data, .35) ||
        matchBits(lastFrameData, data, .5) || matchBits(lastFrameData, data, .2))'''
    edit(lib/'kitty.js',
         ('function comparisonDue(data, now) {', '''import { matchBits } from './motion-probe.mjs';
function comparisonDue(data, now) {
  if (probe?.local && worker && !overlays.length && !unanswered && now < retryAfter) {
    const quiet = Math.abs(data.length-lastFrameData.length) < data.length / 4000;
    probe.count = quiet ? probe.count+1 : 0;
    return probe.count >= 2 && '''+condition+''';
  }'''),
         ("    probe = !patches && transport === 'inline' && fullLatency >= 30 ? {",
          """    const watch = !patches && transport === 'file' && fullLatency >= 5 &&
      !unanswered && frame.length >= 256*1024;
    if (watch) retryAfter = now + Math.max(1500,backoff);
    probe = watch ? {local:true,count:0} : !patches && transport === 'inline' && fullLatency >= 30 ? {"""))
    if variant in ('cold', 'delayed', 'warm'):
        # Defer the first seed on large local PNGs. Never infer pixel equality.
        limit = '750' if variant == 'delayed' else '1500'
        edit(lib/'kitty.js',
             ('function comparisonDue(data, now) {', '''let firstLarge = 0, quietFrames = 0;
function shouldStart(data, now) {
  if (transport !== 'file' || worker || data.length < 768*1024) return true;
  if (!lastFrameData || !firstLarge || rapidFrames === 0) {
    firstLarge = now;
    quietFrames = 0;
    return false;
  }
  if (now-firstLarge >= '''+limit+''') return true;
  const quiet = Math.abs(data.length-lastFrameData.length) < data.length/4000;
  quietFrames = quiet ? quietFrames+1 : 0;
  if (!quiet) return false;
  return matchBits(lastFrameData,data,.35) || matchBits(lastFrameData,data,.5) ||
    matchBits(lastFrameData,data,.2) || quietFrames >= 4;
}
function comparisonDue(data, now) {'''),
             ("data.startsWith('iVBORw0KGgo') && comparisonDue(data, now);",
              "data.startsWith('iVBORw0KGgo') && shouldStart(data, now) && comparisonDue(data, now);"),
             ('  rapidFrames = retryAfter = backoff = costlyComparisons = 0;',
              '  firstLarge = quietFrames = 0;\n  rapidFrames = retryAfter = backoff = costlyComparisons = 0;'))

    if variant == 'warm':
        # Prepare the Worker but wait for evidence before inflating a seed.
        edit(lib/'kitty.js',
             ("transport !== 'file' || worker || data.length < 768*1024",
              "transport !== 'file' || seeded || retryAfter || data.length < 768*1024"),
             ('    quietFrames = 0;\n    return false;', '    quietFrames = 0;\n    return !worker;'),
             ('      current.postMessage({ seed: data });',
              "      if (transport === 'file' && data.length >= 768*1024) return;\n      current.postMessage({ seed: data });"))
