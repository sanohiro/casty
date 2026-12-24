# When can casty stop decoding a new PNG?

[Full results and Intel instructions in Japanese](evaluation.ja.md) · [Recorded runs](data/evaluation/m1) · [Reproduction](../../test/README.md#evaluate-the-eight-studies)

These are research builds of b077496 on an Apple M1, Node 24.1.0 and
26.15.1. [PR #107](https://github.com/sanohiro/casty/pull/107) returned a macOS Intel VM
replication and separate Ryzen WSL 2 replays. All 168 fixed Intel inputs
matched. Only 120 of 912 replay inputs matched across hosts. Compare each
host against its own control.

On Intel, early exit cut all-row elapsed time by about 32% on both Node
versions. Node 26 process CPU changed by +3.5% and +0.3% in two jobs.
In three further runs its peak RSS rose from 121–123 to 172–190 MiB.
Film and pan response p95 fell on both M1 and Ryzen. Feed results were mixed.
Keep the current default. The remaining hypothesis is to reduce initial
stream allocation while measuring the cost of resuming local changes.

## Original M1 observations

* **S1.** When both PNGs still need decoding, stream them together. Count
  cells with definite changes and stop only once a patch cannot fit. Otherwise
  continue the same streams. At 24 Hz across 14 scenes, comparisons with a
  parser reply later than one frame interval fell from 25/405 to 2/403 and
  from 18/405 to 1/402. Total sender plus parser CPU barely changed. Counts
  exclude missing replies. Some rotations emitted fewer frames.
* **A1 and S2.** A further checkpoint after an unchanged prefix saved
  36–39% of process CPU on a moving lower region, but cost 4–11% when only
  four bottom rows changed. Both cases share a prefix. Both were sent to Intel
  with the pool, memory, profile and generated-code controls.
* **A2.** Sending already decoded RGB for eligible local misses reduced
  parser work but increased payload by 12% in four scenes. Combining the
  automatic switch with early rejection saved under 0.5% of total CPU over
  early rejection alone in three scenes, with 5.3% more data.
* **B1 and B2.** Four crop generations helped synthetic cycles but found
  no additional hits in the broader replay. Inline reuse reduced CPU at
  1 MiB. Slow PTY tail latency did not improve. SSH was unavailable.
* **S3.** The streaming path used more peak memory. A real Chrome run
  preserved all typed markers and final scroll distance. Terminal writes,
  parser replies and physical presentation are separate measurements.
  Window capture failed, so presentation latency remains unknown.
* **A3.** Knowing accepted crop rectangles saved little in a HUD with
  23 successful patches. Supplying the actual crops ahead of time reduced
  total CPU by about a third in a separate replay. That estimate excludes
  generating the crops in Chrome and moving them over CDP.

The replication tested the same early-rejection code on both architectures. A
slower input run and higher memory usage still need attention before adoption.
