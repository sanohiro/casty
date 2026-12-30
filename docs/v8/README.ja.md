# JavaScript で PNG の復元行数を減らす

[English](README.md) · [V8 の知見](findings.ja.md) · [採用判断](decisions.ja.md) · [再現手順](../../test/README.md#png-up-replay)

横長の更新箇所が下に動くとき、PNG Worker はすでに復元した行を起点にできる。[PR 119](https://github.com/sanohiro/casty/pull/119) は PNG 展開後の行復元を軽くする。PNG の展開回数と厳密な画素比較は変わらない。

|条件|casty 2.0.1 からの変化|
|---|---|
|横長の帯が5か所を移動。M1 と Ryzen 5950X WSL2、Node 24・26|送信側と Worker の合計 CPU 時間が59〜64%減少。位置固定では差が1%以内。|
|同じ5か所、M1 で最小化した Kitty、Node 22・24・26|送信 CPU 時間が46〜56%減少。端末応答の中央値は7.9〜9.0 msから約4.2 msに短縮。|
|公開ページと動画を混ぜて M1 の Worker で再生|プロセス CPU 時間が0.4〜1.6%減少。試行間の揺れに近い差もあった。|

Node 24 では Kitty 最小化時に一部のクリックが遅くなる傾向があった。[通常ウィンドウの追加試験](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/visible.md)では注入した864件すべてがページに届いた。各巡のページ到達時間の p95 を集計した中央値は基準2組、候補とも6 ms。物理的な描画完了や一般的な閲覧速度への効果は未確認。

[研究アーカイブ](https://github.com/sanohiro/casty/tree/61c1077967e45303fa18e31c740a5485d2253594/docs/v8)に[移動する帯](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/field.ja.md)、[動的ページの再生](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/dynamic.ja.md)、比較スクリプト、プロファイル、見送り案を保存した。アーカイブの本体には試作が残る。採用した実装は main を参照。

入力・描画・CDP 通信の計測は [アドレス欄、タブ、ヒントモード](ui.ja.md) にまとめた。

[OSS 一覧を使った改善の計測記録（英語）](oss-performance.md)

[OSS 一覧を使った改善の第2回計測記録（英語）](oss-performance-2.md)

[追加のプロファイルと改善結果（英語）](oss-performance-3.md)

[画面転送と入力の改善実験（英語）](oss-performance-4.md)

[画面取得の予約と対話時の転送実験（英語）](oss-performance-5.md)

[横スクロール入力と全幅の PNG 更新（英語）](oss-performance-6.md)

[入力・画面取得・動画再生・SSH の遅延比較（英語）](interactive-latency.md)
