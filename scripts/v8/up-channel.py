"""Keep the original checkpoint if one was planned. Follow one RGB channel."""
import sys,shutil,subprocess
from pathlib import Path
from channel_proof import build
lab=Path(sys.argv[1])
work=lab/'upChannel'
(work/'lib').mkdir(parents=True,exist_ok=True)
shutil.copy('kit/base/lib/png-patch.js',work/'lib')
(work/'package.json').write_text('{"type":"module"}')
build(work,'upChannel')
rev='f58224493bf168119f3e8890dcfd57a8827e9519'
review=subprocess.check_output(['git','show',rev+':scripts/v8/up-review.mjs'],text=True)
# Keep the independent reference and add a fifth Worker to the review.
assert "'upHint']" in review
review=review.replace("'upHint']", "'upHint','upChannel']")
review=review.replace("'green','mixed'","'green','blue','mixed'").replace("name==='green'?1:0","name==='green'?1:name==='blue'?2:0")
for src in ('rgb.mjs','up-rows.mjs','up-columns.mjs'):
    shutil.copy('scripts/v8/'+src,lab/src)
(lab/'channel-review.mjs').write_text(review)
