"""Keep #119's last row fast path. Search only after a coverage miss."""
import sys
from pathlib import Path
lab=Path(sys.argv[1])
s=(lab/'combo.mjs').read_text()
start=s.index('    const prior = base.lastPrefix;')
end=s.index('      first = Math.min(prior.y, y);',start)
s=s[:start]+'''    let prior = base.lastPrefix;
    if (prior && (prior.y === y || Math.abs(prior.y - y) >= y ||
        !prior.row.spans.some(span => span[0] <= from && span[1] >= to))) {
      // A left/right alternation can leave the immediately preceding
      // span on the other side. Bounded search, same decoded image only.
      const last = prior.row;
      prior = null;
      for (const [height, candidate] of cache) {
        if (candidate === last || candidate === row || Math.abs(height - y) >= y) continue;
        if (candidate.spans.some(span => span[0] <= from && span[1] >= to)) {
          prior = {y: height, row: candidate};
          break;
        }
      }
    }
    if (prior) {
      prior.row.bytes.copy(dst, from, from, to);
'''+s[end:]
(lab/'fallback.mjs').write_text(s)
