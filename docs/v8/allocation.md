# When a smaller inflate buffer costs more

[Detailed results in Japanese](allocation.ja.md) · [Measurements](data/allocation/m1) · [Reproduction](../../test/README.md#stream-allocation-and-compressed-samples)

Apple M1 with Node 24.1.0 and 26.15.1. Product baseline b077496.
The variants run in temporary Workers. No product changes.

* Halving the output chunk saved half the observed backing capacity on
  23 full-motion pairs. On top-only changes, joining output for the next
  checkpoint and full decode copied another 194 MiB. Median peak RSS
  in the mixed pressure trial rose from 159 to 190 MiB on Node 24 and
  from 186 to 206 MiB on 26.
* Reusing private compressed input stores brought those peaks down to
  151 and 175 MiB. The 14-scene replay showed no consistent additional
  CPU or response improvement over streaming alone. The retained stores
  are bounded at 2 MiB each.
* Searching for shifted compressed samples helped identify static areas,
  but two moving edges can surround an unchanged middle. Checking near
  the tail restored most of the savings on this counterexample. Only a
  verified area bound may reject a patch early. The first timings include
  a Base64 padding discrepancy that affected the chosen path on two of
  276 fixed pairs. The offline audit uses the corrected length.
* On both M1 and Ryzen 9 5950X (WSL 2), combining private input
  reuse with selective detachment of rejected output saved CPU on
  repeated broad comparisons. With one explicit seed every 23 pairs,
  detachment alone raised peak RSS in every rotation on both machines
  and both versions. See [the release trial](https://github.com/sanohiro/casty/pull/108)
  and [the x64 comparison](https://github.com/sanohiro/casty/pull/109).
* With normal backoff, 20 of 235 posted comparisons across five runs
  stopped early in the four-scene M1 replay. Streaming already removed
  all 16 / 15 responses over one 24 Hz interval. Extra memory changes
  had mixed effects. On-demand reseeding did not consistently improve
  round trips either. Timings end at parser acknowledgement.
* Predicting a full transfer from a changed prefix and a compressed
  length difference above 16 KiB missed no profitable crops on 902
  eligible adjacent pairs. Moving the reference back by one more frame
  cost an extra 366,162 bytes for a small video panel. Always replay
  retained references and queue transitions before estimating the
  value of a shortcut. This heuristic can only send the complete image.
* On six fresh Chrome scenes, all 59 predictions above 16 KiB lost a
  crop in a changing ad slot. A six-position veto still lost 48.
  [Independent x64 counterexamples](https://github.com/sanohiro/casty/pull/110)
  reproduced on M1 with the same 336 input hashes.
* Record the binary distribution too. On the same M1 and Node 26.15.1
  with identical V8 versions, Homebrew and npm builds differed in 59
  crop sizes. Geometry and pixels matched. The build reporting system
  zlib decoded faster but encoded a fixed band more slowly. Other
  build differences prevent attribution to a single library.

### Following a color difference through Up rows

[ARM64 evidence and detailed results](up-proof.ja.md) · [Ryzen review](https://github.com/sanohiro/casty/pull/112)

A flat change can leave identical residuals below its first row.
Reconstruct one channel per cell column, count each cell only once and
take the larger of the two independent lower bounds. An improved count
can move the next checkpoint too early. Preserve a scheduled checkpoint
unless rejection is already certain. In a four-scene color transition
test, the red-channel variant cut complete sender decodes from 36 to 24.
On 49 other Chrome scenes, it found no additional early stops. CPU gains
on the color transitions did not generalize to film and HUD controls.
