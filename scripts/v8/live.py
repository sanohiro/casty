"""Run Chrome or replay captured frames against instrumented temporary checkouts."""
import json
import os
import pathlib
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from index_modes import experiments, indexed, precision, windows, retry_groups, retry_methods

here = pathlib.Path(__file__).resolve().parent
root = here.parents[1]
clip = pathlib.Path(sys.argv[1]).resolve(strict=True)
rounds = int(sys.argv[2]) if len(sys.argv) > 2 else 3

def edit(path, *changes):
    text = path.read_text()
    for old, new in changes:
        assert text.count(old) == 1, old
        text = text.replace(old, new)
    path.write_text(text)

with tempfile.TemporaryDirectory() as tmp:
    options = set(sys.argv[3:])
    replay = '--replay' in options
    memory = '--memory' in options
    groups = {
        '--crop-plan': 'base bothLoop alwaysWhole givenText givenBytes',
        '--retry': 'base retry early',
        '--bounded': 'base bounded',
        '--reset-area': 'areaCarry areaPair areaCarryReset areaPairReset',
        '--carry-area': 'base areaFull areaCarry areaPair',
        '--prefix-area': 'base areaFull areaNext areaFirst',
        '--cell-proof': 'base double cellsOnly cells',
        '--arm-wide': 'base sixteenInt stairInt afterBytes',
        '--arm-block': 'base dense aligned double',
        '--dense': 'base dense',
        '--cycles': 'base recent admit',
        '--prefix': 'base prefix predict',
        '--live-cycles': 'base predict prefix' if '--gate' in options else 'base recent prefix',
        '--binary': 'base prefix binary',
        '--check-cache': 'recent admit prefix predict binary',
        '--restart': 'base restart gate' if '--select' in options else 'base restart',
        '--deferred': 'base gate deferred',
        '--lazy': 'base deferred lazy',
        '--codec': 'base rle huffman combined',
        '--motion': 'base quiet bitmatch',
        '--cold': 'base delayed cold',
        '--first-use': 'base cold warm',
        '--receiver': 'base lazy huffman combined',
        '--raw': 'base tiny stored rgb',
        '--choose': 'base rgb choose direct',
        '--full-rgb': 'base fullrgb mixedrgb',
        '--pool': 'mixedrgb packed recycled patient',
        '--area': 'base mixedrgb wide wider',
        '--budget': 'recycled patient rolling wait',
        '--panels': 'base wider half threequarters',
        '--relative': 'threequarters relaxed relative lanesrgb',
        '--retina': 'base mixedrgb large handoff',
        '--sparse': 'base large thin screen',
        '--compress': 'base thin compact strict',
        '--pulse': 'base large handoff',
        '--typed': 'large handoff typed',
        '--ablation': 'base eager grace compact',
        '--partial-reuse': 'base lazy reuse skip',
        '--deadline': 'handoff fixed22 fixed50 fixed80',
        '--scroll-rgb': 'base mixedrgb viewportOnly viewport',
        '--blend': 'base blend indexed',
        '--ratio': 'base blend cap4 cap6',
        '--small-crop': 'base blend micro microZip',
        '--borrow': 'blend borrow view',
        '--strips': 'borrow split strip',
        '--cut': 'blend indexed retain learn',
        '--recover': 'indexed learn lower videoCrop',
        '--first-rgb': 'borrow firstRGB firstHold',
        '--first-area': 'borrow firstClean firstArea',
        '--first-seed': 'borrow firstArea firstSeed',
        '--continue': 'base stream bulk',
        '--continue-density': 'base resumeRefine density',
        '--continue-refine': 'base step resumeRefine',
        '--continue-step': 'base stream step',
        '--front-tight': 'base proof tight',
        '--front': 'base lazySeed hint proof',
        '--eval-hybrid': 'base evalDensity rgbAuto evalHybrid',
        '--eval-rgb': 'base rgbAlways rgbDetect rgbAuto',
        '--eval-chrome': 'base evalDensity',
        '--eval-large': 'base evalDensity evalLarge',
        '--factor': {'channels':'evalDensity upChannel', 'paired':'evalDensity upBand', 'fade':'base evalDensity upHint upBand', 'copy':'base release reseed', 'predict':'base reseed predictFull'}.get(
            os.getenv('RESEED_TRIAL'), 'base evalDensity release poolSeed combinedRelease'),
        '--phase-trial': 'base evalDensity bytePhase edgePhase',
        '--allocation': 'base evalDensity poolSeed',
        '--evaluation': 'base evalBulk evalDensity evalLate',
        '--eval-cost': 'base evalLazy evalProbe evalDensity',
        '--eval-crops': 'base localMatch' if os.getenv('LOCAL_ENCODE') else 'base adaptiveCrops fourCrops',
        '--retention': 'base fourCrops combinedCrops',
        '--adaptive-crops': 'base adaptiveCrops',
        '--cycle-crops': 'base reuseCrop two',
        '--cache-crops': 'base reuseCrop probeCrop',
        '--slots': 'base slots cachedSlots',
        '--visible': 'indexed visible',
        '--slot-control': 'indexed twin visible',
        '--initial-index': 'indexed initial initialText initialCopy',
        '--index-window': 'initialCopy refine extend bitEnd',
        '--png-index': 'base indexed bothLoop familyOne',
        '--generalize': 'base indexed afterSum splitLoop bothLoop',
        '--moving': 'base fastOverrun afterSum stepBack',
        **experiments,
        '--window': 'window',
        '--memory': 'prefix sliced predict binary',
    }
    variants = ['base', 'png', 'adaptive' if replay else 'history']
    for flag, names in groups.items():
        if flag in options:
            variants = names.split()
    if '--pixels' in options and '--parser' not in options:
        sys.exit('Pixel verification requires --parser')
    archive = subprocess.check_output(['git', 'archive', 'b0774960215e2ded4a014acd49fe7033bfb70cd4',
                                       'lib', 'package.json'], cwd=root)
    motion = {'quiet', 'bitmatch', 'cold', 'delayed', 'warm'}
    full = indexed | set('''fullrgb mixedrgb packed recycled patient wide wider rolling wait half
                  threequarters relaxed relative lanesrgb large handoff thin screen compact
                  strict typed fixed22 fixed50 fixed80 viewport viewportOnly blend cap4 cap6
                  micro microZip borrow view split strip firstRGB firstHold firstClean firstArea firstSeed'''.split())
    raw = {'rgb', 'tiny', 'stored', 'choose', 'direct'}
    if (raw | full).intersection(variants) and '--decode' in options and '--parser' not in options:
        sys.exit('Raw RGB requires --parser when using the kitty receiver')
    restart = {'restart', 'gate', 'deferred', 'lazy', 'combined', 'reuse', 'skip'}
    codecs = {'rle', 'huffman'}
    patches = {name: [] for name in motion | full | raw | restart | codecs | {'base'}}
    patches.update(alwaysWhole=[],givenText=[],givenBytes=[])
    patches.update(eager=[], grace=[], reuseCrop=[], probeCrop=[], two=[], slots=[], cachedSlots=[])
    patches.update(history=['png', 'history'], sliced=['prefix'], window=['predict'])
    evaluation=bool(options & {'--factor','--phase-trial','--allocation','--eval-hybrid','--eval-chrome','--evaluation','--eval-large','--eval-cost'})
    continuation = evaluation or bool(options & {'--continue','--continue-step','--continue-refine','--continue-density'})
    for variant in variants:
        work = pathlib.Path(tmp) / variant
        work.mkdir()
        subprocess.run(['tar', 'xf', '-'], input=archive, cwd=work, check=True)
        (work/'node_modules').symlink_to(root/'node_modules')
        if options & {'--prefix-area','--carry-area','--reset-area'} and variant!='base':
            from partial_worker import install
            install(work,dict(areaFull='bound',areaNext='adaptive',areaFirst='first',areaCarry='carry',areaPair='pair')[variant.removesuffix('Reset')])
            if variant.endswith('Reset'):
                edit(work/'lib/kitty.js', ('export function resetFrameCache() {',
                  'export function resetFrameCache() { worker?.postMessage({resetRatio:true});'))
                edit(work/'lib/png-patch.js',
                    ('discard, close }) => {','discard, close, resetRatio }) => {\n  if (resetRatio) { ratio=1; return; }'))
            patches[variant]=[]
            edit(work/'lib/png-patch.js',
                 ('    const pixels = inflateSync(payload.subarray(0,n)', '    const t=performance.now(), pixels = inflateSync(payload.subarray(0,n)'),
                 ('    const lines = Math.floor(pixels.length/stride);', '''    workerData[3]++;
    workerData[2]+=pixels.length;
    workerData[5]+=Math.round(1000*(performance.now()-t));
    const lines = Math.floor(pixels.length/stride);'''))
        if '--cell-proof' in options and variant!='base':
            from band_proof import install_band
            install_band(work,variant)
            patches[variant]=[]
        if options & {'--arm-block','--arm-wide'} and variant!='base':
            from arm_block import install
            install(work,variant)
            patches[variant]=[]
        use_rgb = ('--eval-rgb' in options and variant!='base' or
                   '--eval-hybrid' in options and variant in ('rgbAuto','evalHybrid'))
        if use_rgb:
            patches[variant]=[]
        if continuation and variant not in ('base','rgbAuto','evalHybrid'):
            from continue_lab import install
            # 'refine' already selects a different indexed decoder in this harness.
            assert variant not in full | raw | motion | restart | codecs
            if evaluation:
                if variant=='upChannel':
                    from channel_proof import build
                elif variant in ('upHint','upBand'):
                    from up_band import build
                elif '--factor' in options and variant in ('release','combinedRelease'):
                    from factor import build
                elif '--phase-trial' in options and variant!='evalDensity':
                    from edge_phase import build
                elif variant=='poolSeed':
                    from allocation import build
                else:
                    from evaluation import build
                if variant in ('reseed','predictFull'):
                    import reseed
                    (reseed.predict if variant=='predictFull' else reseed.build)(work,edit)
                else:
                    build(work,variant,True)
            else:
                install(work,'refine' if variant=='resumeRefine' else variant,True)
            patches[variant]=[]
        if options & {'--front','--front-tight'} and variant != 'base':
            from front_lab import install
            install(work,variant,True)
            patches[variant]=[]
        if 'CAPTURE_SHM' in os.environ:
            assert '--shm' in options and '--lockstep' in options and rounds == 1
            edit(work/'lib/mac-shm.js', ('function write(name, bytes) {',
                'function write(name, bytes) { (globalThis.capture ??= new Map()).set(name, Buffer.from(bytes));'))
        if variant=='localMatch':
            # The prepared Worker is identical to the isolated timing candidate.
            source=pathlib.Path(os.environ['LOCAL_ENCODE'])/'match/lib'
            for module in ('png-patch.js','local-encode.mjs'):
                (work/'lib'/module).write_bytes((source/module).read_bytes())
            patches[variant]=[]
        if variant in ('adaptiveCrops','fourCrops','combinedCrops'):
            patches[variant] = []
            for module in ('kitty.js', 'png-patch.js'):
                (work/'lib'/module).write_bytes((root/'lib'/module).read_bytes())
            if variant != 'adaptiveCrops':
                from retention import build
                build(work/'trial',variant.removesuffix('Crops')).replace(work/'lib/png-patch.js')
            edit(work/'lib/png-patch.js', ('if (saved) return copyBytes(saved);',
                'if (saved) { workerData[3]++; return copyBytes(saved); }'))
        for patch in patches.get(variant, [variant]):
            subprocess.run(['git', 'apply', here/(patch+'.patch')], cwd=work, check=True)
        if '--independent' in options:
            edit(work/'lib/kitty.js', ('export function resetFrameCache() {',
                  'export function resetFrameCache() { stopComparison();'))
        if variant in ('eager','grace'):
            edit(work/'lib/kitty.js',
                 ('  const eligible = partial && !discarding && !fast && !scrolled', '''  const smallMotion = local && data.length < 256*1024;
  const eligible = partial && !discarding && (!fast || smallMotion) && !scrolled'''),
                 ("data.startsWith('iVBORw0KGgo') && comparisonDue(data, now);",
                  "data.startsWith('iVBORw0KGgo') && (smallMotion || comparisonDue(data, now));"))
            if variant == 'grace':
                edit(work/'lib/kitty.js',
                     ('let worker, comparing = null,', 'let grace = 0;\nlet worker, comparing = null,'),
                     ('  outputFrame(frame, patches, decoded);', '''  if (patches && frame.length < 256*1024) grace = 2;
  else if (grace) grace--;
  outputFrame(frame, patches, decoded);'''),
                     ('const smallMotion = local &&', 'const smallMotion = local && grace > 0 &&'),
                     ('  fullSentAt = fullLatency = lastArrival', '  grace = 0; fullSentAt = fullLatency = lastArrival'),
                     ('  if (now - lastArrival >= 250) {', '  if (now - lastArrival >= 250) { grace = 0;'))
        if variant in ('alwaysWhole','givenText','givenBytes'):
            assert replay and '--timeline' in options and '--shm' in options
            decision='undefined' if variant=='alwaysWhole' else 'globalThis.cropPlan()'
            edit(work/'lib/kitty.js',('  const overlap = shmConfirmed',
                '  return outputFrame(data,'+decision+');\n  const overlap = shmConfirmed'))
        if variant in motion:
            from motion_study import install
            install(work, variant, edit)
        if variant in retry_methods:
            from retry_probe import install
            install(work/'lib/kitty.js',variant,edit)
        if variant in full and not options & (retry_groups | {'--png-index','--crop-plan','--arm-index','--arm-return'}):
            from whole_sender import install
            install(work, 'indexed' if variant in precision or variant in ('visible','twin') else variant, edit)
        if use_rgb:
            from evaluation_rgb import build
            build(work,'rgbAuto' if variant=='evalHybrid' else variant,edit)
            if variant=='evalHybrid':
                from evaluation import build
                build(work,'evalDensity',True)
                # Choose before reading the prefix. A requested RGB output
                # needs the entire candidate, so skip the early exit.
                edit(work/'lib/png-patch.js',
                     ("pair(pendingSeed,data,'density',","pair(pendingSeed,data,useRGB?'bulk':'density',"))
        if variant in ('afterMotion','directMotion'):
            from rgb_motion import install
            install(work/'lib/kitty.js',variant,edit)
        if options & {'--budget','--deadline'}:
            edit(work/'lib/kitty.js', ('      supersedeComparison();', '      globalThis.aborts++; supersedeComparison();'))
        if '--panel-profiles' in options:
            assert '--relative' in options
            if variant in ('relative','lanesrgb'):
                target = pathlib.Path(os.environ['PROFILE_DIR']).resolve()/variant
                env = dict(os.environ, PROFILE_WORKER=(work/'lib/png-patch.js').as_uri())
                subprocess.run(['node', here/'profile-scenes.mjs', clip, target], check=True, env=env)
            continue
        if variant in raw:
            from raw_crop import install
            install(work, variant, edit)
        if variant == 'window':
            edit(work/'lib/kitty.js',
                 ('const tags = [];', 'const tags = []; let remaining = 0;'),
                 ('recent.length = tags.length = 0;', 'recent.length = tags.length = remaining = 0;'),
                 ('    if (hit) {', '    if (hit) { remaining = 8;'),
                 ('  if (patches && !seen && recent.length >= 3) return;',
                  '  if (remaining) remaining--; else if (patches && !seen && recent.length >= 4) return;'))
        if memory:
            with (work/'lib/kitty.js').open('a') as out:
                out.write('\nexport { clearRecent, rememberRecent, retained };\n')
            if variant == 'sliced':
                edit(work/'lib/kitty.js', ("Buffer.from(data.slice(prefix), 'latin1').toString('latin1')",
                                           "data.slice(prefix)"))
        edit(work/'lib/kitty.js',
             ('{ execArgv: [] }', '{ execArgv: [], workerData: globalThis.counts }'),
             ('function traceOutput(details) {', 'function traceOutput(details) { globalThis.sent(details, lastFrameData);'))
        if variant in ('window', 'recent', 'admit', 'prefix', 'predict', 'binary'):
            edit(work/'lib/kitty.js',
                 ('  retained += size;', '  retained += size; globalThis.peak = Math.max(globalThis.peak, retained);'),
                 ('    if (hit) {', '    if (hit) { globalThis.reused++;'))
        worker = work/'lib/png-patch.js'
        continuing = continuation and variant not in ('base','rgbAuto')
        call = 'decode(data,ready?.frame,ready)' if evaluation else 'decode(data,ready?.frame)'
        edit(worker, ("import { parentPort }", "import { parentPort, workerData }"),
             (f'    frame = {call};',f'    workerData[0]++; frame = {call};') if continuing else
             ('    frame = decode(data);', '    workerData[0]++; frame = decode(data);') if not options & {'--prefix-area','--carry-area','--reset-area'} or variant=='base'
             else ('    frame = decode(data,eligible?ratio:1);', '    workerData[0]++; frame = decode(data,eligible?ratio:1);'),
             ('    delta = deltas.fill(0);', '    workerData[1]++; delta = deltas.fill(0);'))
        if continuing:
            # Full streams also pass through validated. Do not charge two
            # overlapping wall times as CPU. Use process.cpuUsage for totals.
            edit(worker, ('  if (pixels.length !== size)', '  workerData[4]++; if (pixels.length !== size)'))
        elif replay or options & {'--live-cycles', '--stream'}:
            edit(worker, ('  const pixels = inflateSync(', '  const start = performance.now(); const pixels = inflateSync('),
                 ('  if (pixels.length !== size)', '  workerData[4]++; workerData[5] += Math.round(1000 * (performance.now() - start)); if (pixels.length !== size)'))
        if variant in ('png', 'history'):
            edit(worker, ('  const x = width >> 2, y = height >> 2;', '  workerData[2]++; const x = width >> 2, y = height >> 2;'),
                 ('denseCenter(old, pixels, width, height, stride, ch)) return;',
                  'denseCenter(old, pixels, width, height, stride, ch)) { workerData[3]++; return; }'))
        if variant in indexed:
            from restart import build
            build(work, variant if variant in precision else 'skip')
            if variant == 'initialCopy' or variant in windows:
                edit(worker, ('source:saved, compressed:null, known:0,',
                    'source:saved, compressed:!prior && !saved && compressed>=131072 ? Buffer.from(stream) : null, known:0,'))
            if variant in windows:
                helper=work/'lib/restart.mjs'
                if variant=='refine':
                    edit(helper, ('  base.limit = n;', '''  for (let stride=step>>1; stride>=256; stride>>=1) {
    if (n+stride<=Math.min(data.length,previous.length) &&
        !data.compare(previous,n,n+stride,n,n+stride)) n+=stride;
  }
  base.limit = n;'''))
                else:
                    edit(helper, ('indexBlocks(base.compressed, base.limit)',
                         'indexBlocks(base.compressed, Math.min(base.compressed.length,base.limit+32768))'))
                if variant=='bitEnd':
                    edit(helper, ('    !data.compare(previous,0,Math.ceil(p.bit/8),0,Math.ceil(p.bit/8)));',
                        '''    !data.compare(previous,0,p.bit>>>3,0,p.bit>>>3) &&
    !((data[p.bit>>>3]^previous[p.bit>>>3]) & ((1<<(p.bit&7))-1)));'''))
            if variant == 'retain':
                edit(worker, ('    if (!patch) base = frame;', '''    if (!patch) {
      base = frame;
      if (base && wireSize >= 192*1024)
        base.compressed = unpackIDAT(Buffer.from(data.buffer || data, data.buffer ? data.byteOffset : 'base64', data.byteLength));
    }'''))
            elif variant in ('learn','lower','videoCrop'):
                edit(worker, ('    release(patch ? frame : base);', '''    // A successful candidate can donate only the byte-equal prefix.
    if (patch?.length && !base.source && !base.compressed && wireSize >= 192*1024) {
      const first = Math.min(...patch.map(p => p.row));
      const bytes = first * Math.floor(frame.height / rows) * frame.stride;
      if (first*4 >= rows && bytes && !base.pixels.compare(frame.pixels,0,bytes,0,bytes)) {
        base.verified = bytes;
        base.compressed = unpackIDAT(typeof data === 'string' ? Buffer.from(data,'base64') :
          Buffer.from(data.buffer,data.byteOffset,data.byteLength));
      }
    }
    release(patch ? frame : base);'''))
                edit(work/'lib/restart.mjs',
                     ('blocks.filter(p => p.out < base.pixels.length',
                      'blocks.filter(p => p.out <= (base.verified ?? Infinity) && p.out < base.pixels.length'))
                if variant in ('lower','videoCrop'):
                    gate = 'first*2 >= rows' if variant == 'lower' else 'first*4 >= rows && patch.length === 1 && patch[0].rgb'
                    edit(worker, ('first*4 >= rows && bytes',gate+' && bytes'))
        if variant in ('slots','cachedSlots','visible'):
            edit(work/'lib/kitty.js',
                 ('function rememberFrame(data, patches) {', '''let visibleCrops;
function rememberFrame(data, patches) {
  visibleCrops = patches?.length > 1 && !_dedupDisabled && !unanswered &&
    patches.reduce((n,p) => n+p.data.length,0) <= 256*1024 ? patches : null;'''),
                 ('lastCrops?.length > 1 &&', 'visibleCrops?.length > 1 &&'),
                 ('prev = reuse && lastCrops[i]', 'prev = reuse && visibleCrops[i]'),
                 ('function recoverPlacement() {','function recoverPlacement() { visibleCrops=null;'),
                 ('export function resetFrameCache() {','export function resetFrameCache() { visibleCrops=null;'),
                 ('else frameExpiry = setTimeout(() => {','else frameExpiry = setTimeout(() => { visibleCrops=null;'))
        if variant in ('reuseCrop','probeCrop','cachedSlots','two'):
            from crop_cache import install
            install(worker,variant,edit)
            if variant == 'two':
                from crop_cache import older_crop
                older_crop(worker, variant, instrument=True)
        if variant in codecs | restart:
            from restart import build
            build(work, variant)
        if variant in restart or variant in indexed:
            edit(work/'lib/restart.mjs',
                 ('  return pixels;', '  globalThis.resumed(); return pixels;'))
            with worker.open('a') as out:
                out.write('\nglobalThis.resumed = () => workerData[3]++;\n')
        if '--timeline' in options:
            from timeline import instrument
            instrument(work, edit)
            if options & {'--prefix-area','--carry-area','--reset-area'} and variant!='base':
                edit(worker, ('    record(eventId,2);\n    patch = frame ', '    patch = frame '),
                     ('    let needed=eligible', '    record(eventId,2);\n    let needed=eligible'))
            if variant.startswith(('family','sparse','hint')) or variant.endswith('Seven'):
                edit(worker, ('  parentPort.postMessage(','''  record(eventId,5,0,(base?.family?.reserved||0)/1000);
  parentPort.postMessage('''))

            if '--first-seed' in options or '--count-images' in options:
                assert options & {'--reset-area','--carry-area','--prefix-area','--cell-proof','--arm-wide','--arm-block','--crop-plan','--first-seed','--blend','--generalize','--png-index','--slots','--visible','--slot-control','--initial-index','--index-window',*experiments}
                # This counter is unused by these groups. Count actual zlib output,
                # excluding the verified prefix copied or retained on restart.
                edit(worker, ('workerData[4]++;', 'workerData[2] += size; workerData[4]++;'))
                if variant in indexed:
                    edit(work/'lib/restart.mjs', ('globalThis.resumed();','globalThis.resumed(point.out);'))
                    edit(worker, ('globalThis.resumed = () => workerData[3]++;',
                                  'globalThis.resumed = n => { workerData[2] -= n; workerData[3]++; };'))
                edit(work/'lib/kitty.js', ('images: images.length, queuedBytes:', """images: images.length,
    png: images.filter(x => !x.rgb).length,
    pngCells: images.reduce((n,x) => n + (x.rgb ? 0 : x.cols*x.rows), 0),
    rgb: images.filter(x => x.rgb).length, queuedBytes:"""))
    if '--tracking' in options:
        assert '--stream' in options and '--full-rgb' in options
        variants = ['base','fullrgb']
    if options & {'--build-only','--panel-profiles'}:
        sys.exit(0)
    env = dict(PATH=os.environ['PATH'], HOME=tmp, CASTY_TRANSPORT='file',
               CASTY_TEST_HEADLESS_SHELL=os.environ.get('CASTY_TEST_HEADLESS_SHELL', ''))
    if '--factor' in options:
        env['MEASURE_PEAK']='1'
    if '--eval-chrome' in options:
        env['EVAL_CPU']='1'
    if '--shm' in options:
        assert (replay or '--stream' in options) and '--parser' in options and '--decode' in options
        env['CASTY_TRANSPORT'] = 'shm'
    if os.environ.get('FHD'):
        env['FHD'] = '1'
    if '--retina' in options or os.environ.get('RETINA'):
        env['RETINA'] = '1'
    if options & {'--pulse','--typed','--deadline'}:
        env['PULSE'] = '1'
    if options & {'--budget','--deadline'}:
        env['BUDGET'] = '1'
    if options & {'--scroll-rgb','--blend','--generalize','--visible','--slot-control','--precise','--overrun','--ratio','--borrow','--strips'}:
        env['SCROLL_RGB']='1'
        env['WHEEL_HZ']=os.environ.get('WHEEL_HZ','24')
        if '--stripe' in options:
            env['WHEEL_STRIPE']='1'
    if '--mixed' in sys.argv:
        env['MIXED'] = '1'
    if '--receiver' in sys.argv or '--decode' in sys.argv:
        env['KITTY_BIN'] = os.environ['KITTY_BIN']
        if '--parser' in sys.argv:
            env['KITTY_PARSER'] = '1'
        if '--pixels' in sys.argv:
            env['KITTY_PIXELS'] = '1'
    if replay:
        if '--lockstep' in options:
            assert '--pixels' in options and options & {'--factor','--phase-trial','--allocation','--eval-hybrid','--eval-rgb','--evaluation','--eval-large','--eval-cost','--eval-crops','--continue-density','--continue-refine','--continue-step','--continue','--front','--front-tight','--retention','--adaptive-crops','--reset-area','--carry-area','--prefix-area','--cell-proof','--arm-wide','--arm-block','--crop-plan','--cut','--recover','--cache-crops','--slots','--visible','--png-index',*experiments}
            env['LOCKSTEP']='1'
        if '--timeline' in options:
            assert '--parser' in options and '--decode' in options
            env['TIMELINE']='1'
            if '--first-seed' in options or '--count-images' in options:
                env['COUNT_IMAGES']='1'
            if '--parser-spans' in options:
                env['PARSER_SPANS']='1'
        if options & {'--cut','--recover'}:
            env['CUT']='1'
            if '--recover' in options:
                env['RECOVER']='1'
            if '--settle' in options:
                env['SETTLE']='1'
        if '--cycles' in sys.argv or '--prefix' in sys.argv or '--binary' in sys.argv:
            env['CYCLES'] = '1'
        if options & {'--lane-sparse','--lane-spread','--lane-ridge','--lane-refine','--lane-middle','--lane-late','--lane-wait','--lane-probe'}:env['LANE_STUDY']='1'
        if '--lane-refine' in options:env['LATE_START']='1'
        env['SCENES'] = os.environ.get('SCENES', '')
        if '--long-motion' in options:
            assert options & {'--seed-area','--wake-motion','--evaluation'}
            env['LONG_MOTION']='1'
        if '--long-reference' in options:
            assert 'RETINA' not in env and 'FHD' not in env
            env['LONG_BADGES']='1'
        if '--short-motion' in options:
            assert options & {'--flat-retry','--guard-retry'}
            env['SHORT_MOTION']='1'
        env['ACK_MS'] = os.environ.get('ACK_MS', '12')
        env['HZ'] = os.environ.get('HZ', '24')
        env['REPEATS'] = os.environ.get('REPEATS', '1')
    if '--control' in sys.argv[3:]:
        variants = ['png']
        env['VIDEO_ONLY'] = '1'
    if '--probe-jit' in options:
        assert '--jit' in options and '--lane-spread' in options
        variants=['laneView']
        env['PROBE_JIT']='1'
    for i in range(rounds):
        offset = i % len(variants)
        for name in variants[offset:] + variants[:offset]:
            if name in ('givenText','givenBytes'):
                env['CROP_PLAN']=name
            else:
                env.pop('CROP_PLAN',None)
            if '--tracking' in options:
                if (i % 4) in (1,2):
                    env['LEAN'] = '1'
                else:
                    env.pop('LEAN',None)
            trace = '--jit' in sys.argv[3:]
            flags = ['--trace-opt', '--trace-deopt', '--trace-file-names'] if trace else []
            if '--profile' in sys.argv:
                assert not trace
                profiles = pathlib.Path(os.environ['PROFILE_DIR']).resolve()
                profiles.mkdir(exist_ok=True)
                flags = ['--cpu-prof', '--cpu-prof-interval=250', '--cpu-prof-dir='+str(profiles),
                         '--cpu-prof-name='+name+'-'+str(i)+'.cpuprofile']
            script = here / ('replay.mjs' if replay else 'live.mjs')
            if '--stream' in options:
                assert '--parser' in options and '--decode' in options
                script = here/'stream.mjs'
                env['WHEEL_HZ']=os.environ.get('WHEEL_HZ','24')
                if '--lean' in options:
                    env['LEAN'] = '1'
                if '--stagger' in options:
                    env['STAGGER'] = '1'
                env['SCENES'] = os.environ.get('SCENES','film,mini')
            if '--live-cycles' in sys.argv:
                script = here/'live-cycles.mjs'
            if '--check-cache' in sys.argv:
                script = here/'check-replay.mjs'
            if memory:
                script = here/'cache-memory.mjs'
                flags = ['--expose-gc']
            if 'CAPTURE_SHM' in os.environ:
                env['CAPTURE_SHM'] = str(pathlib.Path(os.environ['CAPTURE_SHM']).resolve()/name)
            result = subprocess.check_output(['node', *flags, script, clip],
                                             cwd=pathlib.Path(tmp)/name, env=env, timeout=60)
            if '--probe-jit' in options:
                from probe_jit import extract
                print(json.dumps(extract(result.decode(),i+1)),flush=True)
            elif trace:
                for line in result.decode().splitlines():
                    if 'png-patch.js' in line and ('bailout' in line or 'completed optimizing' in line):
                        print(name, line.replace(tmp, '<lab>'))
            else:
                label = name+'-lean' if '--tracking' in options and 'LEAN' in env else name
                row=json.loads(result)
                if continuation and name not in ('base','rgbAuto'):
                    for scene in row.values():
                        scene['inflateUs']=None
                print(json.dumps(dict(run=i+1, variant=label, **row)), flush=True)
