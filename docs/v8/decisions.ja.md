# PNG と CDP の採用判断

[English](decisions.md) · [測定結果](README.ja.md)

|判断|根拠と再検討の条件|
|---|---|
|[#119](https://github.com/sanohiro/casty/pull/119) を一体で採用|移動する帯では直前行の再利用が効く。左右交互に外れる場面でも4行合算が効く。|
|過去の行の追加探索は保留|[左右交互では短縮](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/dynamic.ja.md)したが、M1 の5か所では退行。実際にこの外れ方が多ければ再検討する。|
|途中展開とバッファの早期解放は保留|[広域更新では有効](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/allocation.ja.md)。通常キューで局所更新、ピークメモリ、競合する I/O への影響を確かめる。|
|圧縮方式の変更、切り抜き保存、CDP コピーは保留|[周期的な反復を見逃した](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/dynamic.ja.md)。[切り抜き再利用](https://github.com/sanohiro/casty/blob/61c1077967e45303fa18e31c740a5485d2253594/docs/v8/adaptive-trial.ja.md)の機会も少ない。受信側のメモリと動き続ける場面も考慮する。|
|厳密比較を維持|[圧縮長だけの予測で局所更新184件を逃した](https://github.com/sanohiro/casty/pull/110)。標本の一致では同一性を保証できない。|

CPU や Node の版によって実装を分けず、V8、zlib、Chrome、利用傾向が変わった時に再評価する。保存資料には研究用の試作と、今回の判断より前の推奨も含まれる。
