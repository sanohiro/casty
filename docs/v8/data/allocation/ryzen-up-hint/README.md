# Ryzen x64 での Up セル判定追試

対象は research/v8-allocation の 5844127310350a6f3f1955e75ef8b6e7c4c165dc。
PR #110 の b77b0c07eb9961638437f34ae45bd2cd36475724 から生成器を取得。
Ryzen 9 5950X、WSL2 Linux x64、32 論理 CPU、Node 24.1.0 / 26.15.1
（詳細は env24.json と env26.json）、Python 3.10.20。専有機での測定ではない。

両版で Up の広域46組すべてを途中終了できた。wide2 では製品基準から CPU と経過がともに減った。
wideLight2 は経過だけが安定して減り、局所5系列は両版とも製品基準より重い。
さらに、証明できたセル数を次回検査の時点にも使うと、従来拾えた広域変更を取りこぼす場合がある。

## 出力と展開量

1280×720、RGB8、128×40、local=true。PR #110 の7系列 × None/Up × 隣接23組。
336枚の SHA-256 は m1/counter と照合。残る計時用168枚も evaluation/m1/pair と一致。
check は製品 Worker の判定と各 pair の途中終了を照合。review ではさらに全候補の実 Worker で
返却入力の有効範囲と patch（座標・PNG を含む）を検査。全面送信の null と undefined だけ同一視。
各版とも322組すべて一致。途中終了数は次の通り。

|対象|組数|製品 patch|evalDensity|columns|rows|upHint|
|---|---:|---:|---:|---:|---:|---:|
|ad, window, quarter, edges, footer 両フィルター|230|230|0|0|0|0|
|wide0, wideLight0|46|0|46|46|46|46|
|wide2, wideLight2|46|0|0|46|46|46|

check の lengths は停止時だけの両画像の展開済みバイト合計。wide2 は rows の
76,400,651 から upHint の 55,533,111 へ、wideLight2 は 79,565,612 から
64,770,604 へ減少。evalDensity のゼロは停止なしを表す。割当量や RSS は測っていない。

## 性能

計時はトレースなし別プロセス。各版を直列実行。毎回 seed を渡す温まった Worker で、
2周予熱後に開始順を回し各周4組 × 8周。CPU は libuv 等も含むプロセス全体、経過は応答まで。
各欄は **CPU / 経過** の変化率（%、負が短縮）。各周で upHint を比較相手で割った比の中央値。
通常順は kit/base, evalDensity, rows, upHint。追加試行では基準を残して候補順を逆転した。
生データは compare-*.jsonl（ms/組）、summary*.txt は各基準比と短縮周数。columns は計時対象外。

|Node|系列|対製品|対 evalDensity|対 rows|逆順で対製品|
|---|---|---:|---:|---:|---:|
|24|wide2|-23.1 / -33.9|-55.8 / -54.2|-18.4 / -21.3|-22.7 / -37.1|
|24|wideLight2|+1.7 / -7.6|-45.8 / -40.7|-6.0 / -7.2|+12.0 / -11.8|
|24|ad2|+25.9 / +7.5|-27.0 / -23.6|-0.4 / +2.3|+31.6 / +8.6|
|24|window2|+21.1 / +9.8|+0.5 / -0.4|+0.6 / +0.2|+21.2 / +10.3|
|24|quarter2|+13.3 / +7.3|-1.0 / -0.0|-2.3 / -2.4|+12.5 / +6.3|
|24|edges2|+10.3 / +5.2|+1.4 / +1.4|+1.6 / +0.5|+12.8 / +6.9|
|24|footer2|+17.1 / +5.3|-1.0 / -1.2|+0.7 / +0.3|+15.3 / +4.2|
|24|wide0|-17.3 / -22.6|+3.8 / +3.7|+1.4 / +2.7|-18.8 / -25.9|
|24|allRows|-48.4 / -62.0|-3.4 / -3.1|-1.2 / -0.8|-47.1 / -60.4|
|24|after14|+11.2 / -18.1|-0.2 / +0.3|+0.9 / +1.2|+12.1 / -16.7|
|24|topOnly|+17.3 / -16.4|+2.0 / +3.2|-1.5 / -1.8|+15.4 / -17.4|
|26|wide2|-9.6 / -27.7|-30.7 / -43.0|-18.6 / -20.9|-9.1 / -31.6|
|26|wideLight2|+7.6 / -21.8|-21.3 / -32.8|-12.9 / -12.8|-3.2 / -20.4|
|26|ad2|+51.1 / +11.0|+13.6 / +6.2|-2.6 / +1.7|+25.9 / +5.2|
|26|window2|+18.8 / +9.9|+5.8 / +3.5|+1.1 / +1.6|+21.3 / +8.5|
|26|quarter2|+10.5 / +6.7|-0.3 / +1.2|-2.3 / -1.3|+11.9 / +5.5|
|26|edges2|+8.2 / +4.5|+1.0 / +1.2|+0.4 / +0.7|+12.6 / +6.9|
|26|footer2|+17.1 / +6.0|-1.0 / +0.4|-2.2 / -2.7|+16.1 / +5.3|
|26|wide0|-16.2 / -20.4|-5.5 / -1.6|+1.5 / +0.5|-15.0 / -22.9|
|26|allRows|-28.2 / -56.8|+5.4 / -0.9|-1.4 / +1.8|-47.4 / -62.8|
|26|after14|+10.5 / -19.7|-0.2 / +1.8|+0.7 / +0.1|+13.0 / -15.9|
|26|topOnly|+15.6 / -18.7|+3.1 / +2.1|-0.2 / -0.8|+13.2 / -19.1|

wide2 の対製品経過は両版・両順で各8周全勝。一方 Node 26 の逆順では対 rows で
CPU +17.7%、経過 −19.9%。wideLight2 の同版対製品 CPU も +7.6% から −3.2% に反転した。
並列展開の待ち短縮と CPU 節減は別に評価したい。局所の製品比退行は逆順でも残るが、
通常順の window2 から footer2 の対 rows CPU 差は絶対値で2.3%以内。
ad2 の対 evalDensity CPU は版で符号が異なる。分割展開など共通部分の費用を含むので、
製品との差全体を赤の走査に帰せない。実運用の seed 頻度、再生 FPS、機械語、プロファイルは今回未検証。

## 証明の範囲と反例

- Worker 側で local かつ 128×40、pair 側で同寸法の非インターレース RGB8、
  幅は128の倍数で256以上、高さは40の倍数で80以上、各辺16384以下、展開後32 MiB以下。
  この前提で行幅 3w+1、セル幅 3w/128 バイト、高さ h/40 行が整数になる。
  upBound 単体には寸法検査がない。端数を切り捨てた格子や inline の面積閾値には流用できない。
- up-rows は短い側と画像末尾を上限に、両方揃った完全な行だけを使う。
  同じ Up なら前行の差に残差の差を加えて Uint8 で mod 256、同じ None なら前行を捨てる。
  左右が同じ順で混在しても成立し、異なるフィルターまたは未対応値でその先を打ち切る。
  共有配列は同期走査ごとに初期化。セル先頭行の左端赤が異なればそのセルを一度だけ数えられる。
  一致は無変化を意味しない。破損 PNG や未展開の末尾の妥当性を保証する検査ではない。
- lowerBound はセル内2行目を比較し、Up の参照行も同じセル内。証明集合が重なるため
  max は安全だが加算は不可。5120セル中ちょうど1280なら patch が可能。超過には
  最短でも11段目先頭まで h/4+1 完全行が必要（720p で181行）。
  upHint の2行目 Up と初行左・中央・右の赤の不一致は走査のきっかけに限る。
  初回に条件を外すと再検査でも赤の走査はない。
- review の先頭5件は5寸法 × 64通り。元 RGB を正解に、None、Up、共通混在、途中の左右不一致、
  左右別の行途中切断と11段目の前後を検査した。rows の数と columns の超過判定が一致。
  rejected の7件は寸法ゲートだけのヘッダー改変で CRC は更新していない。
- 追加の有効な512×800 PNG 6組は製品と全 Worker の出力一致。limit は1280で patch、
  plusOne は1281で upHint だけ停止。green は緑だけ12段変えても赤では拾えず、
  mixed は共通混在で停止でき、different は左右 Up/None で停止なし。
  製品は混在を patch 対象にしない。これらは通常の322組に含めない。

### schedule で検査を早めすぎる例

Up、無圧縮ブロック。先頭8段の赤と、段0〜2・20〜27の2行目の緑を変更。
実際に変わるのは16段2048セル。review の checkpoints は圧縮入力の30/45/75%を
別途展開した [完全行数, lowerBound, upBound]。stops の順は evalDensity, columns, rows, upHint。

|入力位置|完全行|lowerBound|upBound|
|---|---:|---:|---:|
|30%|240|384|1024|
|45%|360|384|1024|
|75%|600|1281で打ち切り|1024|

従来は384なので75%へ進み停止する。upHint は1024に増えたため45%へ進み、
超過しないまま次は全展開になる。出力の誤りはない。
試作 alt は初回の lowerBound が256以上なら、赤の証明が1280を超えない限り従来の
検査時点を維持する。256未満なら赤で2回目を追加できる。両版で schedule の停止を回復し、
元の322組の check と alt-check は lengths を含め同一。試作の計時なし。
早期に十分な差が現れる別系列では検査を遅らせるリスクがある。

## 再現

この PR のルートで NODE24、NODE26 に各 node の絶対パスを設定する。GNU sed を使用。

```bash
set -eu
git fetch origin refs/pull/110/head
lab=$(mktemp -d)
out=$(mktemp -d)
python3 -B scripts/v8/continue_lab.py "$lab"
python3 -B scripts/v8/evaluation.py "$lab"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
python3 -B scripts/v8/up.py "$lab"
"$NODE24" "$lab/up-input.mjs" "$lab/test"
(cd "$lab/test" && shasum -a 256 */*.png) > "$out/inputs.sha256"
for binary in "$NODE24" "$NODE26"; do
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/up-hint.sh "$lab" "$out"
done
for binary in "$NODE24" "$NODE26"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  PAIR_CPU=1 SCENES=wide2,wideLight2,ad2,window2,quarter2,edges2,footer2,wide0,allRows,after14,topOnly \
    "$binary" scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{upHint,rows,evalDensity} > "$out/compare-reverse$v.jsonl"
done
for order in hint reverse; do
  python3 -B scripts/v8/evaluation-report.py "$out"/compare-"$order"{24,26}.jsonl
done
alt=$(mktemp -d)
ln -s "$lab"/{test,evalDensity,columns,rows} "$alt"
cp -r "$lab/upHint" "$alt/"
sed -i '0,/cells=Math.max(cells,upBound(left,right,w,h));/s//{ const n=upBound(left,right,w,h); if (n>1280 || cells<256) cells=Math.max(cells,n); }/' "$alt/upHint/lib/continue.mjs"
for binary in "$NODE24" "$NODE26"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  "$binary" scripts/v8/up-review.mjs "$lab" > "$out/review$v.jsonl"
  "$binary" scripts/v8/up-review.mjs "$alt" > "$out/alt$v.jsonl"
  "$binary" scripts/v8/up-check.mjs "$alt" > "$out/alt-check$v.jsonl"
  cmp "$out/check$v.jsonl" "$out/alt-check$v.jsonl"
done
```
