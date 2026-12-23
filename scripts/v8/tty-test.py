"""Compare the actual sendFrame / writeInline paths with an emulated PTY reader."""
import argparse, errno, hashlib, json, os, pathlib, pty, select, statistics, subprocess, tempfile, time, tty

here = pathlib.Path(__file__).resolve().parent
def run(path, size, count, slow=False):
    master, slave = pty.openpty()
    tty.setraw(slave)
    h = hashlib.sha256()
    total = 0
    with tempfile.TemporaryDirectory() as home:
        env = dict(PATH=os.environ['PATH'], HOME=home, TERM='xterm-kitty',
                   CASTY_LAB_PTY='1', CASTY_TRANSPORT='inline', CASTY_PARTIAL='0')
        pin = ['taskset', '-c', os.environ['CASTY_BENCH_CPU']] if 'CASTY_BENCH_CPU' in os.environ else []
        proc = subprocess.Popen(pin + ['node', str(here/'tty-run.mjs'), str(path), str(size), str(count)],
                                env=env, stdout=slave, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
        os.close(slave)
        try:
            while True:
                if not select.select([master], [], [], 10)[0]:
                    raise RuntimeError('No output for 10 s')
                try:
                    buf = os.read(master, 65536)
                except OSError as e:
                    if e.errno == errno.EIO: break
                    raise
                if not buf: break
                if slow: time.sleep(0.0002)
                total += len(buf)
                h.update(buf)
            err = proc.communicate(timeout=10)[1].decode()
            if proc.returncode: raise RuntimeError(err)
            data = json.loads(err)
            assert total >= (count+16)*size
            return dict(data, size=size, frames=count, bytes=total, sha256=h.hexdigest())
        finally:
            if proc.poll() is None: proc.kill(); proc.wait()
            os.close(master)

if __name__ == '__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('original',type=pathlib.Path)
    ap.add_argument('trial',type=pathlib.Path)
    ap.add_argument('--rounds', type=int,default=5)
    args=ap.parse_args()
    for size,frames,slow in [(262144,400,False),(1048576,200,False),(262144,10,True)]:
        hist={'original':[], 'trial':[]}
        ref=None
        for r in range(args.rounds if not slow else 1):
            for name in list(hist)[::(-1 if r%2 else 1)]:
                data=run(getattr(args,name),size,frames,slow)
                if not ref:ref=data['sha256']
                assert data['sha256']==ref, 'Different output'
                hist[name].append(data)
                print(json.dumps(dict(run=r+1,variant=name,slow=slow,**data)),flush=True)
        for name,records in hist.items():
            med={k:round(statistics.median(x[k] for x in records),4)
                 for k in ('wall','p50','p95','cpu','major','minor','yielded')}
            print(json.dumps(dict(summary=name,size=size,slow=slow,**med)),flush=True)
