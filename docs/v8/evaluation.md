# When can casty stop decoding a new PNG?

[Full results and Intel instructions in Japanese](evaluation.ja.md) · [Recorded runs](data/evaluation/m1) · [Reproduction](../../test/README.md#evaluate-the-eight-studies)

These are research builds of b077496 on an Apple M1, Node 24.1.0 and
26.15.1. The Intel replication is pending. No product change is proposed here.

* **S1.** When both PNGs still need decoding, stream them together. Count
  cells with definite changes and stop only once a patch cannot fit. Otherwise
  continue the same streams. At 24 Hz across 14 scenes, comparisons with a
  parser reply later than one frame interval fell from 25/405 to 2/403 and
  from 18/405 to 1/402. Total sender plus parser CPU barely changed. Counts
  exclude missing replies. Some rotations emitted fewer frames.
* **A1 and S2.** A further checkpoint after an unchanged prefix saved
  36–39% of process CPU on a moving lower region, but cost 4–11% when only
  four bottom rows changed. Both cases share a prefix. Send both to Intel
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

Prioritize a common early-rejection implementation for replication. A
slower input run and higher memory usage still need attention before adoption.
