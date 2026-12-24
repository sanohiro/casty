"""Generate independent single-channel checks in an existing up-channel lab."""
from pathlib import Path
import sys

lab = Path(sys.argv[1])
review = (lab / 'channel-review.mjs').read_text()
# Keep the original PNG encoder, five pair calls and six real Workers.
prefix = review[:review.index('  for (const name of')]
suffix = review[review.index('} finally {'):]
cases = """
  for (const red of [false,true]) {
    const b=Buffer.from(a);
    for (let i=2;i<240*3*w;i+=3) b[i]=0;
    if (red) for (const x of [0,w/2,w-1]) b[3*x]=0;
    const left=encode(a,up,w,h),right=encode(b,up,w,h);
    const stops=[];
    for (const m of modules) {
      const result=await m.pair(left.png.toString('base64'),right.png,'density');
      stops.push(!!result.skip);
    }
    const patch=await compare(left.png,right.png);
    const counts=[1,2,3].map(c=>modules.at(-1).upBound(
      inflateSync(left.z),inflateSync(right.z),w,h,c));
    assert.equal(patch,false);
    assert.equal(stops.at(-1),!red);
    assert.deepEqual(counts,[red?2:0,0,1408]);
    log({red,counts,stops,patch});
  }
"""
(lab / 'channel-extra.mjs').write_text(prefix + cases + suffix)

# Exercise the generated implementation itself at every channel offset.
source = Path('scripts/v8/up-invariants.mjs').read_text()
for c in (1, 2, 3):
    test = source[:source.index('import {upBound')] + (
        "import {upBound} from './upChannel/lib/continue.mjs';\n"
        f"const selected=(a,b,w,h)=>upBound(a,b,w,h,{c});\n"
    ) + source[source.index('let state='):]
    test = test.replace('pos+1+x', f'pos+{c}+x').replace('[columns,rows]', '[selected]')
    test = test.replace('console.log({trials});', f'console.log(JSON.stringify({{channel:{c},trials}}));')
    (lab / f'channel-offset{c}.mjs').write_text(test)

check = Path('scripts/v8/up-check.mjs').read_text()
assert check.count("'upHint']") == 1 and check.count('[0,0,0,0]') == 2
(lab / 'channel-check.mjs').write_text(check.replace("'upHint']", "'upHint','upChannel']")
                                      .replace('[0,0,0,0]', '[0,0,0,0,0]'))
