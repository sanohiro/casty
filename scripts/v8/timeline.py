"""Instrument only temporary checkouts for per-frame latency diagnosis."""

def instrument(work, edit):
    kitty = work/'lib/kitty.js'
    worker = work/'lib/png-patch.js'
    edit(kitty,
         ('  const message = { data, local,', "  const message = { data, local, eventId:globalThis.phase(data,'post'),"),
         ('  const frame = comparing;\n  comparing = null;',
          "  const frame = comparing; globalThis.phase(frame,'return');\n  comparing = null;"),
         ('function supersedeComparison() {', "function supersedeComparison() { globalThis.phase(comparing,'abort');"),
         ('function prepareFrame(data, scrolled, queued = false) {',
          "function prepareFrame(data, scrolled, queued = false) { globalThis.phase(data,'prepare');"))
    edit(worker,
         ("import { parentPort, workerData }", """import { PerformanceObserver } from 'node:perf_hooks';
new PerformanceObserver(list => {
  for (const e of list.getEntries()) record(-1,4,e.startTime,e.duration);
}).observe({entryTypes:['gc']});
function record(id,step,at=performance.now(),duration=0) {
  const pos=8+Atomics.add(workerData,6,1)*4;
  if (pos+4>workerData.length) throw Error('Worker timeline overflow');
  workerData.set([id,step,Math.round(at*1000),Math.round(duration*1000)],pos);
  Atomics.add(workerData,7,1);
}
import { parentPort, workerData }"""),
         ('({ seed, data,','({ eventId, seed, data,') if '({ seed, data,' in worker.read_text()
         else ('({ moving, seed, data,','({ eventId, moving, seed, data,'),
         ('  let patch, frame', '  if (data) record(eventId,0);\n  let patch, frame'),
         ('workerData[0]++; frame = decode', 'record(eventId,1); workerData[0]++; frame = decode'),
         ('    patch = frame ', '    record(eventId,2);\n    patch = frame '),
         ('  parentPort.postMessage(', '  record(eventId,3);\n  parentPort.postMessage('))
