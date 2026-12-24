# PNG and CDP decisions

[日本語](decisions.ja.md) · [Results](README.md)

|Decision|Evidence and reason to revisit|
|---|---|
|Keep [#119](https://github.com/sanohiro/casty/pull/119) together|Reusing the last covered row saves work on moving bands. Four-row accumulation still helps when left and right alternate and reuse misses.|
|Defer searching older rows|[Alternating columns improved](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/dynamic.ja.md), but five positions regressed on M1. Revisit if this miss pattern is common.|
|Defer partial inflation and early buffer disposal|[Broad changes benefited](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/allocation.ja.md). Check local updates, peak memory and concurrent I/O under normal scheduling before enabling.|
|Defer compression changes, crop caches and CDP copies|[Repeating rows escaped sampling](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/dynamic.ja.md). [Crop reuse](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/adaptive-trial.md) seldom fired. Receiver memory and moving inputs matter.|
|Keep exact comparison|[Compressed length alone missed 184 local crops](https://github.com/sanohiro/casty/pull/110). Sample agreement cannot establish equality.|

Keep one JavaScript implementation across CPU and Node versions. Recheck
when V8, zlib, Chrome or the workload changes. The archive contains
experimental code and earlier recommendations that predate these decisions.
