import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { transferContext } from '../lib/config.js';
import { bindMacShm } from '../lib/mac-shm.js';

test('macOS shared memory requires opt-in and never overrides SSH', () => {
  const env = { CASTY_EXPERIMENTAL_MAC_SHM: '1' };
  assert.equal(transferContext('darwin', {}), 'local');
  assert.equal(transferContext('darwin', env), 'mac-shm');
  assert.equal(transferContext('darwin', { ...env, SSH_TTY: '/dev/ttys001' }), 'ssh');
});

test('Darwin shm writes clean up only objects created by this process', () => {
  const name = '/casty-test';
  const bytes = Buffer.from('image');
  for (const fail of ['shm_open', 'ftruncate', 'mmap', 'memcpy', null]) {
    const calls = [];
    const shm = bindMacShm({
      func(signature) {
        const fn = signature.match(/(\w+)\(/)[1];
        return (...args) => {
          calls.push(fn);
          if (fn === 'shm_open') assert.deepEqual(args, [name, 0xa02, 'int', 0o600]);
          if (fn === 'memcpy') assert.deepEqual(args, [123n, bytes, bytes.length]);
          if (fn === fail) {
            if (fn === 'memcpy') throw new Error('copy failed');
            return fn === 'mmap' ? 0xffffffffffffffffn : -1;
          }
          return fn === 'mmap' ? 123n : 0;
        };
      },
    });
    if (fail) assert.throws(() => shm.write(name, bytes), /failed/);
    else shm.write(name, bytes);
    assert.equal(calls.includes('shm_unlink'), !!fail && fail !== 'shm_open');
    assert.equal(calls.includes('close'), fail !== 'shm_open');
    assert.equal(calls.includes('munmap'), !fail || fail === 'memcpy');
    assert.equal(calls.includes('memcpy'), !fail || fail === 'memcpy');
  }
});

// Run the actual sender on macOS. A separate process plays the terminal,
// reopening the POSIX name and reading the pixels after the sender unmapped it.
test('macOS publishes a Kitty probe and a frame across processes', {
  skip: process.platform !== 'darwin' || !process.env.CASTY_TEST_MAC_SHM,
}, async t => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  process.env = { ...saved, CASTY_EXPERIMENTAL_MAC_SHM: '1', CASTY_TRANSPORT: 'shm',
    TERM_PROGRAM: 'kitty', SSH_CONNECTION: '', SSH_CLIENT: '', SSH_TTY: '', TMUX: '' };
  const kitty = await import('../lib/kitty.js');
  t.after(kitty.cleanup);
  function read(command, size, consume) {
    const payload = command.match(/,t=s,[^;]*;([^\x1b]+)/)[1];
    const name = Buffer.from(payload, 'base64').toString();
    assert.match(name, /^\/casty-[0-9a-f]{24}$/);
    const child = spawnSync('python3', ['-c', `
import ctypes, errno, hashlib, mmap, os, sys
lib = ctypes.CDLL(None, use_errno=True)
name = sys.argv[1].encode()
fd = lib.shm_open(name, os.O_RDONLY)
if fd < 0:
    if ctypes.get_errno() != errno.ENOENT:
        raise OSError(ctypes.get_errno())
    print("missing")
else:
    with mmap.mmap(fd, int(sys.argv[2]), access=mmap.ACCESS_READ) as data:
        print(hashlib.sha256(data).hexdigest())
    os.close(fd)
    if sys.argv[3] == "consume" and lib.shm_unlink(name) != 0:
        raise OSError(ctypes.get_errno())
`, name, String(size), consume ? 'consume' : 'keep'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trim();
  }
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const query = kitty.fileProbeQuery();
  assert.match(query, /a=q,t=s,/);
  assert.equal(read(query, 8, true), hash(Buffer.from('89504e470d0a1a0a', 'hex')));
  kitty.checkFileProbeReply(`\x1b_Gi=${query.match(/i=(\d+);/)[1]};OK\x1b\\`);
  assert.equal(kitty.transport, 'shm');
  const bytes = randomBytes(1024 * 1024 + 17);
  const write = process.stdout.write;
  let output;
  try {
    process.stdout.write = chunk => { output = chunk; return true; };
    kitty.sendFrame(bytes.toString('base64'));
  } finally { process.stdout.write = write; }
  assert.equal(read(output, bytes.length, false), hash(bytes));
  kitty.cleanup();
  assert.equal(read(output, bytes.length, false), 'missing');
});
