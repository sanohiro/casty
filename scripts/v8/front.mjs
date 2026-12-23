// Research only. A positive result sends the original PNG, never a guessed crop.
import { constants, inflateRawSync } from 'node:zlib';

export function front(png, limit, count) {
  // Chrome splits IDAT into 4096-byte chunks. Decline other encodings.
  // Cap both input and output so flat pages cannot force a full decode here.
  const n = limit / 4096;
  if (png.length < 33+n*4108 || png.readUInt32BE(24)!==0x08020000 || png[28]) return;
  const bytes = Buffer.allocUnsafe(limit);
  for (let i=0; i<n; i++) {
    const at = 33+i*4108;
    if (png.readUInt32BE(at)!==4096 || png.readUInt32BE(at+4)!==0x49444154) return;
    png.copy(bytes,i*4096,at+8,at+4104);
  }
  // Z_BLOCK on a wrapped stream stops at the two-byte zlib header.
  // Start with raw DEFLATE to stop at the first block or our input cap.
  const block = limit===65536;
  try {
    const pixels = inflateRawSync(bytes.subarray(2), {
      finishFlush:block ? constants.Z_BLOCK : constants.Z_SYNC_FLUSH,
      maxOutputLength:512*1024,chunkSize:512*1024+1,
    });
    count?.(pixels.length);
    return pixels;
  } catch {
    count?.(0);
  }
}

export function denseRows(a,b,stride,rows) {
  if (!a || !b || Math.min(a.length,b.length)<stride*rows) return false;
  // Sample five separated spans. A narrow vertical animation should fail
  // at least one test even when it reaches from top to bottom.
  for (const y of [0,rows-1]) {
    const start = y*stride+1;
    for (let i=0;i<=4;i++) {
      const p = start+Math.floor((stride-65)*i/4);
      if (!a.compare(b,p,p+64,p,p+64)) return false;
    }
  }
  return true;
}

// Only valid for the fixed 1280x720 RGB8 fixtures on a 128x40 local grid.
// A filtered byte in the SECOND row of a cell depends only on that cell.
// If the filters agree but a byte differs, at least one of the first two
// pixel rows differs. Never use a cell's first Up row as evidence.
export function exceedsQuarter(a,b) {
  const stride = 3841;
  let changed = 0;
  for (let y=1; y<Math.min(a.length,b.length)/stride-1; y+=18) {
    const row = y*stride;
    if (a[row]!==b[row] || (a[row]!==2 && a[row]!==0)) continue;
    for (let x=row+1; x<row+stride; x+=30) {
      if (a.compare(b,x,x+30,x,x+30) && ++changed>1280) return true;
    }
  }
  return false;
}

export function section(png, ratio, count) {
  // Inflate a bounded prefix of the zlib stream. IDAT boundaries have
  // no relation to rows. Ignore the trailing incomplete row in the proof.
  const n=Math.floor(ratio*png.length/4108);
  if (33+n*4108>png.length) return;
  const input=Buffer.allocUnsafe(n*4096);
  for (let i=0;i<n;i++) {
    const at=33+i*4108;
    if (png.readUInt32BE(at)!==4096 || png.readUInt32BE(at+4)!==0x49444154) return;
    png.copy(input,i*4096,at+8,at+4104);
  }
  try {
    const pixels=inflateRawSync(input.subarray(2),{finishFlush:constants.Z_SYNC_FLUSH,
      maxOutputLength:2765520,chunkSize:2765521});
    count?.(pixels.length);
    return pixels;
  } catch { count?.(0); }
}

export function reject(seed,data,mode,count) {
  // A matching prefix is common with stationary page headers. Avoid even
  // the small probe there. This guard can only miss a chance to save work.
  if (!seed || typeof data==='string' || data.length<262144 || (typeof seed==='string' && seed.length<349528)) return false;
  if (typeof seed!=='string' && seed.length<262144) return false;
  const b=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  // Read through the first chunk's CRC. Round up to a whole base64 quartet.
  const a=typeof seed==='string' ? Buffer.from(seed.slice(0,5524),'base64') : seed;
  if (!a.compare(b,0,4137,0,4137)) return false;
  for (const png of [a,b]) {
    if (png.length<4137 || png.readUInt32BE(16)!==1280 || png.readUInt32BE(20)!==720) return false;
  }
  const first=front(a,4096,count), next=front(b,4096,count);
  if (!denseRows(first,next,3841,1)) return false;
  // The hint alone can lose a useful patch when only the top banner moves.
  if (mode==='hint') return true;
  // A smaller prefix can miss the threshold on less compressible rows.
  // Any inconclusive probe falls back to the ordinary full comparison.
  const ratio=mode==='tight' ? 0.30 : 0.38;
  const previous=typeof seed==='string' ? Buffer.from(seed,'base64') : seed;
  return exceedsQuarter(section(previous,ratio,count) || Buffer.alloc(0),
                        section(b,ratio,count) || Buffer.alloc(0));
}
