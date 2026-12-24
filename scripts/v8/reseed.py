"""Let the sender provide the next seed on demand after a proven miss."""
from factor import build as factor

def build(work, edit):
    factor(work,'release',True)
    # No pool here. Clearing the sender's seeded bit also suppresses its
    # discard message, so drop scratch storage locally before replying.
    edit(work/'lib/png-patch.js',
         ('let patch, frame;', 'let patch, frame, reseed;'),
         ('pendingSeed = Buffer.from(data);','''// The sender still owns the full Base64 image. Cooldown usually
      // prevents a second comparison, so defer copying until demand.
      pendingSeed = scratch = deltas = zeros = null;
      reseed = true;'''),
         ('{ patch, buffer: data.buffer,','{ patch, reseed, buffer: data.buffer,'))
    edit(work/'lib/kitty.js',
         ('else if (reply?.buffer) compared(reply.patch, comparisonBuffer.subarray(0, reply.length));',
          '''else if (reply?.buffer) {
          // Only a live comparison may invalidate the seed. The next
          // eligible comparison supplies the last displayed full image.
          if (reply.reseed) seeded = false;
          compared(reply.patch, comparisonBuffer.subarray(0, reply.length));
        }'''))

def predict(work,edit):
    # This branch may waste bandwidth. It can only request the complete
    # original image, never omit a frame or generate a speculative crop.
    build(work,edit)
    edit(work/'lib/continue.mjs', ('  // The cheap probe only decides', '''  const length=typeof seed==='string' ? Buffer.byteLength(seed,'base64') : seed.length;
  if (length>=262144 && Math.abs(length-data.length)>16384) {
    const first=typeof seed==='string' ? Buffer.from(seed.slice(0,5464),'base64') : seed;
    if (first.compare(data,0,4096,0,4096)) return {skip:true,prediction:true};
  }
  // The cheap probe only decides'''))
    edit(work/'lib/png-patch.js',('ready.skip ? 2 : 1','ready.prediction ? 7 : ready.skip ? 2 : 1'))
