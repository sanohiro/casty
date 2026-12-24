# upChannel の Ryzen x64 追試

対象は research/v8-allocation の b1b98cbe8b044f169ccb0bbfca0f061444556b61。
Ryzen 9 5950X、WSL2 Linux x64、32論理CPU、Node 24.1.0 / 26.15.1、Python 3.10.20。
env*.json に V8 等の版を保存。PR #112 のラボを再利用し、504枚のハッシュ一致を確認した。

**schedule・green・blue は両版で回復した。** 広域 Up の経過は短縮したが、
Node 26 の wide2 は順序を変えると対製品 CPU の符号が変わった。
局所5系列の対製品退行は両順・両版で残る。

## 出力と判定

両版の review は各27行で M1 の記録とバイト一致。内訳は5寸法、7合成例、寸法除外1群、
14系列。128×40、local=true。実 Worker の patch は座標と PNG を含め製品基準と一致し、
入力返却も一致した。null と undefined は同じ全面送信として扱う。

- schedule は30%時点で従来の下限384を維持し、45%への前倒しを回避。75%で1281を証明して停止。
  green と blue は5候補で upChannel だけが停止した。review の checkpoints の末尾は
  従来の赤の数で、選択色の数ではない。limit は1280で patch を保ち、plusOne と mixed は停止、
  different は停止なし。
- check は evalDensity、columns、rows、upHint、upChannel の順で直接 pair を追加検査。
  7系列 × None/Up × 隣接23組の計322組中、局所230組は製品がすべて patch、誤停止ゼロ。
  広域92組中 upChannel と upHint は92組、evalDensity は None の46組だけ停止。
  停止時の展開済みバイト合計も前二者で同じ（wide2 は55,533,111、wideLight2 は64,770,604）。
  この入力群で単一色選択が新たに停止を増やしたとは言えない。
- review 冒頭の320通りは元の赤用ヘルパーを検査する。別途 offset で生成版 upBound を
  R/G/B 各192通り、4寸法、None リセット、途中切断、1280前後を含む既知の変更セル集合と照合した。
  同じ色を全行で追うので、Up の差の累積と None のリセットが成立する。

### 色選択が停止を逃す反例

extra の末尾2件は512×800、Up、圧縮レベル0。白地の上12段の青だけを変えると停止する。
ここに初行の左端・中央・右端の3画素だけ赤の変化も加えると、同じ行で先に赤が選ばれ、
停止しなくなる。セル先頭で赤を拾うのは左端と中央の2セルだけ。青なら11段で1408セルを
証明できる。両版で全 Worker の出力は全面送信で一致した。これは性能上の取りこぼし。
仮説として、同一行で複数色が条件を満たし、最初の色の下限が256未満なら別の1色を試せる。
重複セルを加算せず独立に超過を判定する。局所での追加走査コストは未検証。

## 計時

各欄は upChannel の **CPU / 経過** の変化率（%、負が短縮）。
通常順は kit/base, evalDensity, upHint, upChannel。逆順は製品を先頭に残し候補だけ逆転。
毎回 seed を渡し、2周予熱後に開始位置を回す。1周4組、同じ周の比から8周の中央値を算出。
compare-*.jsonl の cpu は libuv 等も含むプロセス CPU、samples は応答までの経過（ms/組）。
トレースと計時は別プロセス。WSL2 の単発2試行で、通常運用の再利用頻度や再生速度は測っていない。

|Node|系列|対製品|対 evalDensity|対 upHint|逆順 対製品|逆順 対 evalDensity|
|---|---|---:|---:|---:|---:|---:|
|24|wide2|-20.0 / -33.7|-48.5 / -44.9|-0.9 / -0.6|-19.4 / -33.5|-48.6 / -50.4|
|24|wideLight2|-10.6 / -19.5|-32.0 / -32.7|+1.6 / +2.3|-6.3 / -21.1|-47.8 / -45.9|
|24|ad2|+85.3 / +60.8|+16.2 / +11.5|+2.6 / +2.0|+60.2 / +39.4|-12.0 / -7.6|
|24|window2|+29.3 / +16.8|+0.8 / +2.2|+1.8 / +0.1|+34.8 / +17.1|+13.1 / +6.4|
|24|quarter2|+12.3 / +6.3|+0.1 / +0.2|-2.3 / -1.3|+15.1 / +8.7|+0.8 / +0.5|
|24|edges2|+13.4 / +8.6|+4.9 / +6.6|+1.3 / +1.4|+10.5 / +5.9|+1.1 / +1.7|
|24|footer2|+15.0 / +4.6|-0.2 / -0.1|-2.6 / -3.8|+17.6 / +4.9|-0.0 / -1.3|
|24|allRows|-48.1 / -61.1|-1.3 / -0.9|+0.3 / -0.1|-47.8 / -61.2|+0.8 / +1.1|
|24|topOnly|+16.2 / -16.4|+1.5 / +2.7|+1.0 / +1.4|+15.2 / -17.5|+0.9 / +1.4|
|26|wide2|-10.1 / -32.1|-35.5 / -43.1|-1.9 / -2.5|+12.3 / -31.7|-12.2 / -42.5|
|26|wideLight2|-8.1 / -17.5|-24.5 / -31.0|+3.1 / +2.6|-7.8 / -21.0|-27.4 / -31.0|
|26|ad2|+28.1 / +9.3|+12.4 / -4.1|-2.6 / -1.2|+22.8 / +9.6|+2.8 / +6.1|
|26|window2|+22.4 / +9.4|+1.4 / +0.4|+1.3 / +0.2|+22.8 / +8.7|+4.5 / +1.1|
|26|quarter2|+19.6 / +10.9|+5.1 / +2.5|+3.8 / +1.8|+14.5 / +7.0|+4.5 / +0.7|
|26|edges2|+17.5 / +7.2|+2.5 / +3.1|+2.0 / +1.6|+6.9 / +3.5|-0.4 / -0.6|
|26|footer2|+15.4 / +3.9|-3.5 / -2.4|+1.6 / +1.3|+16.7 / +3.8|-5.0 / -2.3|
|26|allRows|-45.0 / -49.0|+3.1 / +11.9|+16.9 / +36.1|-33.8 / -53.5|+9.0 / +18.1|
|26|topOnly|+29.9 / -12.6|+17.1 / +5.2|+9.1 / +7.6|+12.6 / -19.3|-3.0 / +0.6|

wide2 は対製品経過が両順・両版とも8周すべて短縮。Node 26 の対製品 CPU は通常5勝、
逆順4勝で、対 evalDensity ほど安定しない。topOnly も経過と CPU が逆方向になる。
Node 24 の ad2 は逆順でも対製品 CPU +60.2%だが、対 evalDensity は +16.2% から
−12.0%に反転。分割展開など共通部分も含む製品差を色選択だけの費用とは解釈できない。

## x64 生成コード

channel24/26 の upChannel-normal と early は版ごとに最終ブロックの相対位置・命令名が一致。
upBound の最後の TurboFan 命令領域は24で2316 B、26で2380 B。movzxbl は11 / 13箇所。
通常設定の両版で依存関係の変更に伴う OSR コンパイル中断後に最適化コードを取得。
対象関数の bailout 行はなかった。静的な命令数から実行回数や局所退行の原因は分からない。

## 再現

この PR のルートで NODE24 と NODE26 に各 node の絶対パスを指定する。
PR #110 は b77b0c07eb9961638437f34ae45bd2cd36475724、
#112 は f58224493bf168119f3e8890dcfd57a8827e9519。空のラボなら以下で準備できる。

```bash
set -eu
git fetch origin refs/pull/110/head refs/pull/112/head
lab=$(mktemp -d)
out=$(mktemp -d)
python3 -B scripts/v8/continue_lab.py "$lab"
python3 -B scripts/v8/evaluation.py "$lab"
python3 -B scripts/v8/front-fixtures.py --portable "$lab/test"
python3 -B scripts/v8/continue-fixtures.py "$lab/test"
python3 -B scripts/v8/up.py "$lab"
"$NODE24" "$lab/up-input.mjs" "$lab/test"
(cd "$lab/test" && shasum -a 256 */*.png) > "$out/inputs.sha256"
python3 -B scripts/v8/up-channel.py "$lab"
for binary in "$NODE24" "$NODE26"; do
  PATH="$(dirname "$binary"):$PATH" bash scripts/v8/channel-run.sh "$lab" "$out"
done
for binary in "$NODE24" "$NODE26"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  PAIR_CPU=1 SCENES=wide2,wideLight2,ad2,window2,quarter2,edges2,footer2,allRows,topOnly \
    "$binary" scripts/v8/front-worker.mjs "$lab/test" kit/base "$lab"/{upChannel,upHint,evalDensity} > "$out/compare-reverse$v.jsonl"
done
python3 -B scripts/v8/channel-extra.py "$lab"
for binary in "$NODE24" "$NODE26"; do
  v=$("$binary" -p 'process.versions.node.split(".")[0]')
  cmp "$out/review$v.jsonl" "docs/v8/data/allocation/m1/up/review$v.jsonl"
  for c in 1 2 3; do "$binary" "$lab/channel-offset$c.mjs"; done > "$out/offset$v.jsonl"
  "$binary" "$lab/channel-extra.mjs" "$lab" > "$out/extra$v.jsonl"
  "$binary" "$lab/channel-check.mjs" "$lab" > "$out/check$v.jsonl"
done
```
