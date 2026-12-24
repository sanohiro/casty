# Can unshare predict Chrome startup on Linux x64?

For [issue 28](https://github.com/sanohiro/casty/issues/28), a rule that requires `unshare -Ur true` to succeed would reject **12 working sandboxed launches** across two environments. The failures here were command lookup errors. Neither host denied the namespace operation.

## Setup

I exported `d13700628f533079fb3e6c13ddd5e7a3eb2b566e` into separate temporary copies. Product files match `ccccdbbc56936086112d9a89180b92ffad161e12`. A uses the original launcher. B removes only the Linux `--no-sandbox` argument and retains `--disable-dev-shm-usage`. Tests used Ryzen 9 5950X, Node 24.1.0, V8 13.6.233.10-node.16, ws 8.23.4 and effective UID 1000. No OS policies or installed settings changed.

- Pengwin WSL2 6.18.58.1-microsoft-standard-WSL2 used the absolute path to the managed Chrome for Testing 159.0.8154.59.
- Debian 13 QEMU/KVM 6.12.121+deb13-amd64 used the explicit packaged Chromium 156.0.8078.149 wrapper over an ordinary SSH login in a disposable overlay with restricted networking.

## Probe results

Each cell covers three B trials per environment. The process-local PATH applied to the probe and launcher alike. Every absolute control invocation of `/usr/bin/unshare -Ur /usr/bin/true` returned zero.

| PATH and selected executable | Node spawnSync of unshare -Ur true | WSL2 CDP | Debian CDP |
|---|---|---:|---:|
| Normal, real shell | 0 | 3/3 | 3/3 |
| Empty directory, real shell | ENOENT before exec | 3/3 | 3/3 |
| Only unshare, real shell | 127, failed to execute true | 3/3 | 3/3 |
| Normal, nonexistent explicit path | 0 | 0/3 | 0/3 |
| Normal, /bin/false as a failing launcher fixture | 0 | 0/3 | 0/3 |

All 18 successful launches returned scrollY 500 and a PNG. The browser retained Node's namespace links and filter count. Every sampled renderer had different user, PID and network namespace links relative to Node, NoNewPrivs 1 and Seccomp 2. Seccomp_filters increased from 1 to 2 on WSL2 and from 0 to 1 in Debian. The evidence covers those isolation mechanisms only.

To reproduce, create two temporary directories. Leave one empty and place just a symlink named `unshare` to `/usr/bin/unshare` in the other. In Node, set process.env.PATH to the directory under test. Call `spawnSync('unshare', ['-Ur', 'true'])` without a shell, record error.code, status and stderr, then run the absolute control. Call B's launchChrome with a fresh temporary userDataDir and the absolute headlessShellPath. Use setupPage at 800 × 600 on the local blank page, set body height to 3000 px, scroll to 500 and check a PNG screenshot. Match browser and renderer IDs from SystemInfo.getProcessInfo to procfs as in the [first study](linux-sandbox.md). Close Chrome and remove each profile. Restore PATH for both negative controls.

## Separating errors

The absent path failed casty's executable check. The failing fixture exited with code 1 before DevTools, the same numeric status as the previous root rejection. Neither control ran Chrome. These illustrate ordinary launcher errors, without establishing a case of a working user namespace probe followed by an actual Chrome sandbox denial on x64.

Treat lookup errors, unsupported probe options and missing payloads as inconclusive. Even a successful absolute probe tests only that command's context. Keep executable selection, loader errors, profile errors, timeouts and generic exits separate. A pre-DevTools failure with an explicit Chromium sandbox diagnostic such as “No usable sandbox!” or a denied namespace transition in the sandbox initialization path is stronger evidence. Preserve the original diagnostic and distinguish root rejection. An exit code, an isolated EPERM or a later page failure alone cannot justify a sandbox diagnosis or an automatic retry with weaker isolation. See the [ARM64 observations](linux-sandbox-arm64.md) for actual denial cases. This follow-up did not force restricted namespace policies or exercise a setuid fallback.

## WSL2 resize and activation

With normal PATH and CASTY_TEST_HEADLESS_SHELL pointing to the same 159 executable, I ran 20 serial pairs alternating AB and BA, each in a fresh process.

```bash
node --test --test-name-pattern='resize waits for the new viewport' test/windows.test.js
```

A passed 19/20 and B passed 18/20. A pair 12 and B pairs 4 and 13 timed out at test/windows.test.js line 525. All three had already reached the injected activation failure sequence after resize. The test waited five seconds for “Tab switch failed” in terminal output. This reproduces the symptom with the current launcher too. The sample cannot determine whether sandboxing affects its frequency. I excluded a preliminary batch because the shared dependency initially resolved to ws 8.23.2 and changed during that batch.

### Which activation failed?

I repeated the same 20-pair schedule in separate diagnostic copies. In the first pass, four A and one B runs timed out. All five sent markers for the injected exception and completion of stream restoration. None sent the marker in the false-result branch of switchTab.

In a second pass I also marked each activation in display according to whether the caller supplied the selection callback. A timed out twice and B three times. The two event sequences accounted for all 40 runs.

| Runs | Activation sequence before the injected exception | After the exception |
|---:|---|---|
| 35 passes | Automatic, automatic, keyboard selection | Stream restored, switchTab received false, URL bar flashed |
| 5 timeouts | Automatic, automatic | Stream restored, no false-result or flash marker |

The test arms a one-shot failure after seeing the second title. Its WindowConnection.request hook intercepts the next activate regardless of target. In the failing traces the second automatic activation consumed it. The popup opened handler in bin/casty.js calls display without a selection callback and handles failure by closing and removing the new tab. The keyboard path passes a selection callback through act. Only that path returns the failure to switchTab in lib/input.js for the expected message. Seeing the title therefore leaves a race over which request gets interrupted.

### Test-only check

In another pair of clean copies I changed only the test hook. I awaited the original request, counted successful activate replies and signaled the parent through IPC on the second one. After seeing the second title, the parent also awaited this signal before sending the keys with failActivate. The original five-second display deadline and subsequent input assertions stayed in place.

Both A and B passed 20/20 with that extra wait. Counting activations depends on this fixture's ordering. A more robust test could match the popup target ID and wait for its successful activation, then arm the exception only for the requested return to the first tab. Instrumentation can alter timing. The trace explains the observed diagnostic failures, without proving that every earlier timeout had the same cause. No test or launcher edit is included in the PR.
