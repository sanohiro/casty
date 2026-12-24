# Ryzen x64 での初回比較と切り抜き再圧縮

research/v8-allocation の 8e767c33037e45d8880f4098fd1767ff575b90a3。
Ryzen 9 5950X、WSL2 Linux x64、32論理CPU、Node 24.1.0 / 26.15.1、Python 3.10.20。
V8 と zlib 等は env*.json に記録。両版を直列に実行。Chrome 入力はラボに無く、合成入力に限定した。

## 初回比較のどこで増えるか

両表とも **プロセス CPU / 実時間**（ms/組）。毎回 seed を渡し local=true、128×40。
各場面・方式・周ごとに独立プロセスで8組予熱後、隣接23組を2巡。46組連続処理の合計を
46で割り、初回比較5周、再圧縮6周の中央値を表示。周ごとに順序を回し、増減率は同じ周の比の中央値。
プロセス起動は含めず、計時中はトレースなし、負荷用 I/O なし。
local と encode は独立で base も別測定。compare-local は別途同一プロセスでの出力照合と計時。

|Node|場面|base|preparedSync|evalBulk|evalDensity|upChannel|末列の対 base %|
|---|---|---:|---:|---:|---:|---:|---:|
|24|ad2|3.464 / 2.861|3.563 / 2.980|4.134 / 2.939|5.554 / 4.012|4.849 / 3.464|+40.0 / +16.9|
|24|window2|6.352 / 5.976|6.874 / 6.391|7.493 / 6.424|8.071 / 6.892|8.132 / 6.809|+28.3 / +12.7|
|24|wide2|4.658 / 4.281|6.500 / 6.219|7.584 / 6.238|8.620 / 6.670|3.813 / 3.066|-17.8 / -28.2|
|26|ad2|3.045 / 2.409|3.267 / 2.596|4.295 / 2.833|4.661 / 3.098|4.453 / 2.951|+47.0 / +22.5|
|26|window2|6.282 / 5.810|6.414 / 5.897|7.493 / 6.142|8.065 / 6.684|8.171 / 6.765|+30.1 / +16.4|
|26|wide2|4.236 / 3.879|7.161 / 6.761|5.792 / 4.429|6.123 / 4.773|4.965 / 3.060|+17.0 / -22.4|

- preparedSync は圧縮入力を2本分別々に保持し、検査と非同期の呼び出しを残して同期展開。
  evalBulk は2本を並行して一括展開、evalDensity は分割と面積検査を追加、upChannel は
  色選択とセル下限の検査を追加した。各差にはメモリ管理やスケジューリングの影響も含む。
- window2 の隣接段階の CPU 変化は24で +8.5%、+10.0%、+7.0%、+0.5%、
  26で +1.3%、+18.9%、+8.1%、+1.3%。両版とも並行一括化と分割で各5周すべて増加。
  ad2 もこの2段階で各5周増えた。色選択を追加する前から局所の負担が生じている。
  wide2 では途中終了で実時間を取り戻す一方、26の CPU は base を超えた。
- window2 のピーク RSS 中央値は26の preparedSync 181.9 → evalBulk 229.8 → upChannel 235.1 MiB。
  24では185.9 → 186.4 → 189.0 MiB。プロセスの最大値なので保持量や原因までは特定できない。
- prof* は別実行の Worker プロファイル（250 µs、23更新に一度 seed、予熱後69更新）。
  base の同期再圧縮に分類されたサンプルは window2 が24で591/971、26で603/981、
  ad2 は133/407、137/381。window2 で再圧縮を調べる動機になる。
  libuv 側の CPU を直接測れず、この比率を毎回 seed の計時には適用できない。

## 再圧縮だけを変えた場合

製品 base の level 1 に対し、hist は単一のローカル切り抜きで容量に余裕があり、
ヒストグラムと隣接一致検査を通れば level 0。match はさらに16地点で直前32 KiBに
同じ8バイトがあれば level 1 に戻す。upChannel との組み合わせは測定していない。

|Node|場面|base|hist|match|末列の対 base %|
|---|---|---:|---:|---:|---:|
|24|ad2|3.273 / 2.725|3.518 / 2.949|3.380 / 2.814|+2.1 / +2.0|
|24|window2|6.434 / 6.056|3.644 / 3.264|3.746 / 3.410|-41.7 / -43.5|
|24|quarter2|9.909 / 9.475|5.163 / 4.757|5.301 / 4.858|-46.6 / -48.8|
|24|topOnly|8.129 / 7.140|7.223 / 6.162|8.165 / 7.115|+0.7 / +0.1|
|26|ad2|3.051 / 2.413|3.167 / 2.490|3.110 / 2.442|+1.6 / +1.0|
|26|window2|6.298 / 5.817|3.679 / 3.096|3.705 / 3.172|-41.3 / -45.5|
|26|quarter2|9.744 / 9.281|4.820 / 4.356|4.927 / 4.453|-49.5 / -52.0|
|26|topOnly|7.638 / 6.760|6.660 / 5.691|7.669 / 6.796|+0.4 / +0.4|

window2 と quarter2 は両版とも hist と match の各6周すべてで CPU と実時間を短縮。
ad2 は転送量が変わらず、match の CPU 中央変化は両版で小幅増。topOnly は hist で CPU を
削減しても転送量が約2.93倍になる。match はこの増加を避け、実時間は base に近かった。

## 出力検証と転送量

両版の synthetic と pixels はそれぞれバイト一致。合成6系列 × 隣接23組で3方式の
矩形・展開後の切り抜きデータ・返却入力を照合。下表は全面送信への切替を含む PNG
ペイロード合計（バイト）。Kitty 制御列、ファイル I/O、端末での表示時間は含まない。

|場面|patch 組数|base|hist|match|
|---|---:|---:|---:|---:|
|ad2|23|986,028|986,028|986,028|
|window2|23|4,697,478|4,696,698|4,696,698|
|quarter2|23|8,344,016|8,342,696|8,342,696|
|topOnly|23|2,169,483|6,363,065|2,169,483|
|wide2|0|24,668,914|24,668,914|24,668,914|
|edges2|23|8,339,706|8,339,706|8,339,706|

window2（480×270）と quarter2（640×360）は実 Worker が返した全切り抜きを直前の RGB に
貼り戻し、候補の全画素と一致。choose の再評価と実際の IDAT の再圧縮照合で両候補とも
奇数フレーム12組が level 0、偶数11組が level 1。前者はノイズ部分が全面を占め、
level 0 の方が1組当たりそれぞれ65、110バイト小さい。
生の周期ブロック4種では周期1021で全方式同サイズ、8191、16381、32003では
hist のみ388,771バイトに膨らみ、match は base と一致した。

### match をすり抜ける strips

window2 の第1候補を17区間に分け、各区間で先頭付近のノイズ7行を次の7行に複製した。
1280×720 RGB8 Up の実入力を生成し、同じ基準画像に対する3方式を照合した。
16地点がどれも複製部分を捉えず、hist と match がともに level 0 を選ぶ。
全面959,113バイトに対して予算には収まり、画素も一致するが、
切り抜きは **244,396 → 389,188 バイト（+144,792、+59.2%）** に増加した。

pixels の hits は元の検査点と、各点を間隔の1/4だけ前に移した検査点の一致数。
反例では0/16から16/16になり、通常2系列のノイズ24組では両方0/16だった。
次の仮説は規則的な検査格子への依存を減らすこと。同じ16回の一部をずらす方法なら
検査回数を保てるが、別の反復を見逃し得る。位置変更はオフライン照合のみで、速度も未検証。

## 再現手順

この PR ルートで NODE24、NODE26 を各 node の絶対パスに設定する。
PR #108 の 6400d39b36e59f302749d8f4bf6e9e66e20a4eb8 から計時器を取得。
PR #110 と #112 はラボの再構築に使う。実測は PR #113 のラボを再利用し、
504枚の SHA-256 が同じことを確認した。結果は追記されるので必ず空の出力先を使う。

```bash
set -eu
git fetch origin refs/pull/108/head refs/pull/110/head refs/pull/112/head
lab=$(mktemp -d)
out=$(mktemp -d)
python3 -B scripts/v8/continue_lab.py "$lab"
python3 -B scripts/v8/evaluation.py "$lab"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
python3 -B scripts/v8/up.py "$lab"
"$NODE24" "$lab/up-input.mjs" "$lab/test"
python3 -B scripts/v8/up-channel.py "$lab"
(cd "$lab/test" && shasum -a 256 */*.png) > "$out/inputs.sha256"
python3 -B scripts/v8/local-encode.py "$lab"
for binary in "$NODE24" "$NODE26"; do
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/local-cost.sh "$lab" "$out"
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/encode-run.sh "$lab" "$out"
done
python3 -B scripts/v8/local-report.py "$out" > "$out/report.txt"

# Keep the six synthetic scenes and the four period controls.
sed -e "/'corpus\/normal'/d" -e "s/    CROPS:.*/  })){/" \
  -e "s|from './local-encode.mjs'|from './match/lib/local-encode.mjs'|" \
  scripts/v8/encode-check.mjs > "$lab/synthetic-check.mjs"
sed '/^for(const name of Object.keys(scenes))/,$d' "$lab/up-input.mjs" > "$lab/encode-fixture.mjs"
echo 'export {paint,encode};' >> "$lab/encode-fixture.mjs"
for binary in "$NODE24" "$NODE26"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  "$binary" "$lab/synthetic-check.mjs" "$lab" > "$out/synthetic$v.jsonl"
  "$binary" scripts/v8/encode-pixels.mjs "$lab" > "$out/pixels$v.jsonl"
done
```

local-report.py の任意の check 入力は22件を想定するため、短縮版は synthetic に分けた。
