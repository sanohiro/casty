# Isolated left-click latency on Linux x64

This experiment uses synthetic local pages only. The shortcuts in the temporary copies intentionally discard correctness checks. No production code is changed.

## Question

How much of the gap to TWeb can be explained by checking for a native picker before mouse down and waiting for Chrome to acknowledge mouse down before sending mouse up? In the [original harness](../../../scripts/e2e/compare.py) both button edges are flushed together. A human can hold a button long enough for both operations to finish before release.

## Setup

- Ryzen 9 5950X, Pengwin WSL2 x86-64, kernel 6.18.58.1-microsoft-standard-WSL2. Node 24.18.0, ws 8.23.4, explicit Chrome Headless Shell 159.0.8154.59.
- Direct kitty 0.41.1, config NONE, 800 × 600 on dedicated Xvfb 1200 × 900 × 24. No tmux or SSH. New HOME and local HTTP page per run. No changes to user preferences.
- TWeb 0.1.57 with Electron 43.2.0, headless Ozone, default adaptive frame rate, GPU and sandbox disabled for the local reference as in the [previous comparison](../../../test/README.md#example-measurements).
- Export commit `de4fac351c270e6aadcd4f51456d4ad17047b49d` (2.1.0) as A. B bypasses nativePickerOpen, C sends the unmodified left press without waiting for its response, D combines both. All still send the release and await its response. T denotes TWeb.

## Design

Run `--fine --patch --reps 20` once per process in orders ABDC, BCAD, CDBA, DACB. Each variant occupies each position once and each directed transition occurs once within rounds. TWeb follows rounds one and three. Drop the first two clicks of each run. The harness waits 240–260 ms between the previous observed change and the next injected click. It polls the kitty X window at (200, 200) every millisecond for the new color. Times include input delivery and terminal painting, excluding startup and physical monitor scanout.

Retain the RGB value of the pixel that satisfied the original red/blue threshold. Check each timed sample against the exact expected color, alternating ff2200 and 0088ff. This checks one location and the order of changes. It cannot detect every wrong pixel, incorrect event targeting or extra events. P95 uses the nearest rank, e.g. the 19th sorted observation out of 20. A run is the independent unit for comparing variants. Clicks within a run share process and scheduling state.

## First round

The first 20 timed clicks per variant returned the expected pixel every time. A, B, C and D gave median / P95 of 19.50 / 21.3, 18.60 / 19.6, 19.15 / 19.8 and 18.65 / 20.0 ms respectively. This single round cannot establish the size of either effect.

## Reproduction

Use a fresh directory outside the checkout. Install ws 8.23.4 in that directory and put the exported tree under A. With Python 3, generate the disposable copies and the measurement harness as follows.

```python
from pathlib import Path
from shutil import copytree
for name in 'BCD':
    copytree('A',name)
    p=Path(name,'lib/input.js')
    s=p.read_text()
    if name in 'BD':
        check='try { pickerOpen = await client.nativePickerOpen?.(); } catch {}'
        assert s.count(check)==1
        s=s.replace(check,'pickerOpen = false;')
    if name in 'CD':
        press="await dispatchMouse(client, 'mousePressed', x, y, button, lastClickCount, pressedButtons, modifiers);"
        assert s.count(press)==1
        s=s.replace(press,"""const sent = """+press[6:]+"""
            if (cb === MOUSE_BTN_LEFT && !modifiers && pressedButtons === mask) {
              void sent.catch(() => {});
            } else await sent;""")
    p.write_text(s)
p=Path('A/scripts/e2e/compare.py').read_text()
p=p.replace('                return\n            time.sleep(.001','                return pixel & 0xffffff\n            time.sleep(.001')
p=p.replace('        times = []','        times = []\n        pixels = []')
p=p.replace('                wait(i % 2 == 0, 3)','                rgb = wait(i % 2 == 0, 3)')
p=p.replace('        rate = None','            pixels.append(rgb)\n        rate = None')
p=p.replace('return times[2:], rate','return times[2:], rate, pixels[2:]').replace('data, rate = run','data, rate, pixels = run').replace('samplesMs=data','samplesMs=data, pixels=pixels')
Path('measure.py').write_text(p)
```

Use the same X11 environment for each run. Set SHELL_PATH to the absolute path of the test browser. With Node 24.18.0 on PATH, run from the parent of A.

```bash
for order in ABDC BCAD CDBA DACB; do
  for ((i=0; i<4; i++)); do
    variant=${order:i:1}
    BENCH_CASTY="node $PWD/$variant/bin/casty.js --headless-shell $SHELL_PATH" \
      python3 measure.py --fine --patch --reps 20 casty
  done
  if [[ $order == ABDC || $order == CDBA ]]; then
    python3 measure.py --fine --patch --reps 20 tweb
  fi
done
```

## Safety and interpretation

A native popup may close before the page sees a pointer event. Skipping the check can activate a control underneath. A press that fails after its caller returns can bypass pressed-button cleanup and release ownership bookkeeping. The shortcut suppresses rejected promises solely for this experiment. A failed press, tab change, dialog, navigation, drag or touch gesture needs separate validation. Neither shortcut is a proposed implementation.
