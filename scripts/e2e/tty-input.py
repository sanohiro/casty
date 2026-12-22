"""Replay inline frames through a throttled PTY. Run from the repository root."""
import os
import pty
import re
import select
import statistics
import subprocess
import time

SOURCE = r"""
import * as kitty from './lib/kitty.js';
const mode = process.argv[1];
if (mode !== 'baseline') kitty.finishTransportProbe();
kitty.setDisplaySize(100, 40);
process.stdin.setRawMode(true);
process.stdin.once('data', () => {
  process.stderr.write('input\n');
  process.stdout.write('BAR');
  if (mode === 'resize') kitty.clearForResize();
  if (mode === 'quit') kitty.cleanup();
  if (mode === 'burst') {
    kitty.sendFrame('old');
    kitty.sendFrame('latest');
  }
});
kitty.sendFrame('A'.repeat(512 * 1024));
process.stdin.on('data', data => {
  if (data.includes('q')) {
    kitty.cleanup();
    process.exit();
  }
});
"""


def trial(mode, tmux=False):
    env = dict(os.environ, CASTY_TRANSPORT='inline', TMUX='mock' if tmux else '')
    master, slave = pty.openpty()
    try:
        with subprocess.Popen(['node', '--input-type=module', '-e', SOURCE, mode],
                              stdin=slave, stdout=slave, stderr=subprocess.PIPE, env=env) as proc:
            try:
                assert select.select([master], [], [], 4)[0], 'missing frame'
                start = time.monotonic()
                os.write(master, b'x')
                output = bytearray()
                lag = None
                while time.monotonic() - start < 4:
                    ready = select.select([master, proc.stderr], [], [], .05)[0]
                    if proc.stderr in ready:
                        line = proc.stderr.readline()
                        assert line == b'input\n', line
                        lag = (time.monotonic() - start) * 1000
                    if master in ready:
                        output.extend(os.read(master, 4096))
                        time.sleep(.002)
                    if b'BAR' in output[-512:] and (mode != 'burst' or b'latest' in output):
                        break
                assert lag is not None and b'BAR' in output
                os.write(master, b'q')
                assert proc.wait(timeout=3) == 0
                return lag, re.sub(rb"i=[0-9]+", b"i=ID", output) if tmux else output
            finally:
                if proc.poll() is None:
                    proc.kill()
    finally:
        os.close(master)
        os.close(slave)


for tmux in [False, True]:
    baseline, reference = trial('baseline', tmux)
    assert reference.endswith(b'BAR')
    samples = []
    for mode in ['sliced'] * 5 + ['resize', 'quit', 'burst']:
        lag, output = trial(mode, tmux)
        assert output.startswith(reference), mode
        if mode == 'sliced':
            assert output == reference
            samples.append(lag)
        if mode == 'burst':
            assert b'latest' in output and b'old' not in output
    median = statistics.median(samples)
    print(f'tmux wrapping={tmux}  baseline={baseline:.1f} ms  median={median:.1f} ms  max={max(samples):.1f} ms')
    assert median < baseline / 2
