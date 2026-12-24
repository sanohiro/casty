# Ryzen x64 で入力再利用と途中終了後の解放を組み合わせる

実行した [880d7b0](revision.txt) は PR #109 の最初の割当試験より新しい。試験の基準は **evalDensity**。製品基準は出力照合だけに使用した。Ryzen 9 5950X、Linux WSL 2、32論理 CPU、CPU 時間の cgroup 上限なし、専有保証なし。Node 24.1.0 / 26.15.1、V8 13.6.233.10 / 14.6.202.34、Python 3.10.20。以下の対は原則この順。元の168枚は M1 の固定入力と全件 SHA-256 が一致。

|略号|方式|入力領域の再利用|途中終了後の出力解放|
|---|---|---|---|
|D|evalDensity|なし|GC に任せる|
|R|release|なし|close 後に切り離す|
|P|poolSeed|あり|GC に任せる|
|C|combinedRelease|あり|close 後に切り離す|

入力スロットは同時処理する2本で別々に確保し、文字列の基準は片方に復号して IDAT を詰める。候補の入力は返却する。エラー時は未完了の書き込みがあり得るのでスロットの参照を破棄する。出力の切り離しは両 write 成功、面積判定で途中終了、各ストリームの close、専用領域の確認が条件。継続して画素を使う場合には行わない。

## 元の試験が停止した理由と対処

[指定スクリプト](https://github.com/sanohiro/casty/blob/880d7b0a61884ba5b07dd2fc2a4d030a369d50bf/scripts/v8/factor-run.sh)は両版とも80プロセス完了後、topOnly・rare の最初の evalDensity で time.mjs 55行目の検査が false !== true となった。[未修正の記録](unmodified)は集計対象外。切り離しも再利用もない対照で再現する。

計時前の8組は i = −8 から −1、画像番号16から23。rare は番号1でしか基準を渡さず、最初の16番に対して比較する基準がない。全画面の返答が正しいが、この検査は切り抜きを期待する。全行や after14 では全画面を期待するため、基準なしでも通ってしまう。特に全行では準備時の経路が変わる。通過分も流用せず、[最小修正](warmup.patch)で両版全条件を新しい保存先に取り直した。

修正は i = −8 のときだけ rare にも15番を基準として渡す。判定と計測区間は不変。準備8組の後、1–23番を2巡する。idle は毎回、rare は各巡の先頭だけ基準を渡す（46回対2回）。全行では途中終了後に候補のコピーが次の未展開基準となるため、rare でも次の比較にストリームを使える。after14 と topOnly は一度完全展開すると展開済みの基準を使える。したがって外部から渡す基準の頻度と内部の展開回数は別に考える必要がある。

### ARM 側の後続修正との照合

[初版 d3d4570](https://github.com/sanohiro/casty/commit/d3d4570205d9d9d3dbc6dd846082d6f63914b987) は同じ準備先頭を対象にしているが、sed の置換側で最初の `&&` がエスケープされず、一致文字列が2回入る。生成した time.mjs は両版で `node --check` が `SyntaxError: Unexpected identifier 'seed'` になった。[修正版 840cd10](https://github.com/sanohiro/casty/commit/840cd10af786bfc8ef93f823dcfc357790539d69) は両方の論理積をエスケープし、生成時の検査も追加した。

6400d39 の release-run.mjs から各版の factor-run.sh の生成部分で time.mjs を作り、seed を省く条件を照合した。

- Ryzen 計測時の warmup.patch は `(burst || (load==="rare" && i!==-8)) && index!==1`
- 840cd10 は `i!==-8 && (burst || load==="rare") && index!==1`

生成コードのほかの部分は一致。両版で各ループの全反復について渡す基準の番号と省略位置を比較し、idle と rare は準備を含む各54回すべて一致した。計測46組の seed はそれぞれ46回と2回。式の差が出る burst かつ i = −8 は到達せず、診断用 burst も i = 0 からの69回すべて一致した。**既存の計測条件が 840cd10 と同等のため再計時はしていない。** 実測 SHA は引き続き 880d7b0 と warmup.patch。840cd10 で再現するときは下記の git apply と最後の git restore を省く。

## 検査

各版で隣接161組の evalDensity と C の直接判定・復元結果、および製品基準を含むパッチ・入力返却を照合。左右の破損4件、切り離し2本、保持した画素、転送拒否の検査も通過。キュー試験は R と C を含む11方式 × 9応答。さらに別プロセスで4方式すべてと製品基準について、準備を含む各54組 × 6条件の返却入力とパッチ内容を照合した。返却後の入力をゼロで上書きし、保持中の画像との共有も検査した。

## 測定

1条件4方式を毎巡1つずらして4巡。方式ごとに新しいプロセスを起動し、各版96プロセス。トレースなし。CPU は親とプールを含むプロセス CPU、経過時間は46組全体を46で割る。応答 p95 は46件の昇順44番目。ピーク RSS は準備を含むプロセス通算で、Worker 終了前に取得。afterKiB は終了50 ms後。意図的な競合 I/O、プロファイル、実端末、Chrome、他 CPU は今回の4条件に含めていない。

表は4巡の中央値。[集計](summary.txt)の比率は同じ巡の値で比を取ってから中央値を求めたため、表の中央値どうしの比とは異なる。

### 全行では入力再利用と出力解放を併用したときに差が大きい

|Node・seed|CPU ms/組 D / R / P / C|ピーク RSS MiB D / R / P / C|経過 ms/組 D → C|応答 p95 ms D → C|
|---|---|---|---|---|
|24 毎回|4.01 / 4.01 / 3.79 / 3.49|204 / 189 / 193 / 178|2.72 → 2.40|3.79 → 2.87|
|24 23回に1回|4.32 / 3.38 / 3.86 / 2.82|230 / 238 / 219 / 202|2.27 → 1.77|3.41 → 1.90|
|26 毎回|4.68 / 3.56 / 4.12 / 2.80|230 / 218 / 210 / 165|2.65 → 1.76|3.69 → 2.02|
|26 23回に1回|4.25 / 3.47 / 3.79 / 2.59|224 / 236 / 214 / 177|2.31 → 1.59|3.13 → 1.63|

全行では両版・両頻度で C の CPU とピーク RSS が全4巡で D を下回った。毎回の CPU は −10.6 / −40.4%、RSS は −13.6 / −28.3%。23回に1回では CPU −34.5 / −39.1%、RSS −12.1 / −20.8%。一方、24・毎回の C が P より CPU を減らしたのは2/4巡で、この条件では解放の上乗せは一定しない。

**反例**　23回に1回の全行では解放だけの R は D より CPU が −21.4 / −19.5% でも、ピーク RSS が +3.1 / +5.1% と両版全巡で増えた。同じ解放を P に加えると RSS は −7.5 / −17.1% と全巡で低下。出力を早く切り離せばプロセスのピークも下がるとは限らない。

### 交互作用

各巡で加法尺度の交互作用 (C − P) − (R − D) を求めた。負なら入力再利用ありでの解放効果がより削減方向。括弧内は4巡の最小と最大。単純な削減率の足し算を避けるため実単位を用いた。

|全行|CPU ms/組|ピーク RSS MiB|
|---|---:|---:|
|24 毎回|−0.063（−1.303〜+0.453）|−2.3（−24.1〜+18.3）|
|24 23回に1回|−0.084（−0.145〜−0.056）|−22.4（−31.9〜−18.5）|
|26 毎回|−0.192（−0.317〜−0.102）|−34.7（−44.3〜−25.0）|
|26 23回に1回|−0.352（−0.499〜−0.240）|−48.3（−49.8〜−45.7）|

26は両頻度で CPU と RSS の交互作用が全巡負。24の毎回は符号が割れる。RSS は異なる時点での最大値の差であり、同時に解放したバイト数を意味しない。4巡の範囲は信頼区間ではない。

### 途中終了しない場面

|場面・seed|CPU 変化 P/D|CPU 変化 C/D|CPU 変化 C/P|RSS 変化 C/D|
|---|---:|---:|---:|---:|
|after14 毎回|−18.1 / −8.1%|−17.7 / −8.2%|+0.5 / +0.1%|−4.4 / −24.9%|
|after14 23回に1回|−2.2 / −1.0%|−1.4 / −0.9%|+0.7 / −0.4%|−1.4 / −1.1%|
|topOnly 毎回|−5.5 / −5.5%|−5.9 / −6.1%|+0.3 / −0.9%|−4.3 / −22.4%|
|topOnly 23回に1回|−4.0 / −3.6%|−5.2 / −4.1%|−1.5 / −0.6%|−1.9 / −3.3%|

この2場面では解放対象となる skip がない。毎回の利点は主に入力再利用で説明でき、特に26の RSS 差は基準保持で縮む。24の after14 毎回でも解放処理が発動しないのに CPU の交互作用は +0.392 ms/組、4巡とも正だった。コード形状、処理順、GC、OS 負荷を分離していないため、符号の一致だけを機構の証明には使えない。

全行で seed が少ないほど外部からの文字列復号は減るが、skip 後に返却する候補のコピーは残る。次はこのコピーと入力スロット、非同期出力を別々に追い、GC の直前・直後でどの領域が重なるかを比べたい。先行試験の未展開ペアの利益を、比較休止のある実表示にそのまま適用できない。

## 再現

この結果を含む PR #109 の checkout で実行する。履歴に [PR #108 の固定版](https://github.com/sanohiro/casty/commit/6400d39b36e59f302749d8f4bf6e9e66e20a4eb8) と 880d7b0 が必要。NODE24 と NODE26 は指定版の実行ファイルの絶対パス。元の失敗を再現する場合は修正適用を省略し、別の空の出力先を使う。factor の計時結果は追記形式。

~~~bash
set -eu
repo=$PWD
saved=$repo/docs/v8/data/allocation/ryzen/factor
tmp=$(mktemp -d)
lab=$tmp/lab
out=$tmp/out
mkdir "$lab" "$out"
git worktree add --detach "$tmp/src" 880d7b0a61884ba5b07dd2fc2a4d030a369d50bf
cd "$tmp/src"
git apply "$saved/warmup.patch"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
(cd "$lab/test" && shasum -a 256 */*.png) | cmp - "$saved/inputs.sha256"
for builder in continue_lab evaluation allocation factor; do
  python3 -B "scripts/v8/$builder.py" "$lab"
done
for binary in "$NODE24" "$NODE26"; do
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/factor-run.sh "$lab" "$out"
done
for binary in "$NODE24" "$NODE26"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  "$binary" "$repo/scripts/v8/factor-verify.mjs" "$lab" > "$out/verify$v.jsonl"
done
python3 -B "$repo/scripts/v8/factor-ryzen-report.py" "$out"
python3 -B "$repo/scripts/v8/factor-ryzen-report.py" "$saved" | diff - "$saved/summary.txt"
cd "$repo"
git -C "$tmp/src" restore scripts/v8/factor-run.sh
git worktree remove "$tmp/src"
~~~
