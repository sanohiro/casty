# 適応型の PNG 保存を x64 で追試する

[English](adaptive-x64.md) · [PR #103](https://github.com/sanohiro/casty/pull/103) · [M1 の結果](adaptive-trial.ja.md) · [追試手順](../../test/README.md#adaptive-crop-trial) · [生データ](data/adaptive-trial/)

実験版は [7a2dcd1](https://github.com/sanohiro/casty/commit/7a2dcd142fceb5ed0cd675b696f5667dbd9fffe9) の
`lib/png-patch.js`。基準は b077496、対照は固定 kit の 1 世代保存。
Node 24.1.0 と 26.15.1 を別々に実行した。各場面の seed と 23 候補を
2 巡暖機後に 8 巡、順番を回して全パッチの位置とバイト列を照合した。
時間は seed を含む一巡を 23 で割った Worker 往復。変化率は各巡の
100 × (実験版 / 基準 − 1) の中央値で、負なら短縮。各方式の中央値同士の比とは異なる。
対象はローカル転送の強制比較。通常キュー、パーサー、inline 出力、実表示は含まない。

## Intel Mac と M1 で方向が揃うか

[Intel ジョブ](https://github.com/sanohiro/casty/actions/runs/51387115331/job/158771767279)
は [Core i7-8700B、4 論理 CPU](data/adaptive-trial/intel/cpu.txt) と表示された
Darwin 24.6.0 の仮想マシンで、CPU 固定なし。x64 版の
[24.1.0](data/adaptive-trial/intel/node24.json) と
[26.15.1](data/adaptive-trial/intel/node26.json) を順に実行した。
各版で新しいプロセスと出力先を使い 2 回測定。M1 は PR #103 の記録を再集計した。
同じソースと入力でも VM、OS、zlib、実行時の負荷を統制していないため、
機種間の差を CPU の違いだけに帰せない。

括弧内は適応版が基準より速かった組数（各 8 組）。
初回と再実行は分けた。各方式の ms と 1 世代版に対する変化は
[集計スクリプト](../../scripts/v8/adaptive-cross.py)で確認できる。

| 写真 | [M1 24](data/adaptive-trial/trial24/worker.jsonl) | [Intel 24](data/adaptive-trial/intel/worker24/worker.jsonl) | [再実行](data/adaptive-trial/intel/repeat24/worker.jsonl) | [M1 26](data/adaptive-trial/trial26/worker.jsonl) | [Intel 26](data/adaptive-trial/intel/worker26/worker.jsonl) | [再実行](data/adaptive-trial/intel/repeat26/worker.jsonl) |
|---|---:|---:|---:|---:|---:|---:|
| 静止 | −24.0% (8) | −23.8% (8) | −20.3% (8) | −30.7% (8) | −29.2% (8) | −25.1% (7) |
| 2 状態 | −21.7% (8) | −21.5% (8) | −22.0% (8) | −26.5% (8) | −7.4% (5) | −21.5% (8) |
| 3 状態 | +1.1% (2) | −3.1% (4) | −3.1% (4) | −0.6% (4) | +4.3% (3) | −0.7% (4) |
| 4 状態 | −3.4% (6) | −2.5% (4) | +12.5% (3) | −2.9% (5) | −0.2% (4) | −1.6% (5) |
| 2→3 状態 | −12.3% (8) | −10.8% (7) | −14.0% (8) | −15.4% (8) | −10.2% (7) | −10.5% (7) |
| 毎回変更 | −0.5% (6) | −17.1% (7) | +0.1% (4) | +0.7% (3) | +2.2% (4) | +1.3% (4) |

静止、2 状態、途中切替は両 CPU、両版で短縮方向。静止は 1 世代でも効く。
例えば Intel 24 の再実行で基準、1 世代、適応版の中央値は 10.904、8.119、8.159 ms。
2 状態では同じ順に 11.395、12.025、9.044 ms。適応版と 1 世代を直接組にすると
−27.2%（8/8）で、M1 24 でも −22.1%（8/8）だった。

**ばらつきが大きい反例**　Intel 26 の 2 状態初回は適応版で 9.081〜26.213 ms、
1 世代で 12.303〜53.370 ms。基準より速かったのは適応版で 5/8 組。
再実行では 8/8 組。24 の毎回変更で初回に見えた大幅な短縮は再現せず、
4 状態でも符号が変わった。いずれも外れ値を除いていない。3、4 状態や毎回変更の
小差からは、休止による保存削減が検出費を回収したかを判別できない。

## CPU プロファイルで見る圧縮と展開

時間測定の後に各方式を別に起動し、1 場面当たり 69 候補を採取した。
数値は processChunkSync を含むスタックのサンプル数で、呼び出し回数ではない。

| Intel | 写真 | 圧縮 基準→適応 | 展開 基準→適応 | 全サンプル 基準→適応 |
|---|---|---:|---:|---:|
| [24](data/adaptive-trial/intel/worker24/) | 静止 | 185→19 | 377→374 | 772→612 |
| 24 | 毎回変更 | 206→191 | 371→360 | 852→795 |
| [26](data/adaptive-trial/intel/worker26/) | 静止 | 266→50 | 411→447 | 988→884 |
| 26 | 毎回変更 | 244→228 | 371→419 | 926→975 |

静止時の圧縮は M1（24 で 229→17、26 で 243→12）と同様に減った。
入力 PNG の展開は続く。250 µs 指定に対し Intel の各記録の実間隔中央値は
約 863〜1115 µs、最大 236 ms。M1 の中央値は 318〜333 µs。
この違いがあるため、サンプル数の差は時間に換算していない。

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

## V8 の生成コード

[取得スクリプト](../../scripts/v8/adaptive-code.py)は本物の Worker を単独で起動し、
時間測定と同じ順序で 6 場面を各 10 巡する。normal は通常の最適化設定で
`--print-opt-code --trace-deopt` を追加した。early はさらに Maglev と並行再コンパイルを
無効にし、TurboFan の呼び出ししきい値を 100 に下げた観察専用の実行。
各 JSON にコンパイル順、命令領域のバイト数、インライン化された関数、対象の解除理由を残し、
テキストには各関数の最後の逆アセンブルを保存した。左端は 16 進オフセット。
定数プール以降を省き、絶対アドレスとアドレスを組み立てる即値を伏せた。

ARM64 のコードは [Linux の専用ジョブ](https://github.com/sanohiro/casty/actions/runs/51387770052)
で取得した。[lscpu](data/adaptive-trial/neoverse/cpu.txt) の表示は Neoverse-V3。
M1 の時間とこの命令列を直接対応付けることはできない。両 Node 版の判断記録は
Ryzen とバイト単位で一致した。

[ARM64 の 24](data/adaptive-trial/neoverse/code24/early-lookupCrop.txt) では
1d8 の lsr で中央を求め、1f8、20c、220、234 の ldrb で順に +0、+3、+1、+2
のバイトを読む。238〜240 の 3 個の add はシフトを含む。
[26](data/adaptive-trial/neoverse/code26/early-lookupCrop.txt) も 214〜250 の
4 回の読み取りと 254〜25c の 3 加算。各読み取りの前に範囲確認が残る。
標本を組み立てた後は 24 の 268、26 の 284 で ucvtf、次に fcmp が現れる。

[参考コードの箇所](../../lib/png-patch.js#L119)は `raw.readUInt32LE(raw.length >>> 1)`。
[ネイティブ x64 の 24](data/adaptive-trial/intel/worker24/code/early-lookupCrop.txt)
では 25b、270、285、29a、[26](data/adaptive-trial/intel/worker26/code/early-lookupCrop.txt)
では 273、288、29d、2b2 の movzxbl が同じ順に読み込む。
x64 は shll 3 個と addl 3 個で合成し、24 の 2e9、26 の 301 から
vcvtqsi2sd と vucomisd が続く。どちらの CPU も 4 バイトを 1 回のロードには
まとめず、標本比較には浮動小数点命令が出た。標本は保存方法の選択だけに使い、
再利用には別に幅と Buffer.equals の一致が必要になる。

| TurboFan の命令領域 B | Intel 24 | Intel 26 | Neoverse 24 | Neoverse 26 |
|---|---:|---:|---:|---:|
| 通常の crop | 8712 | 9364 | 8288 | 8660 |
| early の crop | 9080 | 9340 | 8708 | 8984 |
| early の lookupCrop | 5056 | 5080 | 4128 | 4192 |

通常設定の [Intel 26](data/adaptive-trial/intel/worker26/code/normal.json) は
crop のインライン一覧に writeU_Int32BE、[Neoverse 26](data/adaptive-trial/neoverse/code26/normal.json)
は Deflate と zlibBufferSync が現れた。24 の一覧は両者同じだった。
4 条件とも通常設定で lookupCrop 単独の TurboFan 出力はなく、crop のインライン一覧にも
現れなかった。early では両 CPU とも lookupCrop が readUInt32LE と equals を
インライン化した。通常実行でもこの経路で動いたとは限らない。標本の読み出しは
対象の切り抜きにつき 1 回であり、命令数から Worker の速度差を説明するのは難しい。
次に切り分けるなら、同じ版と入力で標本読み出しだけを変え、通常の最適化設定で
実際に通った呼び出し経路と往復時間を比べたい。

## 実行記録と制約

最初の Actions 実行は Intel ジョブが成功し、補助の macOS ARM64 ジョブは
指定した Node パッケージに対象版がなく失敗したため、全体は失敗表示になった。
[パッケージ名を修正した再試行](https://github.com/sanohiro/casty/actions/runs/51387203606)は
Linux ARM64 の採取完了後も待機中だったため実行前に取り消した。
Apple Silicon での新規測定は含まない。Intel の各版で
[24](data/adaptive-trial/intel/check24.json)・[26](data/adaptive-trial/intel/check26.json)
とも別途 36 枚の検査を通過した。ローカルでの `test/kitty.test.js` は両版とも
77 件成功、ネイティブ kitty の 2 件はスキップ。inline の所有権テストも両版で成功した。
