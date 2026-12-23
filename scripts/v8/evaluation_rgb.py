"""Isolate the format of full-frame comparison misses from crop selection."""
from whole_sender import install


def build(work, variant, edit):
    install(work,'fullrgb',edit)
    kitty=work/'lib/kitty.js'
    # Keep the production fast-link and cooldown policy. The only RGB
    # opportunity is a frame that already required a Worker comparison.
    edit(kitty,
         ('(!fast || rawLocal)', '!fast'),
         ('(rawLocal || comparisonDue(data, now))', 'comparisonDue(data, now)'),
         ('  const rawLocal = (transport', '  const rawLocal = !overlays.length && (transport'),
         ('data.length >= 256*1024 && data.length < 2*1024*1024;',
          'data.length >= 4*Math.ceil(262144/3) && data.length <= 4*Math.floor(2097152/3);'),
         ('function noteArrival(now) {', '''let previousPNG=0, lastPNG=0, period=0, streak=0, started=0, format=0;
function clearHistory(){
  previousPNG=lastPNG=streak=format=0;
}
function noteArrival(now) {
  period=now-lastArrival;
  if (period>=250) clearHistory();'''),
         ('  fullSentAt = fullLatency = lastArrival', '  clearHistory();\n  fullSentAt = fullLatency = lastArrival'),
         ('  if (!queued) noteArrival(now);','  if (!queued) noteArrival(now);\n  started=now;'),
         ('  if (!patches && !inFlight && unanswered < ACK_GIVE_UP) fullSentAt = Date.now();',
          '''  if (patches || data.length<4*Math.ceil(262144/3) || !data.startsWith('iVBORw0KGgo')) clearHistory();
  else format=full ? 2 : 1;
  if (!patches && !inFlight && unanswered < ACK_GIVE_UP) fullSentAt = Date.now();'''),
         ('      fullSentAt = 0;', '''      // Include Worker time in both format samples. Local output
      // allows one in-flight frame, so a reply identifies its format.
      const elapsed=Date.now()-started;
      if (format===1) {
        previousPNG=lastPNG;
        lastPNG=elapsed;
      } else if (format===2 && (++streak>=6 || elapsed>=(previousPNG+lastPNG)/2)) {
        clearHistory();
      }
      format=0;
      fullSentAt = 0;'''),
         ('      compareFrame(data, local);', '''      const trial=rawLocal && !format && period>0 &&
        (streak>0 || Math.min(previousPNG,lastPNG)>period/2);
      compareFrame(data, local, CHOICE);'''.replace('CHOICE',dict(rgbAlways='rawLocal',rgbAuto='trial',rgbDetect='false')[variant])),
         ('function compareFrame(data, local) {','function compareFrame(data, local, useRGB) {'),
         ('  const message = { data, local,','  const message = { data, local, useRGB,'),
         ('images: images.length, queuedBytes:', '''images: images.length,
    rgb: full ? 1 : 0, png: images.length-(full ? 1 : 0), pngCells:0, queuedBytes:'''))
    edit(work/'lib/png-patch.js',
         ('({ seed, data,','({ seed, data, useRGB,'),
         ('if (!patch && local && frame && data.buffer', 'if (useRGB && !patch && local && frame && data.buffer'))
