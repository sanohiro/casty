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

## Why Ubuntu failed

On the same Ubuntu guest, the namespace limit was 15144. An ordinary
user could run `unshare -U true`. Adding `-r` failed writing uid_map
with EPERM. The system AppArmor chrome profile grants userns to
`/opt/google/chrome/chrome`. Neither installed shell was at that path.
See [Chromium's explanation](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md).

With core dumps disabled, a fresh directory and a blank page, trace each
shell separately using `strace -f -e trace=clone,clone3,unshare,openat,write`.
Both Chromium 145 and Chrome 161 successfully cloned a child with
CLONE_NEWUSER. In each trace, opening /proc/self/setgroups for writing
returned EACCES in that child. It exited with status 1 and the parent
reported "No usable sandbox!". An independent untraced child of
`unshare -U` reproduced EACCES opening that file for writing without
writing any data. The untraced browser trials also failed. Tracing can
affect permission checks. These observations do not prove that every
untraced browser failed at precisely that syscall.

## Compatibility retry experiment

Use the same two copies of launchChrome as above. For each trial create a
temporary profile. A launches current casty. B first requests Chrome defaults.
In this isolated blank-page experiment only, after a recognized pre-CDP
exit and independent EPERM from /usr/bin/unshare -Ur true (C locale), B
runs A once with that profile. Run setupPage at 800 by 600 and check the
PNG signature. Close Chrome and remove the profile. Run ABBA three times
per shell. Each series used one Node process. No OS policy changes.

The initial classifier required a signal exit and a first-line fatal
diagnostic from zygote_host_impl_linux.cc beginning "No usable sandbox!".
It recovered 6/6 on each Ubuntu version and 6/6 on managed Docker Chrome.
It missed all six Debian binary and all six wrapper trials. A second
classifier also recognized the exact PID and network namespace EPERM
message immediately followed by the zygote exit-1 fatal diagnostic
(signal or wrapper status 133). Both Debian series then recovered 6/6.
Every recovery here used the existing unsandboxed mode.

| Environment | Shell | Median launch to CDP A / B (ms) | Median launch to first PNG A / B (ms) |
| --- | --- | ---: | ---: |
| Ubuntu SSH | 145 | 28.5 / 117.5 | 91 / 180 |
| Ubuntu SSH | 161 | 33 / 177 | 114.5 / 254 |
| Docker | 161 | 55.5 / 41 | 127 / 108 |
| Docker | Debian binary, second classifier | 25 / 38 | 85.5 / 101.5 |
| Docker | Debian wrapper, second classifier | 23.5 / 39.5 | 85.5 / 101 |

Small samples include cold starts. The first Docker 161 control took
206 ms to CDP. Do not infer that retrying improves startup.

Missing executable, /bin/false, an already aborted signal and an invalid
profile path did not trigger recovery. Seven synthetic negatives (timeout,
wrong status, generic permission error, generic zygote exit, prefixed fatal
text, bare sandbox message and incomplete namespace diagnostic) also stayed
errors. Replaying the exact text matched. Diagnostic text cannot establish
the provenance of a failure. This experiment did not test a post-CDP crash,
profile contention, root retry or sandbox activation by an external wrapper.

**Decision.** Keep the experiment out of production. A namespace count or
simple creation test misses the Ubuntu failure. A helper probes its own
policy. The real browser is a better compatibility test, but crashing it
on every restricted startup is costly and diagnostics vary. Never infer
permission to reduce isolation from a generic startup failure. A visible
compatibility policy and an explicit decision about failure handling
are still needed.

## Distribution options and macOS control

Ubuntu 24.04.5 ARM64 offered chromium-browser 2:1snap1-0ubuntu2, a
[transition to Snap](https://packages.ubuntu.com/noble/chromium-browser).
The configured repositories offered no chromium-headless-shell package.
I downloaded Canonical's ARM64 Chromium 159.0.8154.112 revision 3623 with
snap download and inspected meta/snap.yaml and the file list with
unsquashfs. No installation or execution. It contained the full browser,
chrome-sandbox and ChromeDriver. Neither chrome-headless-shell nor
headless_shell was present. The snap has strict confinement. The desktop
browser's [headless mode](https://developer.chrome.com/docs/chromium/headless)
is a different integration target. Debian's standalone shell worked on
the tested Debian guest. This does not establish Ubuntu support.

The [Ubuntu policy](https://documentation.ubuntu.com/release-notes/24.04/)
can permit user namespace creation while restricting capabilities inside.
An administrator could review a dedicated profile for a protected,
system-managed executable. Do not grant an exception over a user-writable
browser tree. The [older helper](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)
also requires a trusted privileged installation. Neither approach was
tested or deployed. Neither is a transparent replacement for per-user
browser updates.

On macOS 27.2.1 ARM64, the unchanged launcher with managed Chrome Headless
Shell 159.0.8154.112 produced a PNG in three fresh profiles. After setupPage
at 800 by 600 and captureScreenshot, obtain PIDs via SystemInfo.getProcessInfo
and query libsandbox.dylib sandbox_check(pid, NULL, 0). All three trials
reported 1 for renderer and GPU and 0 for browser and network service.
This local diagnostic does not verify individual policy rules. Chromium's
[Seatbelt implementation](https://chromium.googlesource.com/chromium/src/+/main/sandbox/mac/README.md)
uses macOS facilities and has no Linux namespace prerequisite.
