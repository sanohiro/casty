# casty 2.x で優先したいブラウザ品質の改善

調査対象は [2.x の 744ba11](https://github.com/sanohiro/casty/tree/744ba11dde22d0371920951ad2304cdf23332a11)。Linux、Chrome Headless Shell 140.0.7339.207 と 159.0.8154.59 で検証した。試作と記録はローカルの work/quality.srH4に置いた。製品ブランチへの適用前の結果である。

## 1. プルダウンで背後の要素が押される問題を先に直す

同じ座標に選択リストとボタンを重ねた最小ページで再現した。両バージョンで、通常の単一選択を開くと CSS の `:open` は真になった。動作中のストリームに選択肢は映らず、静止後のスクリーンショットには映った。2番目の選択肢をクリックすると値は変わらず、背後のボタンに信頼済みクリックが届いた。矢印キーと Enter は有効だった。

[Chromium のキー送信とマウス送信](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/input_handler.cc#L1271-L1440) では送信先の決め方が異なる。画像だけを直すと誤クリックが残る。[TWeb](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/electron/preload.cjs#L7301-L7314) は独自リストを描いている。

- 内蔵ページで先に対処する。`lib/pages/page.css` で対応ブラウザの単一選択と `::picker(select)` に `appearance:base-select` を適用する試験では、端末のセル座標によるクリックで PDF 用紙を Letter に変更し、保存まで確認できた。製品化時は狭い幅、長い選択肢、無効な項目、Esc、明暗両方をテストする。
- 一般サイトへの一括適用は避ける。幅指定のない欄が 188×19 から 67×28 CSS px に変わった。押下時限定でも隣のボタンが移動した。[Chrome の解説](https://developer.chrome.com/blog/a-customizable-select/) にも最長項目による幅の決まり方が変わるとある。
- 通常の選択欄と `showPicker()` で開いた日付・時刻・色の入力欄で、次の `pointerdown` の時点では既に[開閉状態](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:open)が閉じていた。試験では CDP の押下送信前にネイティブの開いた欄を識別し、その押下と解放を送らず Esc を送ると背後のクリックを防げた。これは誤操作防止策であり、マウスでの選択は別途必要。ページ内で動く base-select は通常通り選択させる。
- 全クリックへの一律の DOM 探索は保留する。5万要素の最小ページで `querySelector` を含む CDP 1往復の中央値は約1.8ms、P95 は約2ms。フォーカスだけを見ると、別ボタンから開いたピッカーを見落とす。実装前に iframe、Shadow DOM、入力途中の画面遷移、カスタムコンボボックス、複数選択、ゲーム中の連打を確認する。`datalist` は候補表示を再現できていない。



## 2. tmux が確実に隠したときだけキャプチャを停止する

現行の `bin/casty.js` はタブ間でストリームを1本に絞り、`lib/kitty.js` はローカルで操作可能な tmux のペイン位置を500msごとに確認する。非表示状態は復帰時の再描画に使っている。試作ではこの確認に項目を追加した。

- [tmux の window_active_clients](https://github.com/tmux/tmux/blob/3.5a/format.c#L704-L728) が 0、または `window_zoomed_flag=1` かつ `pane_active=0` なら停止候補。3.5a と 3.7c でデタッチ、別ウィンドウ、他ペイン拡大、グループ化した別セッションからの表示を確認した。分割で隣にフォーカスがあるだけなら続行する。
- `SSH → tmux` など casty から同じ tmux の状態が読める場合に絞る。`tmux → SSH` など外側の状態を読めない場合、判定に失敗した場合は表示扱いにする。既に停止中の問い合わせ失敗でも復帰できるようにする。DA1 応答の欠落も、単独では非表示の証拠にならない。
- `changeView` でタブ切替、リサイズ、復帰を直列化し、非表示中はスクリーンキャストと静止画取得を止める。Chrome のページ、音声、通信は動かす。復帰時に位置と寸法を確認し、古い比較・未送信フレームを破棄してバーと全画面を再送する。サイズ問い合わせとフレームの遅延応答、開いたままのダイアログ、停止中のポップアップやタブ閉鎖もテストする。

### 実測

Linux、Chrome 159、kitty 0.41.1、Xvfb、tmux 3.7c。背景色と数字が変わり続けるページを表示。切替から1.2秒待ち、続く4.5秒間の casty の `frame-sent` を集計した。各行は一例。端末に実際に表示された枚数や SSH 回線を通ったバイト数は測定していない。

| 転送方式 | 別ウィンドウ表示中 | デタッチ中 | 試作で再アタッチ後の1.5秒 |
|---|---:|---:|---:|
| inline → 試作 | 30 → 0 | 28 → 0 | 15 |
| file → 試作 | 159 → 0 | 162 → 0 | 23 |
| shm → 試作 | 158 → 0 | 162 → 0 | 22 |

別の疑似端末テストでは、監視間隔500msで復帰に約0.5秒かかる場合があった。非表示時のみ約200msにした試作では 3.5a と 3.7c の各3回で、復帰操作から最初の画像コマンド受信まで65〜144ms。サンプルは少ない。短い間隔はプロセス起動が増えるため、入力・リサイズを復帰のきっかけに使い、長時間デタッチ時の CPU と合わせて再評価する。非アクティブでも見えている分割ペインで DA1 の応答が一時途切れた点も別の回帰項目にする。

## 3. 性能計測は今のテストを拡張し、修正前に基準値を取る

[M1 Mac の Retina で部分転送と動的解像度を比較した](../test/README.md#retina-throughput-under-output-pressure)。Ghostty の共有メモリでは等倍を維持した。40 Mbit/s 相当の疑似端末では、背景移動中の4秒間の応答が動的解像度で24回から94回に増えた。帯域制限の解除後は動作中でも約3秒で等倍に戻った。実際の SSH 回線と画面上の表示時刻は別途測定する。

[操作を止めた後の連続描画と CPU 時間](../test/README.md#continuous-updates-without-input)も比較した。macOS と inline でも動的解像度の設定にかかわらず連続描画を有効にした。40 Mbit/s 相当で背景を動かした4秒間の送信側 CPU 時間は、動的解像度オフで3.33秒、オンで1.33〜1.39秒。小領域の更新ではどちらも等倍で CPU 時間はほぼ同じだった。モバイル端末の描画負荷や消費電力は未測定。

[既定オンへの変更後](../test/README.md#default-adaptive-resolution-on-the-m1)、帯域制限なしの単独試験では背景移動中の CPU 時間がオン、オフともに3.44秒。40 Mbit/s 相当では3.32秒から1.30秒に減少。[小領域を等倍で各4回再試験](../test/README.md#native-scale-with-adaptive-resolution-on-and-off)したところ、オンは全回121応答、オフは117〜122応答。オフの1回で差分比較の打ち切り後に1秒間の全画面転送を確認した。先のオンで全画面転送が4回混ざった理由は未特定。

[差分比較が遅れた場合の再試験](../test/README.md#recovery-from-a-late-comparison)では、1回の遅れで比較を1秒間止める処理を廃止した。直前が部分転送なら inline では全画面の応答時間まで比較を続ける。比較が3回続けて間に合わないときは再試行を減らす。40 Mbit/s 相当で差分計算を1回だけ110 ms遅らせると、4秒間の全画面転送は21回から0回に減り、最低解像度は50%から等倍に改善した。等倍を維持する分、この負荷試験の CPU 時間は2.17〜2.30秒から3.53〜3.69秒に増えた。実際の表示時刻と SSH 回線は別途確認する。

[bench:actions](../scripts/e2e/actions.mjs) は操作からページのハンドラー、さらにその後の最初の送信までを測る。既定は5回で、中央値・最悪値・未検出件数が出る。変化の多いページでは別のアニメーションの送信を数えうる。[TWeb の計測](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/bench/feel.py#L1-L26) を参考に、テストページの狭い領域に操作番号を描き、対象の変化を含むフレームを特定する。部分転送は基準画像と重ねた結果で判定する。

- 短い動作確認と、十分な反復を取って中央値・P95・最大値・未反映率を出す計測を分ける。タブ切替、tmux 復帰、単一選択、ゲームでのキー解放、動画、細かいスクロールも含める。
- `bench:transport` の転送時間、`frame-ack`、QEMU や画面キャプチャで確認した描画完了を区別する。CPU、常駐メモリ、転送量、フレーム間隔も残す。計測用の識別子や画像処理はテスト側だけに置く。

## 4. ページ倍率はタブごと、動的解像度とは独立に扱う

`bin/casty.js` の基準はセル幅÷8。80列だと通常の CSS 幅は640pxで、80%表示なら800pxになる。[kittybrowser の倍率変更](https://github.com/graiz/kittybrowser/blob/43d013e3955d4251b0841596a4c7c1cbd48091f6/src/app.rs#L1457-L1494) を参考に、100%を初期値にしてページだけを拡大・縮小・リセットできる操作を用意する。サイトごとの保存と自動フィットは後回しにする。

- `lib/cdp.js` の `setViewport` に基準倍率×ページ倍率を渡す。Chrome の起動倍率は固定する。新しい CSS 寸法に合わせてマウス、ホイール、ヒント、全ページ保存も更新する。端末のバーやキーバインドを維持し、端末が先に取るキーに依存しない操作経路を用意する。
- 800×600px で起動倍率1と2、ページ倍率80・100・125・150・200%を試し、右下のボタンに到達した。150%では動画中と静止時に幅が1px違う例があった。変更直後は全画面を送り、同じ画像寸法で比較できるときに部分更新を再開する。動的解像度は既定でオン。端末の表示倍率（文字セル幅を8で割った値）が1.5倍以上で、ページ倍率込みの倍率が1倍を超える場合に限る。セル幅11px以下ではページを拡大しても発動しない。
- この試験は CDP の画面座標で行った。列数が少ない実端末では1セル内に複数のボタンが入る可能性がある。狭いペイン、端のスクロールバー、Mac の実機、対話中のリサイズを確認してから導入する。

## 5. ヒントの対象を段階的に広げる

上位文書、open Shadow DOM、同一オリジン iframe にボタンを1つずつ置くと `Alt+F` の収集結果は1件だった。[TWeb の探索方法](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/electron/preload.cjs#L1563-L1585) と casty の `lib/input.js` にある修飾クリック時の Shadow DOM 判定が参考になる。

`lib/hints.js` で収集、選択直前の位置と遮蔽の再確認、終了時のマーカー削除を一緒に対応する。ヒント起動時にだけ探索し、現行の300件上限と CDP クリックを維持する。枠線・スクロール・座標変換・途中で消える要素をテストする。異なるオリジンの iframe にはまず枠を選んでフォーカスできる操作を検討する。closed Shadow DOM 内の操作は未検証。

## 6. 端末の配色はウィンドウ単位で判定する

kitty 0.41.1 の黒背景・白背景で [CSI ? 996 n](https://contour-terminal.org/vt-extensions/color-palette-update-notifications/) と OSC 11 を送った。直接接続と tmux 3.7c の通常経路で両方に応答があった。3.5a の通常経路では起動直後にどちらも応答しない例と、OSC 11 のみ返る例があった。パススルーの結果もバージョンで違った。

明示指定を優先し、自動時は既存の起動問い合わせで得られた明暗情報、背景色、Chrome の既定値の順に使う。追加のタイムアウトは設けない。分割・遅延した応答を文字入力へ漏らさないことを確認する。OS の設定と端末の実際の背景色が異なる場合の優先度も確認する。

[CDP の setEmulatedMedia](https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setEmulatedMedia) で `prefers-color-scheme` を指定すると、対象のページだけ `matchMedia` が変わり別タブは元の値を維持した。共有 Chrome を使うため、各ウィンドウが所有する各タブに適用する。既存の内蔵ページの配色 CSS も使える。ページの色の強制反転は行わない。

## 実装計画

各項目ごとに 2.x を起点に実装し、回帰テストと差分レビュー、修正、PR とチェック、マージを経て次へ進む。

1. 操作の計測精度と分布を改善する。
2. 選択欄を操作可能にし、ネイティブポップアップ越しの誤クリックを防ぐ。
3. tmux の可視性に応じてキャプチャを止めて再開する。
4. タブ単位のページ倍率を導入する。
5. open Shadow DOM と同一オリジン iframe のヒントを追加する。
6. 配色を端末ごとに判定し、設定で変更可能にする。

## 継続調査

- ページの「開く」「保存」で使われる `showOpenFilePicker()` と `showSaveFilePicker()` を調査する。通常のファイル添付とダウンロードとは分けて、アクセス範囲と上書き確認を検討する。
- コピーは埋め込みフレームや `ClipboardItem`、画像・書式付きテキストの扱いを検討する。ページの「貼り付け」は端末の内容をサイトに送るため、送信先の表示と操作ごとの許可を前提にする。
- ページの印刷ボタン（`window.print()`）、共有、通知は利用例を集めて優先度を決める。PDF 保存には既存の `/pdf` が使える。

- tmux で表示中の非アクティブペインに DA1 が届かない場合がある。マルチプレクサの応答経路と複数クライアントの調査が必要。
- 日付・時刻・色のネイティブ選択画面は押下前に閉じて誤操作を防止する。端末からのマウスでの値選択は、別ウィジェットを描画して入力を同期する仕組みが必要。異なるオリジンや閉じた Shadow DOM 内の判定も継続調査とする。
- フレームの位置・枠・余白・軸方向の倍率はヒントの座標に反映する。回転、反転、遠近変換のあるフレームと closed Shadow DOM 内の操作は未対応。

## 2.x への反映結果

| PR | 実装と確認範囲 |
|---|---|
| [#66](https://github.com/sanohiro/casty/pull/66) | 操作ログの時刻とファイルの追跡を修正。P95、未検出件数、ボタンの色を実画面で確認するオプションを追加。[macOS Retina での検証](../test/README.md#macos-retina-checks-on-2x)で見つかった部分更新の計測漏れを修正。iTerm2 で全6回のクリック後の画面変化を確認。 |
| [#67](https://github.com/sanohiro/casty/pull/67) | 単一選択欄を操作するときに寸法を維持し、ポップアップから背後への誤クリックを抑止。日付・色などの制約は継続調査に記載。 |
| [#68](https://github.com/sanohiro/casty/pull/68) | tmux で非表示と確認できる間だけキャプチャを止め、再表示時に全画面を再送。 |
| [#69](https://github.com/sanohiro/casty/pull/69) | タブ単位の `/zoom` と任意のキー割り当て。範囲は 50〜200% で動的解像度とは独立。 |
| [#70](https://github.com/sanohiro/casty/pull/70) | open Shadow DOM と同一オリジン iframe を探索し、選択時に再確認。異なるオリジンの枠はフォーカスまで。 |
| [#71](https://github.com/sanohiro/casty/pull/71) | 自動・ライト・ダークの設定を追加。自動ではウィンドウごとの端末応答と変更通知を各タブに反映。 |

今後の比較ではまず TWeb を確認し、terminal-browser と kittybrowser も同じページで測る。[測定方法と結果](../test/README.md#click-to-display-comparison-on-linux) は全画面と小領域の色変更を対象に、kitty 直結と tmux 経由を分けた。SSH の転送量、連続スクロール、ゲームでのキー解放、動画、CPU とメモリ、Mac 実機での再確認は別に測る。

## TWeb と入力応答を比較した結果

[測定条件と実測値](../test/README.md#runtime-and-frame-delivery) は起動時の読み込み、画像の解析と送信、クリックから画面変化までを分けて記録した。手元の小領域変更では TWeb のほうが速い。Node のメジャーバージョンだけを変えても逆転しなかった。Node.js 22 以上という動作要件を維持し、ランタイム別の設定をユーザーに求めない。

### 描画と転送

- [TWeb の入力・描画](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/electron/main.cjs#L3694) では [Electron のオフスクリーン描画](https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering) から変更範囲を得られる。casty は Chrome と直接 CDP で通信する。[Chromium のスクリーンキャスト](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/page_handler.cc) は既に高速な PNG エンコーダーを使う。全画面の PNG が届くまでの時間は、受信後の処理を高速化しても残る。
- [TWeb の出力順序](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/electron/frame-writer.cjs) を参考に、同一更新の画像をまとめる。casty では既存のフロー制御と最新フレーム優先を維持し、分割した Base64 を [Buffer.write](https://nodejs.org/api/buffer.html#bufwritestring-offset-length-encoding) で最終バッファに直接書く。複数の画像があるときも中間バッファの連結が不要になる。
- [TWeb の転送量制御](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/electron/patch-budget.cjs) は連続する重い書き込みを避ける。casty では既存の端末応答時間と差分処理コストに応じた制御を継続する。ローカルの file/shm と SSH の inline に同じバイト上限を設定すると、回線速度の違いを反映できない。

### Node.js と互換性

- [コンパイルキャッシュ](https://nodejs.org/api/module.html#module-compile-cache) と [V8 の解説](https://v8.dev/blog/code-caching-for-devs) を参考に、通常起動時だけ動的 import の前に有効化した。初回は保存コストがあり、キャッシュはランタイムの更新で使えなくなる場合がある。利用者指定のキャッシュと無効化設定を優先し、カバレッジ収集時は自動有効化しない。
- [Bun の互換表](https://bun.com/docs/runtime/nodejs-compat#node-module) だけではスタブの挙動まで判断できないため、起動時は関数の有無を確認し、例外が発生しても処理を続ける。Node 22.0 と 22.1 には [zlib.crc32](https://nodejs.org/api/zlib.html#zlibcrc32data-value) もなく、PNG 差分ワーカーの起動に失敗していた。未搭載時だけワーカー内で PNG 用の CRC を計算する。
- [Node のイベントループ](https://nodejs.org/learn/asynchronous-work/dont-block-the-event-loop)、[プロファイリング](https://nodejs.org/learn/getting-started/profiling)、[ワーカーへの転送](https://nodejs.org/api/worker_threads.html) と [ws の圧縮コスト](https://github.com/websockets/ws#websocket-compression) も確認した。差分処理はワーカーに残し、CDP の WebSocket 再圧縮は無効のままにする。入力側では中規模画像も JSON 全体の文字列化を避け、同じフレームを重ねて比較する処理を減らす。

次に調べるのは入力の往復と Chrome 内部の描画待ち時間。押下前にネイティブの選択画面を確認する処理や、ダイアログを開くクリックの解放順を保ちながら改善する。端末側の描画間隔や CPU 消費も別に測る。

### 繰り返し表示と入力遅延

[Chromium のマウス入力処理](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/input_handler.cc#L753-L779) を確認し、押下応答を待たずに解放する実験を行った。単独では中央値が 21.35 ms のままだった。選択画面の事前確認も省くと 20.0 ms になったが、ダイアログやドラッグ時の順序を維持するため両方とも現状を維持する。GPU 無効化、ゼロコピー、差分判定の対象を 8 KiB まで広げる変更にも安定した効果はなかった。

[kitty の画像保持と破棄](https://sw.kovidgoyal.net/kitty/graphics-protocol/#image-persistence-and-storage-quotas) を踏まえ、直前とその一つ前の状態を行き来する場合に画像を再利用する。全画面の再配置には端末からの成功応答を要求する。差分は同じ背景が残っている間だけ再利用する。[計測手順と結果](../test/README.md#returning-to-an-earlier-frame) に毎回異なる画像の対照実験を追加した。次の課題はこの対照実験でも残った Chrome の描画待ちと、端末への書き込みから表示までの遅延。動画やゲームの評価では固有フレーム数と入力遅延を併記する。

### 連続更新中の応答性

[kitty の入力処理](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/vt-parser.c#L1457-L1465) を参考に、確認済みの shm で全画面の応答に 5 ms 以上かかった場合だけ、差分計算の直前に同期描画を開始する。比較の中止、リサイズへの引き継ぎ、16 ms のタイムアウトを扱う。小さい PNG でも端末のデコードに時間がかかる場合は差分を試す。単一の差分画像も再配置できるようにし、端末側の破棄を検知したら全画面を再送する。離れた変更の間は 512 バイトずつ完全一致を確認して差分の加算を省く。

[比較手順と結果](../test/README.md#continuous-animation-and-input-latency) に単発、連続更新、背景移動を分けて記録した。TWeb の既定値は上限 30 なので、上限 60 で自動調整を切った場合も計測する。単発クリックの遅延は引き続き課題。GPU ラスタライズ無効化は改善せず、スレッド合成の無効化では最初の画像を取得できなかった。推測した時間に入力直後のカーソル移動を予約する方法も不安定だった。

[Chrome 159 の実装](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1667-L1668) と [CDP 定義](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Page.pdl) を確認し、動きのあるときだけ `maxFramesInFlight: 1` と `sendLastFrame: true` を組み合わせる実験を行った。1440×900 の移動背景では 121.25 → 116.25 ms、2560×1600 では 296.95 → 316.8 ms と逆転した。Chrome 側の既定値を維持する。高解像度で広範囲が連続して動く負荷は別途、画質を固定したまま Chrome 内のフレーム生成と端末の画像処理を個別に調べる。

## CDP の追加調査（Chrome Headless Shell 140・159）

[実測条件](../test/README.md#cdp-transport-and-background-targets) は Linux、Node 24。両バージョンの実行ファイルから `/json/protocol` を取得し、宣言だけでは分からない復帰動作や画面の更新も確認した。以下は実験結果と候補で、製品の既定動作は変更していない。

1. **非表示ページの描画を休ませる。** casty はタブの切り替えでスクリーンキャストを停止する。実際に Ctrl+T で隠れたページは Chrome 159 では visible のまま描画を続けた。[Browser.getWindowForTarget と setWindowBounds](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Browser.pdl) で対象のウィンドウを最小化すると、タイマーは動いたまま requestAnimationFrame が止まり、normal で再開した。最初は明示的な休止か設定で試す。ホストで同じ windowId を使う他の表示中のターゲットがないことを確認し、復帰、切り替え失敗時の巻き戻し、画面サイズ、音声・通話・ゲーム、複数端末を検証する。140 と 159 では blur の有無も違った。
2. **負荷の計測。** [Performance.getMetrics](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Performance.pdl) の TaskDuration、LayoutDuration、ScriptDuration の差分を既存のフレーム送信時刻と端末応答に重ねる。計測時だけ有効化する。159 の screencastFrame に追加された monotonicTimestamp は [映像キャプチャの参照時刻](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L168-L203)。受信時刻をわずかに超える例があり、Node の時計との単純な差を遅延や破棄の根拠にしない。
3. **バイナリ転送。** [Chromium の pipe 実装](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/devtools_pipe_handler.cc#L406-L429) は `--remote-debugging-pipe=cbor` で PNG バイト列を返す。画像部分が Base64 より約25%小さい。非公開の通信形式で専用処理が必要。現行の [各端末からの直接接続](../lib/window-session.js) は遅い端末を隔離できる。ホスト経由で二重にコピーすると利得が消える可能性がある。まず大きな画像と file/shm でホスト中継も含めて測り、inline は既存の Base64 をそのまま使う利点も比較する。
4. **ページ操作。** [Input.dispatchTouchEvent と dispatchDragEvent](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Input.pdl) で明示的なタッチ操作モードと、ドロップ専用のアップロード先への対応が可能。端末のマウスから複数の指を自動的に復元することはできない。ファイルは利用者が選択した casty 実行側のパスだけを、対象タブとページの一致を確認して渡す。[Page.captureSnapshot](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Page.pdl) の MHTML 保存も PDF・PNG に追加できる。保存後の再現性は要検証。

**見送り候補。** [Page.setWebLifecycleState](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2190-L2207) の frozen はページを隠すが active は凍結だけを解除する。試験ではタイマーが戻っても描画が止まったままだった。HeadlessExperimental.beginFrame は追加起動設定が必要で、hasDamage から変更矩形は得られない。159 の Page.startScreenRecording は停止時にストリームを取得する録画用。Page.getAnnotatedPageContent は実験的な protobuf で、ヒントの候補生成に使うには形式追従と座標精度の検証が要る。
