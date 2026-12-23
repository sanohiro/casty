"""Test one speculative comparison per local PNG cooldown, on a new match."""
def install(kitty,mode,edit):
    # Offsets are in Base64 characters. A probe never proves pixel equality.
    lane=mode if mode.startswith('lane') else None
    if lane:mode='alignBands'
    wake=mode if mode.startswith('wake') else None
    if wake:
        mode='skipWatch'
    band=mode[:-5] if mode.endswith('Bands') else None
    if band:
        mode='skipWatch'
    skip=mode if mode.startswith('skip') else None
    if skip:
        mode='allWindows'
    windows=mode if mode.endswith('Windows') else None
    if windows:
        mode='sampleChain'
    strict=mode in ('quietThree','quietSurge')
    quiet=strict or mode in ('quietPair','quietPeak')
    peak=mode in ('quietPeak','quietSurge')
    if quiet:
        mode='sampleChain'
    code={
        'sample64':'const offset=65536;',
        'sampleQuarter':'const offset=Math.floor(Math.min(data.length,lastFrameData.length)/4);',
        'sampleChain':'''const limit=Math.min(data.length,lastFrameData.length);
  let depth=0;
  for(let i=65536;i+32<=limit;i*=2){
    if (!lastFrameData.startsWith(data.slice(i,i+32),i)) break;
    depth++;
  }
  return depth;''',
    }[mode]
    if mode!='sampleChain':
        code+='''
  return data.length>=offset+32 && lastFrameData.startsWith(data.slice(offset,offset+32),offset) ? 1 : 0;'''
    edit(kitty,
        ("probe = !patches && transport === 'inline' && fullLatency >= 30 ? {",
         """probe = !patches && transport !== 'inline' && fullLatency>=5 && !unanswered &&
      frame.length>=256*1024 ? {local:true, depth:localDepth(frame)} :
      !patches && transport === 'inline' && fullLatency >= 30 ? {"""),
        ('function samePrefix(data) {','function localDepth(data) {\n  '+code+'\n}\n\nfunction samePrefix(data) {'),
        ('  if (!probe || !worker || overlays.length || fullLatency < 30 || unanswered) return false;',"""  if (probe?.local) {
    if (!worker || overlays.length || fullLatency<5 || unanswered) return false;
    const depth=localDepth(data);
    const increased=depth>probe.depth;
    probe.depth=depth;
    return increased;
  }
  if (!probe || !worker || overlays.length || fullLatency < 30 || unanswered) return false;"""))

    if quiet:
        edit(kitty,
            ('{local:true, depth:localDepth(frame)}','{local:true, depth:localDepth(frame), quiet:0, peak:0}'),
            ('    return increased;', '''    const change=Math.abs(data.length-lastFrameData.length)/data.length;
    const threshold=USE_PEAK && probe.peak>0.005 ? 0.0005 : 0.0002;
    probe.quiet=change<threshold ? probe.quiet+1 : 0;
    probe.peak=Math.max(change,probe.peak*0.8);
    return increased || probe.quiet>=2;'''.replace('USE_PEAK','true' if peak else 'false')))

        if strict:
            edit(kitty,('probe.quiet>=2','probe.quiet>=3'),('probe.peak>0.005','probe.peak>0.0125'))

    if windows:
        from shutil import copyfile
        from pathlib import Path
        copyfile(Path(__file__).with_name('probe-window.mjs'),kitty.with_name('probe-window.mjs'))
        need=3 if windows=='allWindows' else 2
        radius=128 if windows=='smallWindows' else 512
        edit(kitty,('function localDepth(data) {',"""import {windowMatch} from './probe-window.mjs';
function localDepth(data) {"""),
             ('    return increased;',f'''    if (increased) return true;
    if (Math.abs(data.length-lastFrameData.length)>data.length*0.002) return false;
    let hits=0;
    for (let q=1;q<=3;q++) {{
      if (windowMatch(data,lastFrameData,q,{radius}) && ++hits==={need}) return true;
      if (hits+3-q<{need}) break;
    }}
    return false;'''))

    if skip:
        # Create the Worker as usual. Start the first comparison from the
        # last full frame after a match, timeout or small input.
        size=768 if skip=='skipLarge' else 256
        delay=1250 if skip in ('skipLong','skipWatch') else 500
        edit(kitty,('function comparisonDue(data, now) {',f'''let waitSeed=0;
function comparisonDue(data, now) {{
  if (worker && !lastFrameData && transport!=='inline' && data.length>={size}*1024)
    waitSeed=now+{delay};
  if (waitSeed && !seeded && !retryAfter && worker && lastFrameData &&
      transport!=='inline' && !overlays.length && data.length>={size}*1024 && now<waitSeed) {{
    if (localDepth(data)<2) {{
      if (Math.abs(data.length-lastFrameData.length)>data.length*0.002) return false;
      let hits=0;
      for (let q=1;q<=3;q++) if (windowMatch(data,lastFrameData,q)) hits++;
      if (hits<3) return false;
    }}
  }}
  if (lastFrameData) waitSeed=0;'''),
             ('      current.postMessage({ seed: data });',f'''      if (local && data.length>={size}*1024) {{
        waitSeed=now+{delay};
        return;
      }}
      current.postMessage({{ seed: data }});'''),
             ('    retryAfter = backoff = costlyComparisons = 0;', '    waitSeed = retryAfter = backoff = costlyComparisons = 0;'),
             ('  rapidFrames = retryAfter = backoff = costlyComparisons = 0;', '  waitSeed = rapidFrames = retryAfter = backoff = costlyComparisons = 0;'))

        if skip in ('skipDense','skipWatch'):
            edit(kitty,('let waitSeed=0;', '''let waitSeed=0;
const pngHeader=Buffer.allocUnsafe(24);
function denseSeed(data) {
  if (data.length<256*1024 || pngHeader.write(data.slice(0,32),0,'base64')!==24) return false;
  const area=pngHeader.readUInt32BE(16)*pngHeader.readUInt32BE(20);
  return area>0 && data.length>=0.85*area;
}'''),
                 ("transport!=='inline' && data.length>=256*1024)", "transport!=='inline' && denseSeed(data))"),
                 ('!overlays.length && data.length>=256*1024 && now<waitSeed', '!overlays.length && now<waitSeed && denseSeed(data)'),
                 ('if (local && data.length>=256*1024) {','if (local && denseSeed(data)) {'))

    if band:
        copyfile(Path(__file__).with_name('probe-bands.mjs'),kitty.with_name('probe-bands.mjs'))
        edit(kitty,("import {windowMatch}", "import {edgeMatch} from './probe-bands.mjs';\nimport {windowMatch}"),
             ('if (hits<3) return false;',f"if (hits<3 && !edgeMatch(data,lastFrameData,'{band}')) return false;"),
             ('      if (hits+3-q<3) break;\n    }\n    return false;',
              f"      if (hits+3-q<3) break;\n    }}\n    return edgeMatch(data,lastFrameData,'{band}');"))

        if band in ('pooled','split','align','strict','wide'):
            copyfile(Path(__file__).with_name('probe-shifts.mjs'),kitty.with_name('probe-bands.mjs'))
            copyfile(Path(__file__).with_name('window-native.mjs'),kitty.with_name('probe-window.mjs'))
        if band in ('align','strict','wide'):
            copyfile(Path(__file__).with_name('probe-rebase.mjs'),kitty.with_name('probe-rebase.mjs'))
            edit(kitty.with_name('probe-bands.mjs'),
                 ('export function edgeMatch', "import {shiftedGroup} from './probe-rebase.mjs';\nexport function edgeMatch"),
                 ("return Math.abs(a.length-b.length)<=a.length*0.0006 && clustered(a,b,mode!=='pooled');",
                  '''const diff=Math.abs(a.length-b.length);
  if(diff<=a.length*0.0006 && clustered(a,b))return true;
  return diff<=a.length*0.002 && shiftedGroup(a,b,mode==='strict'?6:5,mode==='wide');'''))
        if band=='history':
            copyfile(Path(__file__).with_name('probe-history.mjs'),kitty.with_name('probe-history.mjs'))
            copyfile(Path(__file__).with_name('window-native.mjs'),kitty.with_name('probe-window.mjs'))
            edit(kitty,('function comparisonDue(data, now) {', '''function comparisonDue(data, now) {
  if (!lastFrameData || Math.abs(data.length-lastFrameData.length)>data.length*0.002) resetBandHistory();'''),
                 ("import {edgeMatch} from './probe-bands.mjs';",
                        "import {edgeMatch,resetBandHistory} from './probe-history.mjs';"),
                 ('    waitSeed = retryAfter = backoff = costlyComparisons = 0;',
                  '    resetBandHistory(); waitSeed = retryAfter = backoff = costlyComparisons = 0;'),
                 ('  waitSeed = rapidFrames = retryAfter = backoff = costlyComparisons = 0;',
                  '  resetBandHistory(); waitSeed = rapidFrames = retryAfter = backoff = costlyComparisons = 0;'),
                 ('  if (lastFrameData) waitSeed=0;', '  if (lastFrameData) waitSeed=0;\n  if (!probe?.local) resetBandHistory();'))

    if wake:
        copyfile(Path(__file__).with_name('window-native.mjs'),kitty.with_name('probe-window.mjs'))
        # A possible return to broad motion can only send the original PNG.
        condition={
            'wakeSize':'return Math.abs(data.length-lastFrameData.length)>data.length*0.002;',
            'wakeNone':'''for(let j=1;j<=15;j++)if(windowMatch(data,lastFrameData,j/4))return false;
  return true;''',
            'wakeQuick':'''if(Math.abs(data.length-lastFrameData.length)<=data.length*0.001)return false;
  for(let j=1;j<=3;j++)if(windowMatch(data,lastFrameData,j))return false;
  return true;''',
        }[wake]
        edit(kitty,('function comparisonDue(data, now) {', '''function likelyPlayback(data) {
  if (localDepth(data)) return false;
  '''+condition+'''
}
function comparisonDue(data, now) {
  if (seeded && overlays.length && transport!=='inline' && lastFrameData &&
      denseSeed(data) && likelyPlayback(data)) {
    waitSeed=now+1250;
    retryAfter=backoff=costlyComparisons=0;
    probe=null;
    return false;
  }'''))

    if lane:
        from row_probe import install as sample
        sample(kitty,lane,edit)
