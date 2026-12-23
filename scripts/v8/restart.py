"""Build an experimental restart Worker outside the checkout."""
from pathlib import Path
from shutil import copyfile
import subprocess
import sys

here = Path(__file__).resolve().parent

def build(root, variant):
    from index_modes import retry_methods
    lib = root/'lib'
    source = lib/'png-patch.js'
    if variant in ('columnFour','columnEight'):
        build(root,'bothLoop')
        sums=lib/'prefix-sum.mjs'
        n=4 if variant=='columnFour' else 8
        fn=subprocess.check_output(['node','--input-type=module','-e',
            f"import {{columnSource}} from './column-sum.mjs';console.log(columnSource({n},false,true))"],
            cwd=here,text=True)
        text=sums.read_text()
        assert 'export function grouped(' in text
        sums.write_text('export '+fn.replace(f'columns{n}Int','grouped')+text[text.index('export function prefixSum'):])
        return
    if variant in ('slotReturn','arrayReturn','earlyReturn'):
        build(root,'tableMask')
        index=lib/'fast-index.mjs'
        code=index.read_text()
        end='return {bit:cursor,out};'
        if variant=='slotReturn':
            # Synchronous, non-reentrant lab scanner. Read the second result immediately.
            code=code.replace('function scanSymbols(', 'let scannedLength=0;\nfunction scanSymbols(')
            code=code.replace('const result=scanSymbols(', 'bit=scanSymbols(')
            code=code.replace('bit=result.bit;\n      out=result.out;', 'out=scannedLength;')
            code=code.replace(end,'scannedLength=out; return cursor;')
        elif variant=='arrayReturn':
            code=code.replace('bit=result.bit;', 'bit=result[0];').replace('out=result.out;', 'out=result[1];')
            code=code.replace(end,'return [cursor,out];')
        else:
            code=code.replace('let cursor=bit;', 'const state={bit:0,out:0};\n  let cursor=bit;')
            code=code.replace(end,'state.bit=cursor; state.out=out; return state;')
        assert end not in code and (variant!='slotReturn' or 'bit=result.bit' not in code)
        index.write_text(code)
        return
    if variant in ('tableMask','uintIndex','tableOnly'):
        build(root,'separateLoop' if variant=='tableOnly' else 'matchMask')
        index=lib/'fast-index.mjs'
        code=index.read_text()
        if variant=='uintIndex':
            for expr in ('word&lm','(word>>>n)&lm','(bits>>>extra)&dm'):
                assert code.count('['+expr+']')==1
                code=code.replace('['+expr+']','[('+expr+')>>>0]')
        else:
            # Huffman code widths in this validated stream are at most 15 bits.
            code=code.replace('lm=lit.length-1,dm=dist.length-1',
                              'lm=(lit.length-1)&32767,dm=(dist.length-1)&32767')
        assert code!=index.read_text()
        index.write_text(code)
        return
    if variant in ('signShift','lowBits','matchMask','inlineMask','wordMask'):
        build(root,'bothLoop' if variant in ('inlineMask','wordMask') else 'separateLoop')
        index=lib/'fast-index.mjs'
        code=index.read_text()
        # Only the low 25 bits of each aligned word may be used. A fresh
        # length-extension and distance lookup consumes at most 20.
        if variant=='signShift':
            code=code.replace('getUint32','getInt32').replace('true) >>> (cursor&7)','true) >> (cursor&7)')
            code=code.replace('true)>>>(cursor&7)','true)>>(cursor&7)')
        else:
            if variant in ('lowBits','inlineMask','wordMask'):
                code=code.replace('true) >>> (cursor&7);','true) >>> (cursor&7) & 0x1ffffff;')
            if variant!='wordMask':
                code=code.replace('true)>>>(cursor&7));','true)>>>(cursor&7)) & 0xfffff;')
        assert code!=index.read_text()
        index.write_text(code)
        return
    if variant in ('signedWord','signedBits','typedLength'):
        build(root,'separateLoop')
        index=lib/'fast-index.mjs'
        code=index.read_text()
        if variant=='typedLength':
            code=code.replace('const lengths = [','const lengths = new Uint16Array([').replace('227,258];','227,258]);')
        elif variant=='signedWord':
            code=code.replace('true) >>> (cursor&7);','true) >>> (cursor&7) | 0;')
        else:
            code=code.replace('const bits=used+','const bits=(used+').replace('>>>(cursor&7));','>>>(cursor&7))) | 0;')
        assert code!=index.read_text()
        index.write_text(code)
        return
    if variant in ('separateLoop','separateShape','separateState'):
        from index_loop import separate
        build(root,'bothLoop')
        index=lib/'fast-index.mjs'
        index.write_text(separate(index.read_text(),variant))
        return
    if variant in retry_methods or variant in ('afterMotion','directMotion'):
        build(root,'bothLoop')
        return
    if variant in ('sparseOne','sparseThree','sparseSeven','hintSeven','hintOne','fineSeven','restoreSeven','combineSeven','waitSeven'):
        build(root,'bothLoop')
        count=1 if variant.endswith('One') else 3 if variant.endswith('Three') else 7
        extra=(here/'sparse-reference.mjs').read_text().replace('REFERENCE_SLOTS',str(count))
        extra=extra.replace('USE_HINTS','false' if variant.startswith('sparse') else 'true')
        if variant=='waitSeven':
            extra=extra.replace('  if(item.failed ||', '''  if (!item.seen) {
    item.seen=true;
    return {};
  }
  if(item.failed ||''')
        reuse=variant in ('restoreSeven','combineSeven')
        extra=extra.replace('REUSE_SPARE','true' if reuse else 'false')
        extra=extra.replace('SAMPLE_STEP','256' if variant in ('fineSeven','combineSeven') else '4096')
        text=source.read_text().replace('  const pixels = deferred(stream, prior, size)',
                                        '''  const ref=chooseReference(prior,stream,size);
  const pixels = (ref ? ref.pixels : deferred(stream, prior, size))''')
        text=text.replace('start:prior?.spare === pixels',
                          'reference:ref,family:null,start:prior?.spare === pixels')
        text=text.replace('    release(patch ? frame : base);','''    if (!patch || !frame.reference?.item) release(patch ? frame : base);
    if (!patch && frame) frame.reference=null;''')
        text=text.replace('patch?.length && patch.every(p => p.row*4 >= rows)', 'patch?.length')
        text=text.replace('  prepare(base, patch, rows);','''  if (patch && frame.reference) {
    learnReference(base,frame);
    if (frame.reference.item) release(frame);
  } else prepare(base, patch, rows);''')
        if reuse:
            text=text.replace('reference:ref,family:null,','reference:ref,family:null,restore:null,')
        assert 'const ref=chooseReference' in text and 'learnReference(base,frame)' in text
        (lib/'reference.mjs').write_text(extra+'\nexport {chooseReference,learnReference};\n')
        source.write_text("import {chooseReference,learnReference} from './reference.mjs';\n"+text)
        return
    if variant in ('familyOne','familyThree','familyEager','familyBase'):
        build(root,'bothLoop')
        extra=(here/'alternate.mjs').read_text()
        slots={'familyOne':1,'familyThree':3,'familyEager':1,'familyBase':0}
        extra=extra.replace('ALTERNATE_COUNT',str(slots[variant]))
        extra=extra.replace('EAGER_COPY','true' if variant=='familyEager' else 'false')
        text=source.read_text()
        text=text.replace('  const pixels = deferred(stream, prior, size)',
                          '''  const ref=reference(prior,stream,size);
  const pixels = deferred(stream, ref, size)''')
        text=text.replace('start:prior?.spare === pixels',
                          'reference:ref,family:null,start:prior?.spare === pixels')
        text=text.replace('    release(patch ? frame : base);','''    if (patch && frame.reference?.candidate) remember(base,frame);
    else release(patch ? frame : base);
    if (!patch && frame) frame.reference=null;''')
        text=text.replace('patch?.length && patch.every(p => p.row*4 >= rows)', 'patch?.length')
        text=text.replace('  prepare(base, patch, rows);',
                          '''  if (patch && frame.reference && !frame.reference.candidate)
    prepare(frame.reference,patch,frame.reference===base ? rows : 0);''')
        assert 'const ref=reference' in text and 'remember(base,frame)' in text
        source.write_text(text+'\n'+extra)
        return
    if variant in ('quarterScan','halfScan','clockScan'):
        build(root,'bothLoop')
        index=lib/'fast-index.mjs'
        code=index.read_text().replace('bit=16,out=0) {','bit=16,out=0,size=Infinity) {')
        # Finish a block even when out of time. The next matching frame can
        # use the completed prefix and trigger another slice after its reply.
        cap={'quarterScan':'out+size/4','halfScan':'out+size/2',
             'clockScan':'performance.now()+1.5'}[variant]
        check='out>=stop' if variant!='clockScan' else 'out>=size/5 && performance.now()>=stop'
        code=code.replace('  const blocks=[];',f'  const stop={cap};\n  const blocks=[];')
        mark='    blocks.push({bit,out,dictSum:null,sum:null});'
        assert mark in code and 'size=Infinity' in code
        index.write_text(code.replace(mark,mark+f'\n    if ({check}) break;'))
        helper=lib/'restart.mjs'
        text=helper.read_text().replace('base.advance,from.bit,from.out);',
                                      'base.advance,from.bit,from.out,base.pixels.length);')
        text=text.replace('indexBlocks(base.compressed, base.limit);',
                          'indexBlocks(base.compressed,base.limit,16,0,base.pixels.length);')
        assert text.count(',base.pixels.length);')>=2
        helper.write_text(text)
        return
    if variant in ('pairLoop','matchLoop','bothLoop'):
        from index_loop import pair
        build(root,'afterSum')
        index=lib/'fast-index.mjs'
        index.write_text(pair(index.read_text(),variant))
        return
    if variant in ('localLoop','wideLoop','splitLoop','packedLoop'):
        from index_loop import loop
        build(root,'afterSum')
        index=lib/'fast-index.mjs'
        index.write_text(loop(index.read_text(),variant))
        return
    if variant in ('stepBack','fanBack'):
        build(root,'afterSum')
        helper=lib/'restart.mjs'
        code=helper.read_text().replace('  base.advance=0;\n  if (base.blocks)',
                                        '  base.advance=0; base.backward=null;\n  if (base.blocks)')
        code=code.replace('  base.known = point.out;', '''  if (known>point.out) base.backward=point;
  base.known = point.out;''')
        code=code.replace('  if (base?.advance) {','''  if (base?.backward) {
    const at=base.blocks.indexOf(base.backward);
    for(let i=at-1;i>=0;i--) {
      const p=base.blocks[i];
      p.sum ??= nearby(base,p.out);
      if (STEP_ONLY) break;
    }
    base.backward=null;
  }
  if (base?.advance) {''').replace('STEP_ONLY','true' if variant=='stepBack' else 'false')
        assert 'base.backward=point' in code and 'base.blocks.indexOf(base.backward)' in code
        source.write_text(source.read_text().replace('advance:0,','advance:0, backward:null,'))
        helper.write_text(code)
        return
    nearby_bases = {'nearby':'growNow','nearFixed':'fastOverrun',
                    'confirmed':'growIndex','afterSum':'growIndex','afterShort':'growIndex','afterAll':'growIndex'}
    if variant in nearby_bases:
        build(root,nearby_bases[variant])
        sums=lib/'prefix-sum.mjs'
        sums.write_text(sums.read_text()+'\n'+(here/'nearby-sum.mjs').read_text())
        helper=lib/'restart.mjs'
        code=helper.read_text().replace('grouped as adler, prefixSum','grouped as adler, prefixSum, nearby')
        code=code.replace('  const tail = resume(data,base.pixels,point,size);',
                          '  point.sum ??= nearby(base,point.out);\n  const tail = resume(data,base.pixels,point,size);')
        assert 'point.sum ??= nearby' in code
        if variant in ('nearby','nearFixed'):
            helper.write_text(code)
            return
        code=code.replace('    for(const p of more) if(p.out<base.pixels.length) base.blocks.push(p);',
                          '''    for(const p of more) if(p.out<base.pixels.length) base.blocks.push(p);
    const next=base.blocks.at(-1);
    if (next!==from) next.sum=nearby(base,next.out);''')
        if variant=='confirmed':
            code=code.replace('    base.advance=0;', '    const matched=base.advance; base.advance=0;')
            code=code.replace('const next=base.blocks.at(-1);',
                              'const next=base.blocks.findLast(p=>p.bit<=matched*8) ?? from;')
            code=code.replace('const last = base.blocks.at(-1);',
                              'const last = base.blocks.findLast(p=>p.bit<=base.limit*8);')
            assert 'const matched=' in code and 'p.bit<=base.limit*8' in code
            helper.write_text(code)
            return
        if variant=='afterShort':
            code=code.replace('next.sum=nearby(base,next.out)','next.sum=prefixSum(base,next.out)')
        if variant=='afterAll':
            code=code.replace('    if (next!==from) next.sum=nearby(base,next.out);',
                              '    for(const p of more) if(p.out<base.pixels.length) p.sum=nearby(base,p.out);')
            code=code.replace('  if (last) last.sum = prefixSum(base,last.out);',
                              '  for(const p of base.blocks) p.sum=nearby(base,p.out);')
        assert 'const next=base.blocks.at(-1)' in code
        helper.write_text(code)
        return
    if variant in ('growNow','growSum'):
        build(root,'growIndex')
        helper=lib/'restart.mjs'
        code=helper.read_text().replace('const point = base.blocks.findLast','let point = base.blocks.findLast')
        code=code.replace('    if (end>Math.ceil(point.bit/8)) base.advance=end;', '''    if (end>Math.ceil(point.bit/8)) {
      const more=indexBlocks(previous,end,point.bit,point.out);
      for(const p of more) {
        if(p.out>=size) break;
        base.blocks.push(p);
        const until=Math.ceil(p.bit/8);
        if (until<=end || (until<=limit && !data.compare(previous,end,until,end,until))) point=p;
      }
    }''')
        first=code.index('  if (base?.advance) {')
        code=code[:first]+code[code.index('  if (!base?.limit',first):]
        if variant=='growSum':
            code=code.replace('  const tail = resume(data,base.pixels,point,size);',
                              '  point.sum ??= prefixSum(base,point.out);\n  const tail = resume(data,base.pixels,point,size);')
        assert 'const more=indexBlocks(previous,end' in code
        helper.write_text(code)
        return
    if variant in ('endProbe','growIndex','growProbe'):
        build(root,'fastOverrun')
        helper=lib/'restart.mjs'
        code=helper.read_text()
        if variant!='growIndex':
            # Reject only. A matching sample still requires the full comparison.
            code=code.replace('p.bit <= data.length*8 &&', '''p.bit <= data.length*8 &&
    data.readUInt32LE(Math.ceil(p.bit/8)-4)===previous.readUInt32LE(Math.ceil(p.bit/8)-4) &&''')
        if variant!='endProbe':
            index=lib/'fast-index.mjs'
            text=index.read_text().replace('limit=data.length) {\n  let bit=16, out=0;',
                                           'limit=data.length,bit=16,out=0) {')
            assert 'bit=16,out=0' in text
            index.write_text(text)
            code=code.replace('  const tail = resume(data,base.pixels,point,size);','''  if (point===base.blocks.at(-1)) {
    let end=Math.ceil(point.bit/8);
    const limit=Math.min(data.length,previous.length);
    while(end+4096<=limit && !data.compare(previous,end,end+4096,end,end+4096))
      end+=4096;
    if (end>Math.ceil(point.bit/8)) base.advance=end;
  }
  const tail = resume(data,base.pixels,point,size);''')
            code=code.replace('export function prepare(base, patches, rows) {','''export function prepare(base, patches, rows) {
  if (base?.advance) {
    const from=base.blocks.at(-1);
    const more=indexBlocks(base.compressed,base.advance,from.bit,from.out);
    base.advance=0;
    for(const p of more) if(p.out<base.pixels.length) base.blocks.push(p);
    return;
  }''')
            code=code.replace('  if (!base?.compressed || base.pixels.length !== size) return;',
                              '  if (!base?.compressed || base.pixels.length !== size) return;\n  base.advance=0;')
            source.write_text(source.read_text().replace('prefixes:null, blocks:null, limit:0,',
                                                          'prefixes:null, blocks:null, limit:0, advance:0,'))
            assert 'base.advance=end' in code
        helper.write_text(code)
        return
    if variant in ('overrun','onDemand','fastOverrun'):
        build(root,'stable' if variant=='fastOverrun' else 'skip')
        helper=lib/'restart.mjs'
        source=lib/'fast-index.mjs' if variant=='fastOverrun' else helper
        text=source.read_text()
        guard='if (bit<=limit*8) ' if variant=='fastOverrun' else 'if (bit <= limit * 8) '
        assert text.count(guard)==1
        # The base is fully validated. partial() still checks the actual
        # compressed prefix of each new candidate before using this point.
        source.write_text(text.replace(guard,''))
        if variant=='onDemand':
            text=helper.read_text()
            assert 'if (last) last.sum' in text
            helper.write_text(text.replace('if (last) last.sum','if (last && last.bit<=base.limit*8) last.sum'))
        return
    if variant in ('precise','fastPrecise'):
        build(root,'stable' if variant=='fastPrecise' else 'skip')
        helper=lib/'restart.mjs'
        text=helper.read_text()
        assert text.count('  base.limit = n;')==1
        helper.write_text(text.replace('  base.limit = n;', '''  for (let stride=step>>1; stride>=1; stride>>=1) {
    if (n+stride<=Math.min(data.length,previous.length) &&
        !data.compare(previous,n,n+stride,n,n+stride)) n+=stride;
  }
  base.limit = n;'''))
        return
    if variant in ('inPlace','checkedRows','interval'):
        build(root,'stable')
        if variant == 'interval':
            sums=lib/'prefix-sum.mjs'
            sums.write_text(sums.read_text().replace('2048','3852'))
            return
        helper=lib/'restart.mjs'
        text=helper.read_text().replace('const tail = resume(data,','const tail = resumeInPlace(data,')
        helper.write_text(text+'\n'+(here/'in-place.mjs').read_text())
        if variant == 'checkedRows':
            text=source.read_text().replace('  for (let row = stride; row < size;', """  const startRow = prior?.spare === pixels && prior.stride === stride && prior.filter === filter
    ? Math.max(1, Math.ceil(prior.known / stride)) : 1;
  for (let row = stride*startRow; row < size;""")
            assert 'stride*startRow' in text
            source.write_text(text)
        return
    if variant == 'objects':
        build(root, 'stable')
        index = lib/'fast-index.mjs'
        index.write_text(index.read_text().replace('const blocks=[];',
            'const blocks=[null]; blocks.length=0;'))
        return
    if variant == 'stable':
        build(root, 'both')
        source.write_text(source.read_text().replace('source:saved, compressed:null,',
            'prefixes:null, blocks:null, limit:0, source:saved, compressed:null,'))
        index = lib/'fast-index.mjs'
        index.write_text(index.read_text().replace('blocks.push({bit,out})',
            'blocks.push({bit,out,dictSum:null,sum:null})'))
        return
    if variant in ('grouped','shorter','both'):
        build(root, 'fastIndex' if variant == 'both' else 'skip')
        copyfile(here/'prefix-sum.mjs', lib/'prefix-sum.mjs')
        helper = lib/'restart.mjs'
        text = helper.read_text()
        text = text[:text.index('function adler(')] + text[text.index('export function resume'):]
        if variant != 'grouped':
            text = text.replace('last.sum = adler(base.pixels.subarray(0,last.out))',
                                'last.sum = prefixSum(base,last.out)')
        helper.write_text("import { grouped as adler, prefixSum } from './prefix-sum.mjs';\n" + text)
        return
    if variant == 'fastIndex':
        build(root, 'skip')
        copyfile(here/'fast-index.mjs', lib/'fast-index.mjs')
        helper = lib/'restart.mjs'
        text = helper.read_text()
        helper.write_text("import { fastIndex as indexBlocks } from './fast-index.mjs';\n"
                          "export { indexBlocks };\n" + text[:text.index('const lengths')] +
                          text[text.index('// An empty dynamic block'):])
        return
    if variant in ('reuse','skip'):
        build(root, 'lazy')
        helper = lib/'restart.mjs'
        js = helper.read_text()
        begin = js.index('  const pixels = Buffer.allocUnsafeSlow(size+1)')
        end = js.index('  return pixels;',begin)
        js = js[:begin]+"""  // The base owns one spare. On a miss the spare becomes the next base.
  // Keep two padding bytes so release() leaves this allocation attached.
  const pixels = base.spare ??= Buffer.allocUnsafeSlow(size+2).subarray(0,size);
  const known = base.known ?? 0;
  if (known < point.out) base.pixels.copy(pixels,known,known,point.out);
  base.known = point.out;
  tail.copy(pixels,point.out);
  tail.buffer.transfer?.(0);
"""+js[end:]
        helper.write_text(js)
        if variant == 'skip':
            text = source.read_text().replace('source:saved, compressed:null',
                'source:saved, compressed:null, known:0, spare:null, start:prior?.spare === pixels ? prior.known : 0')
            start = text.index('function compare(base, frame,')
            code = text[start:]
            assert code.count('for (let y = 0; y < height; y++)')==1
            source.write_text(text[:start]+code.replace('for (let y = 0; y < height; y++)',
                'for (let y = Math.floor(frame.start / stride) & ~15; y < height; y++)'))
        return
    if variant in ('rle', 'huffman', 'combined'):
        if variant == 'combined':
            build(root, 'lazy')
        mode = 'rle' if variant == 'rle' else 'huffman'
        copyfile(here/'crop-choice.mjs', lib/'crop-choice.mjs')
        text = source.read_text()
        assert 'deflateSync(raw, { level: 1 })' in text
        text = text.replace('deflateSync(raw, { level: 1 })', f"deflateSync(raw, select(raw, '{mode}'))")
        source.write_text("import { select } from './crop-choice.mjs';\n"+text)
        return
    copyfile(here/'restart.mjs', lib/'restart.mjs')
    text = source.read_text()
    text = "import { partial } from './restart.mjs';\n"+text
    text = text.replace('function decode(data) {', 'function decode(data, prior) {')
    text = text.replace('frame = decode(data);', 'frame = decode(data, base);')
    assert 'const pixels = inflateSync(' in text
    text = text.replace('const pixels = inflateSync(', '''const stream = payload.subarray(0, compressed);
  const pixels = partial(stream, prior, size) ?? inflateSync(''')
    text = text.replace('return { pixels, width, height, stride, filter };',
                        '''const saved = !prior && compressed >= 65536 ? Buffer.from(stream) : null;
  return { pixels, width, height, stride, filter, compressed:saved };''')
    if variant in ('gate', 'probe'):
        # Require an actual crop against this base before indexing it.
        text = text.replace('    release(patch ? frame : base);',
                            '    if (patch) base.hit = true;\n    release(patch ? frame : base);')
        helper = lib/'restart.mjs'
        code = helper.read_text().replace('  const previous = base?.compressed;', '''  if (!base?.hit) return;
  const previous = base.compressed;
  if (!previous || previous.length < 131072 || data.length < 131072) return;
  const probe = Math.min(previous.length, data.length) >>> 2;
  if (data.readUInt32LE(probe) !== previous.readUInt32LE(probe)) return;''')
        if variant == 'probe':
            code = code.replace('  if (!base.blocks) {', '  return;\n  if (!base.blocks) {')
        helper.write_text(code)
    if variant in ('deferred', 'lazy'):
        text = text.replace('import { partial }', 'import { deferred, prepare }')
        text = text.replace('partial(stream, prior, size)', 'deferred(stream, prior, size)')
        text = text.replace(' : patch, transfer);', ' : patch, transfer);\n  prepare(base, patch, rows);')
        assert 'prepare(base, patch, rows)' in text
    if variant == 'lazy':
        text = text.replace('import { deferred, prepare }', 'import { deferred, prepare, unpackIDAT }')
        text = text.replace('!prior && compressed >= 65536 ? Buffer.from(stream) : null',
                            "!prior && compressed >= 131072 && typeof data === 'string' ? data : null")
        text = text.replace('compressed:saved', 'source:saved, compressed:null')
        text = text.replace('  prepare(base, patch, rows);', '''  if (base?.source && patch?.length && patch.every(p => p.row*4 >= rows)) {
    base.compressed = unpackIDAT(Buffer.from(base.source, 'base64'));
    base.source = null;
  }
  prepare(base, patch, rows);''')
    source.write_text(text)
    if variant == 'late':
        helper = lib/'restart.mjs'
        helper.write_text(helper.read_text().replace('const step = 65536;', 'const step = 196608;'))

if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve()
    sys.dont_write_bytecode=True
    from index_modes import precision
    methods = ['base','restart','late','gate','probe','deferred','lazy','rle','huffman',
               'combined','reuse','skip','fastIndex','grouped','shorter','both','stable',
               'objects','inPlace','checkedRows','interval',*sorted(precision)]
    if len(sys.argv)>2:
        assert all(name in methods for name in sys.argv[2:])
        methods=sys.argv[2:]
    archive = subprocess.check_output(['git','archive','b0774960215e2ded4a014acd49fe7033bfb70cd4','lib','package.json'],cwd=here.parents[1])
    for variant in methods:
        target = root/variant
        target.mkdir(parents=True, exist_ok=True)
        subprocess.run(['tar','xf','-'],input=archive,cwd=target,check=True)
        if variant != 'base':
            build(target, variant)
