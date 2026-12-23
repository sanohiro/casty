# 適応型の PNG 保存を x64 で追試する

[PR #103](https://github.com/sanohiro/casty/pull/103) · [M1 の結果](adaptive-trial.ja.md) · [追試手順](../../test/README.md#adaptive-crop-trial) · [生データ](data/adaptive-trial/)

実験版は [7a2dcd1](https://github.com/sanohiro/casty/commit/7a2dcd142fceb5ed0cd675b696f5667dbd9fffe9) の
`lib/png-patch.js`。基準は b077496、対照は固定 kit の 1 世代保存。
Node 24.1.0 と 26.15.1 を別々に実行した。各場面の seed と 23 候補を
2 巡暖機後に 8 巡、順番を回して全パッチの位置とバイト列を照合した。
時間は seed を含む一巡を 23 で割った Worker 往復。変化率は各巡の
100 × (実験版 / 基準 − 1) の中央値で、負なら短縮。各方式の中央値同士の比とは異なる。
対象はローカル転送の強制比較。通常キュー、パーサー、inline 出力、実表示は含まない。

## 再利用されたのは写真かマーカーか

手元の Ryzen 9 5950X、WSL2 で分岐に記録処理を加え、時間測定とは別に
[24](data/adaptive-trial/ryzen/events24.jsonl) と [26](data/adaptive-trial/ryzen/events26.jsonl)
で各 1 巡した。基準と全パッチが一致し、判断の列も両版で同一。
固定入力では上のマーカーがスロット 0、下の写真が 1。写真は毎回 240×162、
フィルターを含め 116802 B。小さいマーカーが保存対象外のときもある。

| 写真 | 直前に一致 | 2 世代目に一致 | 保存 | 4 連続ミスで解放 | 休止継続 | マーカーの一致 |
|---|---:|---:|---:|---:|---:|---:|
| 静止 | 22 | 0 | 1 | 0 | 0 | 11 |
| 2 状態 | 0 | 20 | 3 | 0 | 0 | 0 |
| 3 状態 | 0 | 0 | 7 | 2 | 14 | 2 |
| 4 状態 | 0 | 0 | 7 | 2 | 14 | 8 |
| 2→3 状態 | 0 | 11 | 6 | 1 | 5 | 2 |
| 毎回変更 | 0 | 0 | 7 | 2 | 14 | 11 |

2 状態では A、B を保存した後、次の A で標本の再登場を検知して B を残す。
この A 自体は再圧縮し、4 候補目の B から再利用できる。3 状態以上では
写真を一度も再利用できず、解放と休止でコピーを省く。毎回変更でもマーカーは
11 回一致するため、ヒット総数だけから写真の圧縮削減量を推定すると過大になる。

[手元の対照測定](data/adaptive-trial/ryzen/)は CPU 4、6 に固定した。
静止、2 状態、途中切替は 24 で −27.5%、−23.0%、−14.1%、26 で −27.6%、
−23.5%、−13.3%。各 8/8 組の短縮。毎回変更は −0.5%、−0.2%。
再実行はリポジトリ直下で各版を PATH に置き、出力先を毎回変える。

```sh
lab=$(mktemp -d)
taskset -c 4,6 python3 -B scripts/v8/adaptive-trial.py "$lab/worker" --worker-only
python3 -B scripts/v8/adaptive-trial-report.py "$lab/worker"
node scripts/v8/adaptive-events.mjs > "$lab/events.jsonl"
```
