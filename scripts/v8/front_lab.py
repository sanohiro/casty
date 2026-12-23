"""Apply a local-only admission experiment to a temporary b077496 checkout."""
from pathlib import Path

here = Path(__file__).resolve().parent


def install(work, mode, stats=False):
    path = work/'lib/png-patch.js'
    (work/'lib/front.mjs').write_bytes((here/'front.mjs').read_bytes())
    if mode=='short':
        # The offline sweep suggested 27%. Keep 30% as a separate control
        # because the amount of input needed for eleven cell rows varies.
        front = work/'lib/front.mjs'
        front.write_text(front.read_text().replace('? 0.30 :', '? 0.27 :'))
        mode = 'tight'
    if mode=='byte':
        # A single unequal byte proves a mismatch. Keep the full span
        # comparison for flat areas where that first byte agrees.
        front = work/'lib/front.mjs'
        front.write_text(front.read_text().replace('if (a.compare(b,x,x+30,x,x+30) &&',
            'if ((a[x]!==b[x] || a.compare(b,x,x+30,x,x+30)) &&'))
        mode = 'tight'
    code = path.read_text()
    # Keep the original compressed seed until a comparison arrives. After a
    # rejection the caller owns the transferred bytes, so keep a private seed
    # in case a new candidate arrives before the usual backoff discard.
    code = code.replace('let base;', """import {reject} from './front.mjs';
let pendingSeed;
let base;""").replace('      base = seed ? decode(seed) : null;', '''      pendingSeed = seed;
      base = null;''')
    count = 'n => { workerData[2]++; workerData[3]+=n; }' if stats else 'undefined'
    probe = f"reject(pendingSeed,data,'{mode}',{count})" if mode!='lazySeed' else 'false'
    code = code.replace('    frame = decode(data);',f'''    if (local && cols===128 && rows===40 && {probe}) {{
      pendingSeed = Buffer.from(data).toString('base64');
      patch = null;
    }} else {{
    if (pendingSeed) {{
      base = decode(pendingSeed);
      pendingSeed = null;
    }}
    frame = decode(data);''').replace('    if (!patch) base = frame;', '''    if (!patch) base = frame;
    }''').replace('  } catch {\n    release(frame);', '''  } catch {
    pendingSeed = null;
    release(frame);''')
    if mode=='tight':
        # The input buffer goes back to the sender. Copy just the PNG bytes
        # instead of encoding a fresh base64 string before the likely discard.
        code = code.replace("pendingSeed = Buffer.from(data).toString('base64');", "pendingSeed = Buffer.from(data);")
    assert code.count('pendingSeed = null;')==2
    path.write_text(code)


if __name__ == '__main__':
    import shutil
    import sys
    root = Path(sys.argv[1])
    for mode in ['proof','tight','byte','short']:
        dest=root/mode
        (dest/'lib').mkdir(parents=True)
        shutil.copy(here.parents[1]/'kit/base/lib/png-patch.js',dest/'lib')
        (dest/'package.json').write_text('{"type":"module"}')
        install(dest,mode)
