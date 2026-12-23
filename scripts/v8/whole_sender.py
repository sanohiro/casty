"""Route full-frame misses through the same Worker as successful crops."""
from pathlib import Path
from shutil import copyfile
import raw_crop

def install(root, variant, edit):
    lib = root/'lib'
    initial = variant in ('initial','initialText','initialCopy','refine','extend','bitEnd')
    blend = initial or variant in ('blend','indexed','cap4','cap6','micro','microZip','borrow','view',
                        'retain','learn','lower','videoCrop','split','strip','firstRGB','firstHold','firstClean','firstArea','firstSeed')
    copyfile(Path(__file__).with_name('expand.mjs'),lib/'expand.mjs')
    if variant != 'fullrgb':
        raw_crop.install(root, 'direct', edit)
    else:
        edit(lib/'kitty.js',
             ('a=T,f=100,${medium}q=2,C=1,i=${image.id}', """a=T,f=${image.rgb ? `24,s=${image.w},v=${image.h}` : 100},${medium}q=2,C=1,i=${image.id}"""))
    edit(lib/'png-patch.js',
         ("import zlib,", "import { expand } from './expand.mjs';\nimport zlib,"),
         ('  let patch, frame;', '  let patch, frame, full;'),
         ('    release(patch ? frame : base);', """    if (!patch && local && frame && data.buffer && frame.width % 4 === 0) {
      const {pixels, width:w, height:h} = frame;
      full = {rgb:true, w, h, data:expand(pixels,w,h,'words')};
    }
    release(patch ? frame : base);"""),
         ('  if (data.buffer) transfer.push(data.buffer);', '''  if (full) transfer.push(full.data.buffer);
  if (data.buffer) transfer.push(data.buffer);'''),
         ('{ patch, buffer: data.buffer,', '{ patch, full, buffer: data.buffer,'))
    edit(lib/'kitty.js',
         ('function compared(patches, decoded)', 'function compared(patches, decoded, full)'),
         ('  outputFrame(frame, patches, decoded);','  outputFrame(frame, patches, decoded, full);'),
         ('compared(reply.patch, comparisonBuffer.subarray(0, reply.length));',
          'compared(reply.patch, comparisonBuffer.subarray(0, reply.length), reply.full);'),
         ('function outputFrame(data, patches, decoded)', 'function outputFrame(data, patches, decoded, full)'),
         ('    images = [{ id: base, data:', '''    images = full ? [{...full,id:base,row:0,col:0,cols:_cols,rows:_rows}] : [{ id: base, data:'''),
         ('  let bytes = patches ? 0 : data.length;',
          '  let bytes = patches ? 0 : full ? 4*Math.ceil(full.data.length/3) : data.length;'),
         ('  const eligible = partial && !discarding && !fast && !scrolled', '''  const rawLocal = (transport === 'file' || transport === 'shm') && data.length >= 256*1024 && data.length < 2*1024*1024;
  const eligible = partial && !discarding && (!fast || rawLocal) && !scrolled'''),
         ("data.startsWith('iVBORw0KGgo') && comparisonDue(data, now);",
          "data.startsWith('iVBORw0KGgo') && (rawLocal || comparisonDue(data, now));"))
    if blend or variant in ('packed','recycled','patient','rolling','wait'):
        edit(lib/'expand.mjs', ('''        const low = ((a & 0xff00ff)+(b & 0xff00ff)) & 0xff00ff;
        const high = ((a & 0xff00ff00)+(b & 0xff00ff00)) & 0xff00ff00;
        output[index] = low | high;''',
        '''        output[index] = ((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080);'''))
    if variant in ('recycled','patient','rolling','wait'):
        edit(lib/'expand.mjs', ('w, h, mode)', 'w, h, mode, spare)'),
             ('const rgb = Buffer.allocUnsafeSlow(h*stride);',
              'const rgb = spare?.byteLength === h*stride ? Buffer.from(spare) : Buffer.allocUnsafeSlow(h*stride);'))
        edit(lib/'png-patch.js', ('({ seed, data,', '({ spare, seed, data,'),
             ("expand(pixels,w,h,'words')", "expand(pixels,w,h,'words',spare)"))
        edit(lib/'kitty.js', ('let comparisonBuffer,', 'let spare, comparisonBuffer,'),
             ('  worker.postMessage(message, [comparisonBuffer.buffer]);', '''  message.spare = spare;
  worker.postMessage(message, spare ? [comparisonBuffer.buffer, spare] : [comparisonBuffer.buffer]);
  spare = null;'''),
             ('  outputFrame(frame, patches, decoded, full);', '''  outputFrame(frame, patches, decoded, full);
  spare = full?.data.buffer;'''),
             ('  probe = comparisonBuffer = null;', '  spare = probe = comparisonBuffer = null;'))
    if variant in ('borrow','view','split','strip','firstRGB','firstHold','firstClean','firstArea','firstSeed'):
        edit(lib/'expand.mjs', ('w, h, mode)', 'w, h, mode, spare)'),
             ('const rgb = Buffer.allocUnsafeSlow(h*stride);',
              'const rgb = spare ? spare.subarray(0,h*stride) : Buffer.allocUnsafeSlow(h*stride);'),
             ('new Uint32Array(rgb.buffer)', 'new Uint32Array(rgb.buffer,rgb.byteOffset,rgb.length/4)'))
        edit(lib/'png-patch.js',
             ("full = {rgb:true, w, h, data:expand(pixels,w,h,'words')};",
              """const old = base?.pixels;
      const spare = old && old.length === pixels.length && old.buffer.byteLength === old.length+1 ? old : null;
      full = {rgb:true, w, h, data:expand(pixels,w,h,'words',spare)};
      if (spare) { workerData[3]++; base = null; }"""))
        if variant == 'view':
            copyfile(Path(__file__).with_name('view-rows.mjs'),lib/'expand.mjs')
        if variant in ('split','strip'):
            copyfile(Path(__file__).with_name('strip-rows.mjs'),lib/'expand.mjs')
            edit(lib/'png-patch.js', ("expand(pixels,w,h,'words',spare)",f"expand(pixels,w,h,'{variant}',spare)"))
    if variant == 'patient':
        edit(lib/'kitty.js', ('if (now - comparisonStart >= budget)',
             'if (now - comparisonStart >= (transport === "inline" ? budget : Math.max(22,budget)))'))
    if variant in ('wide','wider','half','threequarters','relaxed','relative','lanesrgb'):
        limit = {'wide':512, 'wider':768, 'half':1350, 'threequarters':2025}.get(variant,2025)
        if variant not in ('wide','wider'):
            ceiling = 0.5 if variant == 'half' else 0.75
            edit(lib/'png-patch.js',
                 ('  if (area > width * height * limit) return;', f'''  if (area > width * height * limit) {{
    if (!local || area > width * height * {ceiling} || area * 3 >= budget * 4 ||
        !rects.some(r => denseCrop(frame,r.x,r.y,r.w,r.h))) return;
  }}'''))
        edit(lib/'png-patch.js',
             ('Math.min(256 * 1024, budget * .75)',f'Math.min({limit} * 1024, budget * 4)'),
             ('    budget -= png.length + 96;', '''    if (useRGB) budget += png.length * .75;
    budget -= png.length + 96;'''))

    if variant == 'rolling':
        edit(lib/'kitty.js',
             ('let spare, comparisonBuffer,','let allowance = 22, spare, comparisonBuffer,'),
             ('  spare = full?.data.buffer;', """  spare = full?.data.buffer;
  const elapsed = now - comparisonStart;
  allowance = Math.max(6, Math.min(40, .5*allowance + elapsed));"""),
             ('if (now - comparisonStart >= budget)',
              'if (now - comparisonStart >= Math.max(allowance,budget))'),
             ('    supersedeComparison();\n  } else if (comparing', '    allowance = 22; supersedeComparison();\n  } else if (comparing'))
    if variant == 'wait':
        edit(lib/'kitty.js', ('if (now - comparisonStart >= budget)',
             'if (now - comparisonStart >= Math.max(80,budget))'))

    if variant == 'relaxed':
        edit(lib/'png-patch.js', ('++repeated >= 32', '++repeated >= 64'))
    if variant in ('relative','lanesrgb'):
        edit(lib/'png-patch.js',
             ('  if (area > width * height * limit) {', '''  const rawFallback = local && width % 4 === 0 && width * height <= 1280 * 720;
  if (area > width * height * limit) {'''),
             ('!rects.some(r => denseCrop(frame,r.x,r.y,r.w,r.h))',
              '!(rawFallback || rects.some(r => denseCrop(frame,r.x,r.y,r.w,r.h)))'),
             ("encoding === 'rgb' && denseCrop(frame, x, y, w, h)",
              "encoding === 'rgb' && ((rawFallback && area > width*height*limit) || denseCrop(frame, x, y, w, h))"))
    if variant == 'lanesrgb':
        edit(lib/'png-patch.js',
             ('    const above = filter === 2 && y ?', '''    const input = new DataView(pixels.buffer,pixels.byteOffset,pixels.length);
    const output = new DataView(rgb.buffer);
    const above = filter === 2 && y ?'''),
             ('        for (let i = 0; i < rowBytes; i++) rgb[dst+i] = pixels[src+i] + rgb[dst-rowBytes+i];',
              '''        let i = 0;
        for (; i+4<=rowBytes; i+=4) {
          const a = input.getUint32(src+i,true), b = output.getUint32(dst-rowBytes+i,true);
          output.setUint32(dst+i,((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080),true);
        }
        for (; i<rowBytes; i++) rgb[dst+i] = pixels[src+i] + rgb[dst-rowBytes+i];'''))

    if blend or variant in ('large','handoff','thin','screen','compact','strict','typed','fixed22','fixed50','fixed80'):
        edit(lib/'kitty.js',
             ('data.length < 2*1024*1024;', 'data.length < 12*1024*1024;'),
             ('        else compared(reply);', '''        else if (reply?.full) compared(null, undefined, reply.full);
        else compared(reply);'''))
        edit(lib/'png-patch.js',
             ('frame && data.buffer && frame.width', 'frame && frame.width'),
             ('length: data.byteLength } : patch, transfer);',
              'length: data.byteLength } : full ? { full } : patch, transfer);'),
             ('Math.min(256 * 1024, budget * .75)', 'Math.min(1024 * 1024, budget * 3)'),
             ('    budget -= png.length + 96;', '    budget -= (useRGB ? png.length / 3 : png.length) + 96;'))
    if variant in ('handoff','typed','fixed22','fixed50','fixed80'):
        edit(lib/'kitty.js', ('const MAX_COMPARISON_BYTES = 2', 'const MAX_COMPARISON_BYTES = 9'))
    if variant == 'micro':
        edit(lib/'png-patch.js',
             ('if (w*h*3 < 65536) return false;', 'if (w*h*3 < 65536) return w*h*3 <= 16384;'))
    if variant == 'microZip':
        edit(lib/'png-patch.js',
             ("level: encoding === 'stored' ? 0 : 1", "level: encoding === 'stored' || (encoding === 'micro' && size <= 16384) ? 0 : 1"),
             ("useRGB ? 'rgb' : 'png'", "useRGB ? 'rgb' : local && area*3 <= budget*.75 ? 'micro' : 'png'"))

    if blend or variant in ('thin','screen'):
        gate = 'wireSize >= 256 * 1024' if blend or variant == 'thin' else 'wireSize * 0.75 >= frame.width * frame.height * 0.1'
        if variant.startswith('cap'):
            cap = int(variant[3:])
            gate += f' && frame.width * frame.height * 4 <= wireSize * {cap}'
        edit(lib/'png-patch.js',
             ('if (!patch && local && frame && frame.width % 4 === 0)',
              f'if (!patch && local && frame && frame.width % 4 === 0 && {gate})'))
    if variant in ('view','split','strip'):
        edit(lib/'png-patch.js', (' && frame.width % 4 === 0 && wireSize', ' && wireSize'))
    if variant in ('compact','strict'):
        edit(lib/'kitty.js',
             ('data.length >= 256*1024 && data.length < 12*1024*1024;',
              'data.length >= 8192 && data.length < 12*1024*1024;'),
             ('24,s=${image.w},v=${image.h}', """24,s=${image.w},v=${image.h}${image.zip ? ',o=z' : ''}"""))
        limit = 'wireSize * .75' if variant == 'strict' else 'wireSize * 1.125'
        edit(lib/'png-patch.js',
             ("      full = {rgb:true, w, h, data:expand(pixels,w,h,'words')};",
              """      if (wireSize*.75 < 160*1024) {
        const rgb = expand(pixels,w,h,'words');
        const body = deflateSync(rgb,{level:1});
        rgb.buffer.transfer(0);
        if (body.length <= """ + limit + """) full = {rgb:true, zip:true, w, h, data:body};
      } else if (wireSize >= 256*1024) {
        full = {rgb:true, w, h, data:expand(pixels,w,h,'words')};
      }"""))

    if variant == 'typed':
        edit(lib/'kitty.js', ("comparisonBuffer.write(data, 'base64')",
                             "comparisonBuffer.setFromBase64(data).written"))

    if variant.startswith('fixed'):
        minimum = int(variant[5:])
        edit(lib/'kitty.js', ('if (now - comparisonStart >= budget)',
             f'if (now - comparisonStart >= Math.max({minimum},budget))'))
    if blend or variant in ('viewport','viewportOnly'):
        edit(lib/'kitty.js',
             ('(!fast || rawLocal) && !scrolled', '(!fast || rawLocal) && (!scrolled || rawLocal)'),
             ('function compareFrame(data, local) {', 'function compareFrame(data, local, moving) {'),
             ('compareFrame(data, local);', 'compareFrame(data, local, scrolled);'),
             ('const message = { data, local,', 'const message = { data, local, moving,'))
        edit(lib/'png-patch.js',
             ('({ seed, data,', '({ moving, seed, data,'),
             ('patch = frame ? compare(', 'patch = frame && !moving ? compare('))
        if variant == 'viewportOnly':
            edit(lib/'kitty.js', ('  const rawLocal = (transport', '  const rawLocal = scrolled && (transport'))
            edit(lib/'png-patch.js',
                 ('if (!patch && local && frame && data.buffer', 'if (moving && !patch && local && frame && data.buffer'))
    if blend:
        edit(lib/'kitty.js',
             ('let worker, comparing = null,', 'let grace = 0;\nlet worker, comparing = null,'),
             ('  outputFrame(frame, patches, decoded, full);', '''  if (patches && frame.length < 256*1024) grace = 2;
  else if (grace) grace--;
  outputFrame(frame, patches, decoded, full);'''),
             ('  if (now - lastArrival >= 250) {', '  if (now - lastArrival >= 250) { grace = 0;'),
             ('  fullSentAt = fullLatency = lastArrival', '  grace = 0; fullSentAt = fullLatency = lastArrival'),
             ('data.length >= 256*1024 && data.length < 12*1024*1024;',
              '(data.length >= 256*1024 || (!scrolled && grace > 0)) && data.length < 12*1024*1024;'),
             ('if (now - comparisonStart >= budget)', '''const floor = transport === 'inline' ? 0 : comparing.length > 2*1024*1024 ? 50 : 22;
    if (now - comparisonStart >= Math.max(floor,budget))'''))
        if initial or variant in ('firstRGB','firstHold','firstClean','firstArea','firstSeed'):
            edit(lib/'kitty.js',
                 ('  if (eligible && worker && lastFrameData && (seeded || !overlays.length)) {',
                  '''  const firstRGB = eligible && !lastFrameData && rawLocal && !overlays.length;
  if (eligible && worker && (firstRGB || (lastFrameData && (seeded || !overlays.length)))) {'''),
                 ('      compareFrame(data, local, scrolled);','      compareFrame(data, local, firstRGB || scrolled);'),
                 ('  if (!outputFrame(data)) return;\n  if (eligible && !worker) {',
                  '''  if (!firstRGB && !outputFrame(data)) return;
  if (eligible && !worker) {
    if (firstRGB) { comparisonStart = Date.now(); comparing = data; }'''),
                 ('      current.postMessage({ seed: data });',
                  '''      if (firstRGB) compareFrame(data, local, true);
      else current.postMessage({ seed: data });'''))
            if variant == 'firstClean':
                edit(lib/'kitty.js', ('!lastFrameData && rawLocal && !overlays.length;', '!lastFrameData && rawLocal;'))
            if initial or variant in ('firstArea','firstSeed'):
                edit(lib/'kitty.js', ('  const firstRGB = eligible && !lastFrameData && rawLocal && !overlays.length;', """  let firstRGB = false;
  if (eligible && local && !lastFrameData && data.length < 12*1024*1024) {
    const header = Buffer.from(data.slice(0,32),'base64');
    firstRGB = header.length === 24 && header.readUInt32BE(16)*header.readUInt32BE(20) >= 1600000;
  }"""),
                     ('Math.max(floor,budget)', 'Math.max(!lastFrameData ? 55 : floor,budget)'))
                edit(lib/'png-patch.js', ('&& wireSize >= 256 * 1024)', '&& (wireSize >= 256 * 1024 || (moving && !base && frame.width*frame.height >= 1600000)))'))
            if variant == 'initialText':
                edit(lib/'kitty.js', ('if (bytes > MAX_COMPARISON_BYTES) return worker.postMessage(message);',
                     'if ((!lastFrameData && moving) || bytes > MAX_COMPARISON_BYTES) return worker.postMessage(message);'))
            if initial or variant == 'firstSeed':
                edit(lib/'kitty.js', ('} else if (!patches || costlyComparisons >= COSTLY_COMPARISON_LIMIT) {',
                   '} else if ((!patches && !(full && !lastFrameData)) || costlyComparisons >= COSTLY_COMPARISON_LIMIT) {'))
            if variant == 'firstHold':
                edit(lib/'kitty.js', ('Math.max(floor,budget)', 'Math.max(!lastFrameData ? 110 : floor,budget)'))
        if variant.startswith('cap'):
            edit(lib/'kitty.js',
                 ('function prepareFrame(data, scrolled, queued = false) {', '''function fitsRGB(data) {
  if (!data.startsWith('iVBORw0KGgo')) return false;
  const header = Buffer.from(data.slice(0,32),'base64');
  return header.length === 24 && header.readUInt32BE(16)*header.readUInt32BE(20)*4 <= data.length*''' + str(cap) + ''';
}

function prepareFrame(data, scrolled, queued = false) {'''),
                 ('(data.length >= 256*1024 || (!scrolled && grace > 0))',
                  '((data.length >= 256*1024 && fitsRGB(data)) || (!scrolled && grace > 0))'))
