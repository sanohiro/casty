# Linux sandbox compatibility on ARM64

For #28, tested commit `ccccdbbc56936086112d9a89180b92ffad161e12` in a disposable checkout.
The only difference in B was removing `--no-sandbox` from the Linux argument list.
Both variants retained `--disable-dev-shm-usage`. No host policy changes.

## Container

Docker Desktop, Engine 28.5.1, aarch64 LinuxKit 6.11.11, Debian bookworm,
Node 24.24.0. Default Docker privileges, isolated network, init process,
core dumps disabled. The managed layout used Playwright build 1260
(Chrome for Testing 161.0.8219.4). The external binary was Debian
chromium-headless-shell 156.0.8078.159 with chromium-sandbox installed.
For the root test the same managed tree was linked under the disposable
root home. All root runs stayed inside the container.

| Effective UID | Shell | A, current | B, Chrome defaults | B diagnostic |
| --- | --- | ---: | ---: | --- |
| 1000 | Managed | 3/3 | 0/3 | No usable sandbox |
| 1000 | Debian binary | 3/3 | 0/3 | Namespace transition denied (EPERM) |
| 0 | Managed | 3/3 | 0/3 | Chrome rejects root |
| 0 | Debian binary | 3/3 | 0/3 | Chrome rejects root |

Using the Debian wrapper in /usr/bin as UID 1000 reproduced the binary
result. The failing wrapper exited with 133. The binary exited by signal
(reported as code null by casty). Matching exit codes alone is unreliable.

Run A B B A A B with a fresh profile each time. Call launchChrome and
setupPage at 800 by 600, set a 3000px body on the blank page, scroll to
500px, read scrollY and request a PNG via Page.captureScreenshot. A returned
500 and a PNG signature every time. B exited before the DevTools endpoint
appeared. These trials do not measure performance with an active sandbox.

The namespace limit was 31724, but unshare -Ur true failed with EPERM.
The Debian setuid helper existed and was owned by root (4755).
The A renderer had NoNewPrivs 1 and Seccomp 2, with the same single filter
count and user, PID and network namespace IDs as the parent. The Node
process itself already had Seccomp 2. None of those status flags in isolation
establishes Chrome sandbox activation.

## Implications

A nonzero UID, a positive namespace limit and even a setuid helper are
insufficient to guarantee startup. Do not retry arbitrary Chrome failures
without sandboxing. A shared profile has one browser host, so a second
window cannot independently select a different sandbox policy.

## Controls

Run the headless, internal-pages, media, persistence, tabs and windows
test files serially with CASTY_TEST_HEADLESS_SHELL pointing at the managed
shell and the unmodified launcher. Linux ARM64 passed 72 with 2 macOS
microphone discovery tests skipped. macOS ARM64 (Node 24.1.0, Chrome for
Testing 159.0.8154.112) passed all 74. Neither control demonstrates Linux
sandbox compatibility. The media tests use fixtures, not physical devices.

## Parallels Ubuntu Server

Ubuntu 24.04.5 LTS, aarch64 6.8.0-155-generic, Node 22.24.0, UID 1000.
The same launch sequence over SSH yielded 3/3 for A and 0/3 for B with
each of the installed shells, managed Chrome for Testing 161.0.8219.4
and explicitly selected Chromium 145.0.7632.0. Both B versions reported
"No usable sandbox!" before DevTools startup. A renderers shared the
parent user, PID and network namespaces with Seccomp 0 and NoNewPrivs 1.

AppArmor was enabled, kernel.apparmor_restrict_unprivileged_userns was 1,
and the kernel logged transitions to unprivileged_userns for the headless
shell and a sys_admin denial there. The independent unshare -Ur probe
failed writing uid_map. This is consistent with
[Ubuntu user namespace restrictions](https://pptr.dev/troubleshooting#issues-with-apparmor-on-ubuntu).
No policies were changed to isolate a single cause.

The bcon@tty2 service ran as root with PrivateUsers=no, NoNewPrivileges=no,
RestrictNamespaces=no and no listed syscall restrictions.

With the current launcher, the six-file Ubuntu SSH control passed 64,
failed 8 (seven media subtests and their parent) and skipped 2 macOS
checks. The first media timeout waited for non-silent samples. In a
separate A B B A diagnostic using only the current launcher, both normal
runs passed 4 of 12 media lifecycle checks. Both runs pointing PULSE_SERVER
at a nonexistent Unix socket for the test process passed all 12. This
isolates sensitivity to the audio environment without demonstrating
working physical audio or a Chrome sandbox regression. An earlier incomplete
test copy lacked the terminal harness and also saw a navigation race in
an internal page test. The full copy included that harness.
With that process-local PulseAudio override the full control passed 72
with 2 macOS skips.

### Real bcon console

The foreground VT showed the bcon login prompt. After interactive login
the process chain was systemd, bcon, login, bash, test shell. The service
and login ran as root. The shell, Node and the successful Chrome processes
ran as UID 1000. The shell had NoNewPrivs 0 and Seccomp 0. The Chrome 161
probe from this PTY passed 3/3 for A and failed 3/3 for B with the same
sandbox diagnostic as SSH. There was no B renderer to sample.

I also ran the actual CLI on this PTY with separate temporary homes and
the explicit path to the same Chrome 161. A displayed a local HTML page
over shm and the focused field showed the four letters typed via the VM
keyboard. Ctrl+Q returned to the shell. B exited with status 1 and
"No usable sandbox!" before displaying the page. Use timeout --foreground
for a terminal test. The initial harness used timeout without that option,
which stopped the TTY readers in a background process group. Those trials
were excluded.
