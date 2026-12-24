# Linux Chrome sandbox launch study

[Issue 28](https://github.com/sanohiro/casty/issues/28) asks how Linux launch identity affects Chrome sandbox compatibility. With the Linux `--no-sandbox` argument removed, ordinary logins on the tested x64 systems completed all 36 local probes, including 12 from a root-owned bcon service after login. All 12 direct root attempts stopped before CDP. One WSL2 window test timed out intermittently in the modified copy. The [ARM64 follow-up](linux-sandbox-arm64.md) found startup failures for ordinary users on Ubuntu under Parallels (including a bcon login) and in Docker. Both systems ran the current launcher successfully.

## Recommendation

Keep the current launch arguments pending a compatibility decision. This leaves Chrome’s Linux sandbox disabled even on systems where it works. Browser updates do not replace process isolation. An unconditional switch or a root-only exception would break working installations. A future automatic policy would need to distinguish confirmed sandbox unavailability from unrelated crashes, surface any loss of isolation, and respect the lifetime of the shared browser. Recheck the intermittent WSL2 activation timeout before rollout.

## x64 results

## Design and environment

At `ccccdbbc56936086112d9a89180b92ffad161e12`, A is the unmodified launcher. In an independent B copy I removed only `'--no-sandbox', ` from the Linux argument push in `lib/chrome.js`. Both retained `--disable-dev-shm-usage`, Node 24.1.0 and ws 8.23.4. Each probe used a new Node process and temporary Chrome profile. The PR contains documentation only.

- Ryzen 9 5950X, x86-64, WSL2 Linux 6.18.58.1-microsoft-standard-WSL2. UID 1000 could run `unshare -Ur true`. The user namespace limit was 418438. The unprivileged user namespace clone sysctl was absent.
- Debian 13 QEMU/KVM guest, Linux 6.12.121+deb13-amd64, four vCPUs and 4 GiB RAM. User namespace limit 15515, `kernel.unprivileged_userns_clone=1`. Both SSH and bcon logins passed the same unshare check. Root probes used local data only inside this disposable guest with restricted networking.
- For the console case I staged bcon 1.11.0 and its service and recovery units in the disposable overlay, used runtime units and created a temporary ordinary login there. I started bcon@tty2 and logged in via virtual keyboard. The active logind session was a tty on seat0, VT 2. The service had PrivateUsers=no, RestrictNamespaces=no and NoNewPrivileges=no. Both bcon and login had effective UID 0. The interactive shell on the PTY, Node, Chrome browser and renderer had effective UID 1001. No host accounts, policies or persistent VM settings changed.
- Managed means casty's local browser lookup with no explicit path. The copied Chrome for Testing 159.0.8154.59 needed additional libraries on the guest. The initial loader failure identified libatk-bridge-2.0.so.0 and a partial retry still lacked libXRes.so.1. Guest managed rows below include private copies of libatk-bridge-2.0.so.0, libatspi.so.0 and libXRes.so.1 via process-local LD_LIBRARY_PATH in a temporary setup. They do not establish stock guest compatibility. Explicit means a supplied path to headless shell 156.0.8078.4 on WSL2 or the packaged Chromium 156.0.8078.149 wrapper on Debian.

## Local CDP results

Each pair of numbers is A / B. Six pairs per row ran in order AB, BA, AB, BA, AB, BA. Times are medians from launch to the DevTools endpoint and from launch to the first PNG after input. RSS is the median sum of Chrome tree VmRSS, including any wrapper, 200 ms after closing the second tab. Dashes indicate unavailable measurements.

| Context | Shell | Completed | DevTools ms | PNG ms | RSS MiB |
|---|---|---:|---:|---:|---:|
| WSL2 UID 1000 | Managed | 6 / 6 | 52.5 / 70.5 | 159.5 / 171.0 | 430.3 / 506.8 |
| WSL2 UID 1000 | Explicit | 6 / 6 | 54 / 67 | 160.5 / 172 | 433.2 / 446.9 |
| Debian SSH UID 1000 | Managed | 6 / 6 | 33.5 / 46.5 | 141.5 / 144.5 | 411.3 / 438.3 |
| Debian SSH UID 1000 | Explicit | 6 / 6 | 38 / 55 | 143.5 / 160.5 | 413 / 427.4 |
| Debian bcon UID 1001 | Managed | 6 / 6 | 31.5 / 46.5 | 141.5 / 159.5 | 411.9 / 438.9 |
| Debian bcon UID 1001 | Explicit | 6 / 6 | 37 / 57.5 | 143 / 167.5 | 414.9 / 429.1 |
| Debian root | Managed | 6 / 0 | 34 / — | 157 / — | 411.6 / — |
| Debian root | Explicit | 6 / 0 | 35 / — | 133.5 / — | 412 / — |

Both shells exited with code 1 for root B and reported that running as root without the flag was unsupported. There was no renderer sample for those attempts. For ordinary users, median endpoint latency rose 13–20.5 ms. Shared pages count repeatedly in summed RSS. The snapshots mix process lifetimes and cannot estimate peak or private memory. With only six runs, startup outliers and uncontrolled cache state, these are descriptive results.

## Process evidence

Match browser CDP `SystemInfo.getProcessInfo` IDs against descendants of the launched PID, including grandchildren of the packaged shell wrapper. Read the second Uid field, CapEff, NSpid, NoNewPrivs, Seccomp and Seccomp_filters from procfs. Compare user, pid, net and mnt namespace links to Node. Check the actual browser and renderer command lines for both flags. The shared-memory flag was present in both variants and the sandbox override only in A.

| Context | Node and browser mode / filters | Renderer A mode / filters | Renderer B mode / filters |
|---|---:|---:|---:|
| WSL2 | 2 / 1 | 2 / 1 | 2 / 2 |
| Debian ordinary, both logins | 0 / 0 | 0 / 0 | 2 / 1 |
| Debian root A | 0 / 0 | 0 / 0 | — |

Browser and renderer effective UIDs matched the launching Node UID in every successful probe. Ordinary browser and renderer effective capability masks were zero. Root A retained browser capabilities with a zero renderer mask. Node and browser had NoNewPrivs 0. All sampled renderers had NoNewPrivs 1, including A. A renderers shared all four namespace links with Node and had one NSpid entry. B renderers had distinct user, PID and network links, three NSpid entries and the same mount link. Browsers shared Node's namespace links.

On WSL2 the inherited filter already puts A in mode 2. The additional filter and namespace changes distinguish B here. These observations cannot establish filter contents or protection against specific threats. See Chromium's [Linux sandbox design](https://chromium.googlesource.com/chromium/src/+/main/sandbox/linux/README.md) and the [Linux process status fields](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html).

## Reproduction and coverage

1. Export two clean copies of the stated commit with `git archive`. Supply the pinned ws dependency in each, omit optional packages and make the single B edit described above. Verify the launcher diff. Use an isolated guest for any root testing.
2. Call `launchChrome` with a fresh temporary userDataDir and either an empty headlessShellPath or the explicit executable. Use `setupPage` at 960 × 540. Navigate to a local data URL containing an input and a button on a 3000 px tall gradient. Insert text with CDP, check its value, click using mouse press and release and check the changed button label.
3. Capture PNG, dispatch a wheel event with deltaY 260, require positive scrollY and a different second PNG. Create, list and close an about:blank target. Sample processes as above, close Chrome and remove the profile. This checks a visible change without testing pixel equality or the terminal's graphics compositor.
4. For the functional subset, point SHELL_PATH to the same 159 managed executable by explicit path on WSL2 and to the packaged 156 wrapper on Debian. Run in each copy with Node 24.1.0 on PATH.

```bash
export CASTY_TEST_HEADLESS_SHELL="$SHELL_PATH"
node --test --test-concurrency=1 test/headless.test.js test/tabs.test.js \
  test/save-upload.test.js test/media.test.js test/windows.test.js
node --test --test-name-pattern='resize waits for the new viewport' test/windows.test.js
```

The subset covers page saves, uploads, tabs, shared browser windows, input and simulated media capture and relay. The two skips concern macOS microphone discovery. No physical camera or microphone was used.

| First run, 76 tests each | A pass / fail / skip | B pass / fail / skip |
|---|---:|---:|
| WSL2 | 74 / 0 / 2 | 73 / 1 / 2 |
| Debian SSH | 74 / 0 / 2 | 74 / 0 / 2 |
| Debian bcon | 74 / 0 / 2 | 74 / 0 / 2 |

On WSL2, B timed out at `test/windows.test.js:525` waiting five seconds for “Tab switch failed” after a deliberately interrupted activation. The first four focused AB pairs passed 4/4 A and 3/4 B, with the same B timeout. A further 12 pairs alternating BA and AB passed 12/12 on both sides. Repeating the complete B subset passed 74 with two skips. Some retries overlapped other tests. The intermittent failure remains unresolved. The timeout concerns the displayed error after resize and activation. It does not by itself demonstrate lost or replayed input. A useful follow-up would timestamp the injected rejection, status redraw and next frame separately.

## Limits

The bcon result describes a normal login under this unit and kernel. The service owner's UID alone would misclassify this launch. Neither environment exercised a blocked user namespace, a hardened service unit, container restrictions or a distribution-specific sandbox policy denial. No security policy was changed to force those cases. The guest loader failure is a separate prerequisite for the managed binary. Direct root coverage ends at local probes. No production default or fallback is selected here.
