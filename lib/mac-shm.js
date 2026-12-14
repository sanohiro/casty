// macOS exposes POSIX shared memory only through shm_open and mmap.
// Load the CPU-specific binary directly. The top-level koffi installer
// would try to compile from source when it cannot load a prebuild.
import { createRequire } from 'node:module';

export function loadMacShm() {
  const require = createRequire(import.meta.url);
  const ffi = require(`@koromix/koffi-darwin-${process.arch}`);
  return bindMacShm(ffi.load('/usr/lib/libSystem.B.dylib'));
}

export function bindMacShm(lib) {
  // Darwin's variadic calling convention matters on Apple Silicon.
  const open = lib.func('int shm_open(const char *name, int flags, ...)');
  const unlink = lib.func('int shm_unlink(const char *name)');
  const truncate = lib.func('int ftruncate(int fd, int64_t length)');
  const map = lib.func('void *mmap(void *addr, size_t length, int prot, int flags, int fd, int64_t offset)');
  const copy = lib.func('void *memcpy(void *dst, const void *src, size_t length)');
  const unmap = lib.func('int munmap(void *addr, size_t length)');
  const close = lib.func('int close(int fd)');

  function write(name, bytes) {
    const fd = open(name, 0x0200 | 0x0800 | 2, 'int', 0o600); // O_CREAT | O_EXCL | O_RDWR
    if (fd < 0) throw new Error('shm_open failed');
    try {
      const size = bytes.length;
      if (truncate(fd, size) !== 0) throw new Error('ftruncate failed');
      const ptr = map(null, size, 3, 1, fd, 0); // PROT_READ | PROT_WRITE, MAP_SHARED
      if (ptr === null || BigInt.asIntN(64, ptr) === -1n) throw new Error('mmap failed');
      try { copy(ptr, bytes, size); }
      finally { unmap(ptr, size); }
    } catch (err) {
      unlink(name);
      throw err;
    } finally { close(fd); }
  }
  return { write, unlink };
}
