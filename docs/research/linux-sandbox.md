# Linux Chrome sandbox launch study

[Issue 28](https://github.com/sanohiro/casty/issues/28) asks whether an ordinary Linux login can run casty with Chrome's sandbox enabled. This study keeps the production tree unchanged.

## Initial results

At `ccccdbbc56936086112d9a89180b92ffad161e12`, A is the unmodified launcher. In an independent B copy I removed only the Linux `--no-sandbox` argument and kept `--disable-dev-shm-usage`. Both use Node 24.1.0 and ws 8.23.4. Each cell counts successful local CDP runs out of six, alternating which launcher starts first. Each run uses a fresh temporary profile.

| Launch context | Browser | A | B |
|---|---|---:|---:|
| WSL2, UID 1000 | Managed Chrome for Testing 159.0.8154.59 | 6 | 6 |
| WSL2, UID 1000 | Explicit headless shell 156.0.8078.4 | 6 | 6 |
| Debian 13 QEMU/KVM, UID 1000 | Explicit packaged Chromium 156.0.8078.149 | 6 | 6 |
| Debian 13 QEMU/KVM, UID 0 | Explicit packaged Chromium 156.0.8078.149 | 6 | 0 |

The root B launches exited before DevTools became available. Chromium reported that running as root without the flag was unsupported. Root tests used only local data in a disposable guest with restricted networking.

A successful run attached via casty's CDP client, typed into an input, clicked a button, captured a PNG, scrolled with the wheel, verified a changed screenshot and opened and closed a second target. For ordinary users, B renderers ran in different user, PID and network namespaces from the Node launcher. A renderers shared all three. WSL2 already applied a seccomp filter to Node, so the filter count and namespace observations matter more than a nonzero seccomp mode alone.
