// Worker-only measurements. Do not hold a strong reference to a zlib store.
import {parentPort,workerData} from 'node:worker_threads';
import {PerformanceObserver} from 'node:perf_hooks';
import {setImmediate as tick} from 'node:timers/promises';
import assert from 'node:assert/strict';

const {port,path}=workerData;
const gc=[];
const observer=new PerformanceObserver(list=>{
  for (const entry of list.getEntries()) gc.push([entry.detail.kind,entry.duration]);
});
const stores=new WeakMap();
const stats={open:0,closed:0,skips:0,idat:0,seed:0,written:0,capacity:0,
  detached:0,prefixDetached:0,otherDetached:0,replies:[],gc};
globalThis.observe={...stats,output(chunk,stream) {
  const buffer=chunk.buffer;
  if (!stores.has(buffer)) {
    this.capacity+=buffer.byteLength;
    stores.set(buffer,stream);
  }
  this.written+=chunk.length;
}};
const transfer=ArrayBuffer.prototype.transfer;
ArrayBuffer.prototype.transfer=function(length) {
  const stream=stores.get(this);
  const bytes=this.byteLength;
  const result=transfer.call(this,length);
  if (stream) {
    observe.detached+=bytes;
    if (!stream.readableEnded) {
      assert.ok(stream.closed && stream.destroyed);
      observe.prefixDetached+=bytes;
    }
  } else observe.otherDetached+=bytes;
  return result;
};
function memory() {
  const {arrayBuffers,external,heapUsed,rss}=process.memoryUsage();
  return {arrayBuffers,external,heapUsed,rss};
}
const post=parentPort.postMessage.bind(parentPort);
parentPort.postMessage=(...args)=>{
  const result=post(...args);
  observe.replies.push(memory());
  return result;
};
await import(path);
observer.observe({entryTypes:['gc']});
observe.start=memory();
port.once('message',async()=>{
  await tick();
  await tick();
  observer.disconnect();
  assert.equal(observe.open,observe.closed);
  observe.end=memory();
  // A separate forced collection tests reachability, outside the GC sample.
  global.gc();
  await tick();
  observe.collected=memory();
  delete observe.output;
  port.postMessage(observe);
  port.close();
});
port.postMessage('ready');
