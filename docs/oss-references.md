# 処理別に探す高速な OSS 実装

casty の改善案を考えるとき、同じ処理を他の実装がどう高速化したかを調べるための索引。知名度や実装言語を問わず、対象分野で性能比較や高速化の報告がある OSS を選んだ。掲載は調査候補を示す。casty で検証した案の効果、反例、採否は[第1回の計測記録](v8/oss-performance.md)、[第2回の計測記録](v8/oss-performance-2.md)、[追加の調査結果](v8/oss-performance-3.md)、[画面転送と入力の実験](v8/oss-performance-4.md)にまとめた。

**casty の性能はバニラ JavaScript と Node.js の標準 API で追求する。** ネイティブ処理には Node.js 組み込みの `Buffer` や `node:zlib` を使う。他言語の実装から学ぶのはアルゴリズム、データの持ち方、処理の順序、計測方法。高速化のためにネイティブアドオン、FFI、Wasm、外部プログラム、独自ビルドの Node.js を追加しない。既存の macOS 用 Koffi バインディングは、POSIX 共有メモリの操作に限って使う。

- [端末入力](#端末入力) · [UTF と表示幅](#utf-と表示幅) · [文字列と検索](#文字列と検索) · [データ構造](#データ構造)
- [CDP と通信](#cdp-と通信) · [Chrome と CDP の画面取得](#chrome-と-cdp-の画面取得) · [Node.js と zlib](#nodejs-と-zlib) · [画像と端末出力](#画像と端末出力)
- [Kitty での連続描画](#kitty-での連続描画) · [RDP と VNC などの画面転送](#rdp-と-vnc-などの画面転送) · [クラウドゲームの入力と表示](#クラウドゲームの入力と表示)

左列は casty の入口、中央は上流のソース。右列は選定の根拠で、実装と測定の版が違う場合もある。例えば「日本語の入力が重い」なら、端末からの復号、編集時の書記素分割、再描画時のセル幅計算を分けると、読むべきコードを絞れる。

画面転送では、Chrome が生成した枚数、端末に書けた枚数、実際に表示が変わった回数を区別する。端末の DA1 応答で分かるのはコマンドの処理がそこまで進んだこと。操作から表示までの遅延は[クリック後の画素変化](../test/README.md#continuous-animation-and-input-latency)で確かめる。

## 端末入力

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 通常文字と ESC の切り替え [`read`](../lib/terminal-input.js) | [Ghostty](https://github.com/ghostty-org/ghostty/blob/v1.2.3/src/terminal/stream.zig#L66-L167) は読み残した UTF-8 を先に処理し、通常状態に戻った区間だけ次の ESC まで一括復号する。 | [M3 Max での比較](https://mitchellh.com/writing/ghostty-devlog-006)は復号単体とファイル表示を別に測定。casty の入力は Node が復号済み。 |
| CSI の数値引数と分割入力 [`TOKEN`・`PARTIAL`](../lib/terminal-input.js) | [xterm.js](https://github.com/xtermjs/xterm.js/blob/32553b413592d236a386b905e8331444df1f0364/src/common/parser/EscapeSequenceParser.ts#L653-L715) は `ESC [` をまとめて読み、数字・区切り・終端を直読。途中で切れたら状態機械に引き継ぐ。 | [PR の追試](https://github.com/xtermjs/xterm.js/pull/5825#issuecomment-4305111334)で短い CSI は改善し、別の ESC 処理は退行。端末が受け取る出力列での測定。 |
| Kitty キー報告 [`keyboardReport`](../lib/kitty-keyboard.js) | [R3BL TUI](https://github.com/r3bl-org/r3bl-open-core/blob/4dbb2f9104327c5a5345a7d8360a13e4be7194e7/tui/src/core/ansi/vt_100_terminal_input_parser/chunk_decoder/keyboard/csi_u.rs#L129-L210) は CSI-u の引数と副引数をスライスで順に読む。casty では代替キーとキー解放も必要。 | [Crossterm との比較](https://github.com/r3bl-org/r3bl-open-core/blob/4dbb2f9104327c5a5345a7d8360a13e4be7194e7/tui/README.md#L2170-L2174)は Linux バックエンド全体。 |
| OSC 52 と長い端末応答 [`readReply`](../lib/terminal-input.js) | [kitty](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/vt-parser.c#L350-L425) は BEL と ST の末尾候補を探し、直前の ESC を確認。長い OSC 52 を分割して処理する。 | [公式の処理量比較](https://sw.kovidgoyal.net/kitty/performance/#throughput)は端末側の受信性能。OSC 52 単体の値はない。 |

## UTF と表示幅

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| UTF-8 の検証と分割境界 [`setInputReceiver`](../lib/terminal-input.js) | [simdutf](https://github.com/simdutf/simdutf/blob/00cb6c7b8ccd4c6e0674dd75f4ff90a4f45bbeba/src/generic/utf8_validation/utf8_lookup4_algorithm.h#L187-L248) は ASCII だけのブロックでも直前の未完シーケンスを確認する。 | [UTF-8 検証の比較論文](https://arxiv.org/abs/2010.03090)。ストリーム復号や不正な入力の置換とは処理範囲が異なる。 |
| 書記素の個数と編集位置 [`characterCount`・`_graphemeAt`](../lib/urlbar.js) | [unicode-segmenter](https://github.com/cometkim/unicode-segmenter/blob/5d3c7380a85bf518cb9937427926c27a2159313d/src/grapheme.js#L298-L334) は個数だけ欲しいとき、各断片のオブジェクトを作らず境界を数える。 | [Intl.Segmenter などとの比較](https://github.com/cometkim/unicode-segmenter/blob/5d3c7380a85bf518cb9937427926c27a2159313d/README.md#L283-L300)。列挙と個数取得を区別。 |
| 日本語・絵文字と ASCII が混じるセル幅 [`textWidth`](../lib/urlbar.js) | [Bun](https://github.com/oven-sh/bun/blob/dab3439b11934ae6b0d43a7aa57f18eb7a420723/src/jsc/bindings/stringWidth.cpp#L901-L948) は文字列の途中でも ASCII の連続区間をまとめ、最後の 1 字を次の書記素判定に残す。 | [Bun.stringWidth の比較](https://github.com/oven-sh/bun/blob/dab3439b11934ae6b0d43a7aa57f18eb7a420723/docs/runtime/utils.mdx#L331-L380)は Bun 1.0.29 と Node 上の npm パッケージで実行環境が異なる。 |
| NFC 正規化とファイル名補完 [`pathCandidates`・`completePath`](../lib/upload.js) | [Go x/text](https://github.com/golang/text/blob/v0.28.0/unicode/norm/normalize.go#L59-L70) は `quickSpan` で変換不要な範囲を求め、必要になってから出力領域を作る。 | [Go の測定](https://go.dev/blog/normalization)は正規化済みの文字列と変換が必要な文字列を分けている。 |

## 文字列と検索

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 短い固定パターンのバイト検索 [`parseCdpMessage`](../lib/cdp.js) | [memchr の memmem](https://github.com/BurntSushi/memchr/blob/9a179612d1a534ccd33546b9b21b44cc4ab3dfa6/src/memmem/searcher.rs#L37-L106) はパターン中の 2 バイトで候補を絞り、完全一致を確認する。 | [Rust 標準との比較](https://github.com/BurntSushi/memchr/blob/9a179612d1a534ccd33546b9b21b44cc4ab3dfa6/README.md#L79-L132)は検索器の準備を含む場合と再利用時を区別。 |
| チャンクをまたぐ境界検索 [`createMjpegParser`](../lib/media.js) | [Fastify Busboy](https://github.com/fastify/busboy/blob/36c0e84766b0e5ca98df4c7f51cf225f2116a867/deps/streamsearch/sbmh.js#L85-L162) は前の末尾と新しい先頭にまたがる候補を扱う。MJPEG の目印は 2 バイト。 | [旧版の比較](https://github.com/fastify/busboy/blob/36c0e84766b0e5ca98df4c7f51cf225f2116a867/README.md#L16-L21)はフォーム解析全体。 |
| まれな文字のエスケープ [`encode`](../lib/window-session.js)・[制御文字の置換](../lib/terminal-text.js) | [entities](https://github.com/fb55/entities/blob/v8.1.0/src/escape.ts#L139-L154) は対象がなければ元の文字列を返し、ある場合だけ未変更区間をつなぐ。casty の行区切り保護は U+2028 と U+2029 が対象。 | [Node 26 での比較](https://github.com/fb55/entities/releases/tag/v8.1.0)は HTML・XML のエスケープ。 |
| 正規表現の初回と反復 [`TOKEN.exec`](../lib/terminal-input.js) | [V8 Irregexp](https://github.com/v8/v8/blob/13.8.258.31/src/regexp/regexp.cc#L828-L856) は入力長などに応じてネイティブコードへの切り替えを早める。 | [RexBench での比較](https://v8.dev/blog/regexp-tier-up)は当時のインタープリター改良。実行中の Node に同梱された V8 の版に注意。 |
| ファイル名のワイルドカード [`globMatcher`](../lib/upload.js) | [picomatch](https://github.com/micromatch/picomatch/blob/4.0.3/lib/parse.js#L999-L1074) は頻出パターンを一般の構文解析から切り離す。casty の特殊文字は `*` のみ。 | [minimatch とのパターン別比較](https://github.com/micromatch/picomatch/blob/4.0.3/README.md#benchmarks)。 |
| URL の妥当性判定と正規化 [`toURL`](../lib/urlbar.js) | [Ada](https://github.com/ada-url/ada/blob/v3.2.4/src/parser.cpp#L14-L90) は同じ解析器で値を保存する場合と判定だけの場合を分ける。Node が利用する実装。 | [実サイト由来の URL での比較](https://github.com/ada-url/ada/blob/v3.2.4/README.md#L31-L47)は検証と正規化を含む。 |
| ブックマークの候補抽出 [`matchingBookmarks`](../lib/bookmarks.js) | [uFuzzy](https://github.com/leeoniya/uFuzzy/blob/a8fb415f555b66a665eaf04bde226689e2dfd2ca/src/uFuzzy.mjs#L373-L410) は候補の添字だけを先に集め、詳細情報の計算を分ける。casty は名前と URL の部分一致を使う。 | [検索ライブラリの比較](https://github.com/leeoniya/uFuzzy/blob/a8fb415f555b66a665eaf04bde226689e2dfd2ca/README.md#performance)はあいまい検索を含み、返す結果も実装ごとに違う。 |
| ヒントの前方一致と表示更新 [`makeDimScript`](../lib/hints.js) | [Vimium C](https://github.com/gdh1995/vimium-c/blob/719036af2cdc6eddd81465343af6e2690a0272eb/content/hint_filters.ts#L515-L540) は候補を絞れるときだけ前回の集合を使い、文字ごとに表示が変わる区間を更新する。 | [LinkHints の高速化報告](https://github.com/gdh1995/vimium-c/blob/719036af2cdc6eddd81465343af6e2690a0272eb/RELEASE-NOTES.md#L956)に測定値の記載はない。 |

## データ構造

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 入力キューの先頭操作 [`inputQueue`](../lib/input.js) | [Denque](https://github.com/invertase/denque/blob/v2.1.0/index.js#L106-L150) は循環配列の添字をビットマスクで折り返し、取り出した参照を消す。 | [Node 14 の両端キュー比較](https://docs.page/invertase/denque/benchmarks)は 1,000 件と 200 万件。リポジトリはアーカイブ済み。 |
| 固定容量のキャッシュ [`prefix`](../lib/png-patch.js) | [Mnemonist](https://github.com/Yomguithereal/mnemonist/blob/0.40.3/lru-cache.js#L42-L141) は前後のリンクを型付き配列の添字で持ち、追い出した枠を再利用する。casty は最大 3 行の挿入順。 | [node-lru-cache の比較](https://github.com/isaacs/node-lru-cache/blob/v11.2.2/benchmark/README.md#results)で整数キーの登録・追い出しが速い。キー種別で結果が変わる。 |
| ID の登録・検索・削除 [`_pending`](../lib/cdp.js) | [Go の Swiss Tables](https://github.com/golang/go/blob/go1.24.0/src/internal/runtime/maps/map.go#L20-L103) は 8 枠分のメタデータをまとめて照合し、候補だけキーを比較する。 | [Go の旧実装との比較](https://go.dev/blog/swisstable)には単体とアプリ全体の差、退行例もある。 |
| 変更行・列の集合と列挙 [`compare`・`splitColumns`](../lib/png-patch.js) | [FastBitSet.js](https://github.com/lemire/FastBitSet.js/blob/c5d720545db4a0326119110f293244a8a4171462/FastBitSet.js#L214-L299) は立っているビットだけを列挙し、積集合をワード単位で求める。casty は変更範囲を帯で保持する。 | [Node 10 の集合演算比較](https://github.com/lemire/FastBitSet.js/blob/c5d720545db4a0326119110f293244a8a4171462/README.md#L187-L246)は新規作成と破壊的更新を区別。 |
| イベントの登録と配送 [`receiveEvent`](../lib/cdp.js) | [EventEmitter3](https://github.com/primus/eventemitter3/blob/5.0.1/index.js#L166-L215) はリスナー 1 件と複数件を分け、少数引数なら配列を作らず呼ぶ。 | [旧版の操作別比較](https://github.com/primus/eventemitter3/blob/5.0.1/benchmarks/README.md)には単一・複数リスナーの測定がある。 |

## CDP と通信

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| CDP 応答の振り分けと観測コスト [`parseCdpMessage`・`CDPClient`](../lib/cdp.js) | [Chrome DevTools の接続処理](https://github.com/ChromeDevTools/devtools-frontend/blob/e53ff9c84901a336cfc2f67bc1c4762c76e9b503/front_end/core/protocol_client/DevToolsCDPConnection.ts#L108-L141)は通常、文字列を一度解析し、応答 ID とセッションを照合する。監視用のコピーはフックがある場合だけ作る。 | [Protocol Monitor の改善](https://github.com/ChromeDevTools/devtools-frontend/commit/611ca70c5e2321826ff7dbb5661162804d89b41f)では、保存用の二重保持をやめ、表示更新をまとめた。フィルター使用中の再読み込みが対象。大きな PNG の解析速度は別途測る。 |
| WebSocket の分割受信 [`shareReceiveBuffer`](../lib/cdp.js) | [µWebSockets](https://github.com/uNetworking/uWebSockets/blob/v20.51.0/src/WebSocketProtocol.h#L458-L498) はヘッダーの端数と本文の残量を分けて受信を再開する。ソケットの読み取り境界と WebSocket のフラグメント境界は別。 | [エコー比較](https://github.com/uNetworking/uWebSockets/blob/v20.51.0/benchmarks/README.md)はサーバー側の小さいメッセージが中心。 |
| 大きな JSON の部分読み取り [`parseCdpMessage`](../lib/cdp.js) | [simdjson On-Demand](https://github.com/simdjson/simdjson/blob/v3.13.0/include/simdjson/generic/ondemand/value_iterator-inl.h#L112-L196) は不要な値を読み飛ばし、要求されたフィールドを探す。casty は画像の `data` を分離する。 | [著者の比較論文](https://arxiv.org/abs/2312.17149)では取り出す値の割合と処理量の関係を扱う。 |
| JSON の直列化 [`sendRaw`](../lib/cdp.js)・[`encode`](../lib/window-session.js) | [V8 FastJsonStringifier](https://github.com/v8/v8/blob/13.8.258.31/src/json/json-stringifier.cc#L2159) は副作用のないオブジェクトを特別扱いし、同じ形のキーの判定を再利用する。 | [V8 13.8 の JetStream2 比較](https://v8.dev/blog/json-stringify)は直列化の改良全体。 |
| Base64 の復号 [`decodeBase64Frame`](../lib/kitty.js)・[`unpack`](../lib/png-patch.js) | [simdutf](https://github.com/simdutf/simdutf/blob/00cb6c7b8ccd4c6e0674dd75f4ff90a4f45bbeba/src/generic/base64.h#L43-L150) は通常のブロックを直接復号し、空白を含む場合だけ詰め直す。[Node の呼び出し元](https://github.com/nodejs/node/blob/v22.14.0/src/string_bytes.cc#L344-L399)も読める。 | [Base64 復号の比較論文](https://arxiv.org/abs/2610.17406)。Node 側の文字列変換や Worker 転送は含まない。 |
| Worker の起床とメッセージ受信 [`compareFrame`](../lib/kitty.js)・[PNG Worker](../lib/png-patch.js) | [Piscina](https://github.com/piscinajs/piscina/blob/251859216fa582ae04333ba06033f93f0055ccf9/src/worker.ts#L125-L173) は待機中の通知とキューの読み出しを分け、起床後にポートからまとめて取り出す。 | [プール有無の比較](https://github.com/piscinajs/piscina/blob/251859216fa582ae04333ba06033f93f0055ccf9/examples/server/README.md)は同期・非同期待ちを模したサーバー負荷。起床単体の値はない。 |

## Chrome と CDP の画面取得

同じ [`Page.screencastFrameAck`](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-screencastFrameAck) でも、送る時点は用途で変わる。Chrome への受信確認と端末からの DA1 応答を分け、操作中と非表示中を別々に測る。

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 表示中の ACK [`onScreencastFrame`](../lib/browser.js) | [Chrome DevTools の ScreenCaptureModel](https://github.com/ChromeDevTools/devtools-frontend/blob/e53ff9c84901a336cfc2f67bc1c4762c76e9b503/front_end/core/sdk/ScreenCaptureModel.ts#L154-L161) は表示側に渡す前に ACK を送る。[ScreencastView](https://github.com/ChromeDevTools/devtools-frontend/blob/e53ff9c84901a336cfc2f67bc1c4762c76e9b503/front_end/panels/screencast/ScreencastView.ts#L560-L627) は各辺最大 2048 px、品質 80 の JPEG を要求し、画像の読み込み後に描画する。 | [公式ガイド](https://developer.chrome.com/docs/devtools/remote-debugging)は画面転送自体による fps 低下を指摘。ACK を早める効果は未確認。casty では低速な端末での表示枚数と入力遅延を合わせて比べる。 |
| 表示を抑えている間の ACK [`releaseAcks`](../lib/browser.js) | [Playwright のトレース記録](https://github.com/microsoft/playwright/blob/b443881b4358468a285614a2d66b2a853092a0bd/packages/playwright-core/src/server/trace/recorder/tracing.ts#L891-L928)は間引いた画像も同じ ACK 待ちに含める。[動画記録とトレースで配信を共有する場合](https://github.com/microsoft/playwright/blob/b443881b4358468a285614a2d66b2a853092a0bd/packages/playwright-core/src/server/screencast.ts#L172-L188)は、いずれかの処理が完了した時点で [Chromium への ACK](https://github.com/microsoft/playwright/blob/b443881b4358468a285614a2d66b2a853092a0bd/packages/playwright-core/src/server/chromium/crPage.ts#L993-L1003) に進む。 | [上流の比較](https://github.com/microsoft/playwright/pull/44068)では、操作のないアニメーションページで記録枚数を保ったまま Chromium の CPU 使用量が約 25% 減少。[casty での非表示時の実測](v8/oss-performance-4.md#pausing-an-animation-during-address-editing)とは別条件。 |
| 静止画と連続取得の切り替え [`capture`・`switchStream`](../lib/browser.js) | [Termium の比較実験](https://github.com/codr1/termium/blob/5f16f993f46636e8faaab35110841acda1e54488/experiments/cdp-streaming/run.mjs#L119-L178)は同じページで `captureScreenshot` の逐次実行と、Base64 復号後に ACK を返す `startScreencast` を比較する。 | [30 Hz の 4K PNG](https://github.com/codr1/termium/blob/5f16f993f46636e8faaab35110841acda1e54488/docs/performance/2026-09-28-streaming-poc.md#L7-L35) は毎秒 9.9–10.0 枚から 29.3–29.9 枚へ。Node と Chrome の CPU 使用量は 0.94–0.97 → 3.30–3.45 コア。画像内の時刻と受信時刻の差は一貫して縮まらなかった。端末出力は含まない。 |
| 連続更新中の解像度と静止後の復帰 [`adapt`・`refineCapture`](../lib/browser.js) | [Orca](https://github.com/stablyai/orca/blob/484454c17ec4c69e293fcda47f3a55d9fe5d49a3/src/main/browser/cdp/screencast/browser-screencast-motion-quality.ts#L51-L84) は動きと受信側の滞留が重なったときに縮小し、静止後に[原寸を再送する](https://github.com/stablyai/orca/blob/484454c17ec4c69e293fcda47f3a55d9fe5d49a3/src/main/browser/cdp/screencast/browser-screencast-lane.ts#L89-L113)。 | [20 Mbit/s・RTT 30 ms のスクロール](https://github.com/stablyai/orca/pull/47668)で 12.9 → 26–28 fps、停止から最終画像の到着まで 2.5 秒 → 243–275 ms。受信確認と画質制御を合わせた値。端末描画は含まない。 |
| Chrome 内の未確認フレーム [`onScreencastFrame`](../lib/browser.js) | [Chromium 159](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L1624-L1669) の PNG 符号化設定と同時送信数を確認する。Chrome への ACK と端末からの DA1 応答は別々に追う。 | [casty での比較](../test/README.md#continuous-animation-and-input-latency)では未確認を 1 枚に制限し最終画像も送ると、移動背景のクリック遅延中央値が 1440×900 で 121.25 → 116.25 ms、2560×1600 で 296.95 → 316.8 ms。既定値を維持。 |
| 実際に届いた画面の識別 [`onScreencastFrame`](../lib/browser.js)・[画面比較](../scripts/e2e/compare.py) | [Chrome Capture](https://github.com/paulirish/chrome-capture/blob/c489edfd0159fb49920ed0adf4942766715d7dbb/benchmarks/barcode-canvas.html#L86-L102) は描画ごとの連番を画素に埋め、[録画から読み戻す](https://github.com/paulirish/chrome-capture/blob/c489edfd0159fb49920ed0adf4942766715d7dbb/benchmarks/stress-test-barcode.ts#L79-L122)。受信数、重複、欠落を別々に数えられる。 | [M4 Max の 2160p60 録画](https://github.com/paulirish/chrome-capture/blob/c489edfd0159fb49920ed0adf4942766715d7dbb/benchmarks/README.md#L86-L103)で重複を除くと垂直同期ありで 60.3 fps、上限解除時は 14.4 fps。`Page.startScreenRecording` による動画の測定。対話時の遅延は別途測る。 |

## Node.js と zlib

casty は [PNG Worker](../lib/png-patch.js) 内で同期 API を使う。`decode` は展開上限と出力領域のサイズを指定し、`crop` はレベル 1 で再圧縮する。[`memLevel` 6–9 の比較](v8/oss-performance-3.md#png-differences-and-compression)では既定の 8 を維持した。圧縮時間、転送バイト数、全画面送信に戻った回数を合わせて見る。

### zlib を使う側

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| PNG の展開後の画素操作 [`decode`・`compare`](../lib/png-patch.js) | [@portable/png](https://github.com/portablejs/portable/blob/d6b1c58bf70903943f635e89c86706629424ed64/packages/png/src/decode.ts#L347-L365) は展開結果が `Buffer` でも同じ領域を `Uint8Array` として参照し、後続ループで扱う型を揃える。[同期 API の呼び出し](https://github.com/portablejs/portable/blob/d6b1c58bf70903943f635e89c86706629424ed64/packages/png/test/png.bench.ts#L1-L55)も参照。 | [Node 24.22.0 の 1024×1024 PNG](https://github.com/portablejs/portable/blob/d6b1c58bf70903943f635e89c86706629424ed64/packages/png/README.md#L103-L139) では `node:zlib` 使用時の復号が 35.9 枚/秒、pngjs が 26.7 枚/秒。画像復号全体の比較で、型を揃えた効果は単独では測っていない。 |
| 出力の結合とコピー [`decode`・`crop`](../lib/png-patch.js) | [minizlib](https://github.com/isaacs/minizlib/blob/ccedc7697b72cad5543aa1690a4f9d04e083b1cc/src/index.ts#L227-L291) は出力チャンクの一括結合を避け、再利用される先頭領域だけコピーする。非公開 API と `Buffer.concat` の一時差し替えに依存する。 | [同じ tgz の展開記録](https://github.com/isaacs/minizlib/blob/ccedc7697b72cad5543aa1690a4f9d04e083b1cc/bench.js#L1-L110)から各 30 件の中央値を求めると、Node の Unzip が 1,073 ms、minizlib が 957 ms。ストリーム全体の比較で、Node の版・CPU は不明。 |
| 展開器の寿命 [`decode`](../lib/png-patch.js) | [ws](https://github.com/websockets/ws/blob/5fe9ed08b41905c38f1e91cad61e26db927bf3df/lib/permessage-deflate.js#L364-L426) は圧縮履歴を引き継がない設定で、未終了の `InflateRaw` をメッセージ境界でリセットする。PNG は画像ごとに完結した zlib ストリーム。casty の CDP 圧縮は無効。 | [Node 14・約 250 接続](https://github.com/websockets/ws/pull/1840)で毎回作り直すと CPU が約 8% → 16% に上がり、リセットで元に戻ったとの報告。WebSocket の raw DEFLATE が対象。 |

### Node 本体と圧縮ライブラリ

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 同期呼び出しと領域の再利用 [`decode`・`crop`](../lib/png-patch.js) | [Node の JS 実装](https://github.com/nodejs/node/blob/3ba9115b18fb574dc0c19e6de84488f3da790f26/lib/zlib.js#L302-L399)はオプションに応じてストリームの生成を省き、[C++ から zlib を呼ぶ](https://github.com/nodejs/node/blob/3ba9115b18fb574dc0c19e6de84488f3da790f26/src/node_zlib.cc#L1259-L1335)。この版では `chunkSize` や `level` の指定で従来経路を通る。 | [Node 28 開発版・Linux x64・論理 CPU 1 個](https://github.com/nodejs/node/pull/68550)で `maxOutputLength` だけを指定した `inflateSync` は 1 KiB で 4.92 → 2.66 µs、16 KiB で 10.10 → 10.50 µs。casty の呼び出し条件とは異なる。 |
| PNG チャンクの CRC-32 [`crop`](../lib/png-patch.js) | [Node の Buffer 用処理](https://github.com/nodejs/node/blob/3ba9115b18fb574dc0c19e6de84488f3da790f26/src/node_zlib.cc#L2274-L2310)から[同梱 zlib の SIMD 分岐](https://github.com/nodejs/node/blob/3ba9115b18fb574dc0c19e6de84488f3da790f26/deps/zlib/crc32.c#L652-L700)までを追う。短い IHDR と可変長の IDAT を分けて調べる。 | [Ryzen 7 9800X3D の SIMD 有効化前後](https://github.com/nodejs/node/pull/67148)で 32 バイトの Buffer はほぼ不変、4 KiB の処理量は約 2.56 倍。CRC 計算単体。 |
| 小領域の高速圧縮 [`crop`](../lib/png-patch.js) | [zlib-ng](https://github.com/zlib-ng/zlib-ng/blob/68c83bf42055a4313c16ae1073dd50cd72bbfb69/deflate_quick.c#L88-L111) は一致候補を 1 件調べて固定符号で出力する。[レベル別の圧縮処理](https://github.com/zlib-ng/zlib-ng/blob/68c83bf42055a4313c16ae1073dd50cd72bbfb69/deflate.c#L102-L112)は Node の同梱版と異なる。 | [Ryzen 8700GE・Silesia-small](https://github.com/zlib-ng/zlib-ng/discussions/2022) のレベル 1 で zlib 開発版 332.8 ms に対し 52.1 ms、出力は約 21% 増。所要時間の短い約 3 分の 1 の試行を平均。PNG の測定はない。 |
| DEFLATE 展開 [`decode`](../lib/png-patch.js) | [libdeflate](https://github.com/ebiggers/libdeflate/blob/v1.24/lib/decompress_template.h#L337-L413) は入出力に余裕のある区間と末尾を分け、ループ内の残量確認を減らす。 | [複数 CPU・コンパイラでの版間比較](https://github.com/ebiggers/libdeflate/blob/v1.24/NEWS.md#L151-L174)は DEFLATE 展開のみ。 |

## 画像と端末出力

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| PNG Up の行復元 [`prefix`・`crop`](../lib/png-patch.js) | [zune-png](https://github.com/etemesi254/zune-image/blob/2f08eca3f221b7531711b75f10f2c9a086dbd5c0/crates/zune-png/src/filters/de_filter.rs#L358-L363) は前行と差分を並行に走査し、各バイトを 256 で折り返して加算する。casty は切り抜き先頭行の必要な区間だけを復元。 | [他の PNG デコーダーとの比較](https://github.com/etemesi254/zune-image/blob/2f08eca3f221b7531711b75f10f2c9a086dbd5c0/crates/zune-png/Benches.md)は同じ壁紙の変種。Up 単体の測定はない。 |
| 切り抜き PNG の符号化 [`crop`](../lib/png-patch.js) | [FPNGE](https://github.com/veluca93/fpnge/blob/731e17d30e48f6cf0661e481dd5e519a775d5ab1/fpnge.cc#L1768-L1815) は予測後の行をブロックごとに調べ、ゼロの連続と混在する部分で処理を分ける。 | [作者の処理量報告](https://github.com/veluca93/fpnge/blob/731e17d30e48f6cf0661e481dd5e519a775d5ab1/README.md#L1-L7)は x86 の SIMD 版。画像内容とビット深度で幅がある。 |
| 部分書き込みと出力待ち [`writeInline`](../lib/kitty.js) | [SonicBoom](https://github.com/pinojs/sonic-boom/blob/593b78cf180067a2badb70db5e4f23de32857f69/index.js#L218-L331) は書き込み済みの範囲を解放し、残りの再送と `drain` 通知を管理する。 | [Node の書き込みストリームとの比較](https://github.com/pinojs/sonic-boom/blob/593b78cf180067a2badb70db5e4f23de32857f69/README.md#L1-L16)はファイル出力。端末の応答待ちは含まない。 |

## Kitty での連続描画

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 単発操作と連続描画の切り替え [`prepareFrame`・`writeInline`](../lib/kitty.js) | [TWeb](https://github.com/keyolk/tweb/blob/126853abf4c1fed470416960ba7cd2872cd71565/electron/patch-budget.cjs#L3-L42) は小さな差分をすぐに送り、大きな差分は直近の累計バイト数も見て送信を制限する。Electron は描画時に変更矩形を取得できる。 | [kitty 直結の比較](../test/README.md#continuous-animation-and-input-latency)で TWeb 0.1.57 の 800×600 の小領域クリックは中央値 17.4 ms。一方、1440×900 の連続更新では上限 60 でも毎秒 42.7 回の変化。送信制限単体の効果は未測定。 |
| Kitty 画像の分割送信 [`packCommands`・`writeInline`](../lib/kitty.js) | [timg](https://github.com/hzeller/timg/blob/v1.6.3/src/kitty-canvas.cc#L126-L254) は出力領域を先に確保し、Base64 と制御列を書き込む。非同期の符号化と表示順の管理を分けている。 | [作者の再生比較](https://github.com/wezterm/wezterm/issues/537)は端末込み。記録済みの出力を再生して端末側の時間を切り分ける手順もある。 |
| VNC のタイルを共有メモリに直接出力 [`outputFrame`](../lib/kitty.js) | [desktui](https://github.com/mishushakov/desktui/blob/4c68a7306f0dc7e1e75167fb8909166915013c4c/src/render/mod.rs#L938-L990) は変更タイルごとに共有メモリを作り、RGB をそこに直接書く。casty は Chrome から圧縮済みの PNG を受け取るため、RGB 化には展開が必要。 | [1600×832・91 タイルの送信準備](https://github.com/mishushakov/desktui/blob/4c68a7306f0dc7e1e75167fb8909166915013c4c/README.md#L204-L230)は zlib と Base64 で 14.0 ms、共有メモリへのコピーで 1.6 ms、直接変換で 0.9 ms。単一スレッドの合成処理で、端末描画は含まない。 |
| 転送量と描画時間の切り分け [`outputFrame`・`frameAcknowledged`](../lib/kitty.js) | [pixtuoid](https://github.com/pixtuoid/pixtuoid/blob/2115ddb607939ed90649075a865bc4a9ae8597d9/crates/pixtuoid/src/graphics/kitty.rs#L75-L124) は同じ RGB タイルを圧縮して制御列に載せる経路と、共有メモリの名前を送る経路を持つ。 | [Ghostty 全画面・16 倍表示の交互比較](https://github.com/pixtuoid/pixtuoid/pull/1423)で端末に書く量は約 275 → 15 KB/枚。`present` は 68.6 → 65.1 ms にとどまった。共有メモリ内の画素はこのバイト数に含まれない。 |
| 動画の再配置 [`outputFrame`・`recoverPlacement`](../lib/kitty.js) | [Vtium の動画プレーヤー](https://github.com/vtium/bad-apple-vtium/blob/0563ade3362ff354861ef12f37b8f2116027635d/kitty.py#L451-L484) は画像を一度送り、複数の場所に配置する。位置だけ変わるときは画像を送り直さず、[未消費の共有メモリも制限する](https://github.com/vtium/bad-apple-vtium/blob/0563ade3362ff354861ef12f37b8f2116027635d/kitty.py#L116-L140)。 | [480×360 のモノクロ動画](https://github.com/vtium/bad-apple-vtium/blob/0563ade3362ff354861ef12f37b8f2116027635d/README.md#L148-L161)を kmscon の仮想環境で 7680×2160 に 3 面表示。PNG で 27.6 fps、共有メモリで 28.3 fps。kitty では送信上限、kmscon では描画タイマーによる表示回数を測定。 |
| 複数の差分画像の寿命 [`outputFrame`](../lib/kitty.js) | [CyberCenter](https://github.com/kuzkicom/cybercenter/blob/65522a83fd5fa6614b802bbbfb8e396b7422b91c/src/holo/kitty.rs#L665-L702) は前回と今回の使用枠をビットマスクで追い、更新が必要な枠だけ出力する。casty はベース画像の上に最大 3 枠の差分画像を重ねる。 | [Linux の地球アニメーション](https://github.com/kuzkicom/cybercenter/blob/65522a83fd5fa6614b802bbbfb8e396b7422b91c/docs/validation.md#L79-L86)は平均 1.37 ms/枚、p99 3.07 ms。[出力先は計測用](https://github.com/kuzkicom/cybercenter/blob/65522a83fd5fa6614b802bbbfb8e396b7422b91c/examples/bench.rs#L320-L343)で、端末での表示は含まない。 |

## RDP と VNC などの画面転送

[Chrome リモート デスクトップ](https://remotedesktop.google.com/access) は [Chromium の `remoting/`](https://github.com/chromium/chromium/blob/f0e2723804f3f7fdfb0aeb45a34dac06a76d84a8/remoting/docs/architecture.md#L20-L40) にホスト側などの実装がある。画面と入力の通信には WebRTC を使う。接続用の Web サイトのコードは同リポジトリに含まれない。

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| 入力直後の取得頻度 [`noteMotion`](../lib/browser.js) | [Chrome リモート デスクトップの入力判定](https://github.com/chromium/chromium/blob/f0e2723804f3f7fdfb0aeb45a34dac06a76d84a8/remoting/host/peer_session_impl.cc#L1486-L1516)はキー、タッチ、ドラッグ、ホイールなどで一時的に取得頻度を上げ、ボタンを押していない単なるポインター移動は除く。 | [実験的機能の導入記録](https://github.com/chromium/chromium/commit/269874ea2e81d5051bac754aad9b3d9783667852)。効果の単独測定は未確認。casty ではホバーで開くメニューや CSS の変化も測定対象にする。 |
| 取得予約の遅れ [`capture`](../lib/browser.js) | [Chrome リモート デスクトップのスケジューラ](https://github.com/chromium/chromium/blob/f0e2723804f3f7fdfb0aeb45a34dac06a76d84a8/remoting/protocol/webrtc_frame_scheduler_constant_rate.cc#L90-L168)は取得中の重複予約を避け、前回の開始時刻から次回の期限を計算する。casty でも予定時刻と実際の開始時刻を比較できる。 | [上流の報告](https://github.com/chromium/chromium/commit/3ed9c1635182b54f0c4985be6654482e203c1e79)では目標 30 fps に対し約 28 fps だったホストの符号化速度が、タスク実行の遅れを補正して目標に到達。端末の表示速度は対象外。 |
| 入力から表示までの分解 [`frameTimings`](../scripts/e2e/metrics.mjs) | [Chrome リモート デスクトップの PerformanceTracker](https://github.com/chromium/chromium/blob/f0e2723804f3f7fdfb0aeb45a34dac06a76d84a8/remoting/protocol/performance_tracker.cc#L44-L81) は取得・符号化・復号・描画を分け、入力後の最初のフレームの描画時刻までを測る。空フレームでは受信時刻を使う。 | 入力が画面に反映されたかは時刻だけでは分からない。casty では送信側の待ち時間と[クリック後の画素変化](../test/README.md#continuous-animation-and-input-latency)を照合する。 |
| 受信側が追いつかないときの再開 [`deferFrame`・`sendPendingFrame`](../lib/kitty.js) | [FreeRDP Shadow](https://github.com/FreeRDP/FreeRDP/blob/f7bb5b712d625c4213db35ec2b3d2688cf971ff7/server/shadow/shadow_client.c#L3248-L3290) は未確認数が上限に達したら[変更範囲を保持](https://github.com/FreeRDP/FreeRDP/blob/f7bb5b712d625c4213db35ec2b3d2688cf971ff7/server/shadow/shadow_client.c#L3571-L3592)し、確認後に最新の画面からまとめて送る。 | [1 Mbit/s・AV1 のスクロール試験](https://github.com/FreeRDP/FreeRDP/pull/14093)で上限を 8 枚にすると、最後の 5 秒間の**音声**遅延中央値は 13,270 → 250 ms。共通の送信待ちを反映する。[RTT だけで過剰に減速した例](https://github.com/FreeRDP/FreeRDP/commit/98d805a1047af0df29193602d88703178c4e022e)もある。 |
| 送信再開を許す条件 [`frameAcknowledged`](../lib/kitty.js) | [xrdp](https://github.com/neutrinolabs/xrdp/blob/v0.10.8/xrdp/xrdp_mm.c#L1549-L1638) は受信済みと送信済みのフレーム ID から次の更新の可否を決める。DA1 にはフレーム ID が付かない。 | [v0.10 の GFX 導入報告](https://github.com/neutrinolabs/xrdp/blob/v0.10.8/NEWS.md#L518-L524)で v0.9 よりフレームレートが上がり使用帯域が減少。Windows 11・Mac のクライアントで顕著。ACK 処理単体の数値はない。 |
| フレーム差分と矩形分割 [`compare`・`mergeBands`](../lib/png-patch.js) | [TurboVNC](https://github.com/TurboVNC/turbovnc/blob/e6a31885cc4637e036bdc1a8c2a0db6c9019aaa0/unix/Xvnc/programs/Xserver/hw/vnc/rfbserver.c#L2415-L2458) は更新矩形をブロックに分け、前回の画素と行単位で比較する。PNG Up では同じ差分値が続いても画素は違いうる。 | [静的な背景と全面更新の比較](https://github.com/TurboVNC/turbovnc/blob/e6a31885cc4637e036bdc1a8c2a0db6c9019aaa0/doc/performance.txt#L120-L153)に、比較で CPU と転送量が両方増える例もある。 |
| 全画面の変更検出 [`compare`](../lib/png-patch.js) | [WebRTC の Windows Graphics Capture](https://github.com/webrtc-mirror/webrtc/blob/3710345e71ad3a7c1f4ed4efef152fd4fc24869a/modules/desktop_capture/win/wgc_capture_session.cc#L646-L709) はコピー中に中央の縦線で変化を探し、差が見つからなければ全バイトを比較する。casty では両軸ともセル単位で分割できない場合に[全体一致だけを判定](v8/oss-performance-4.md#comparing-a-png-that-cannot-be-split)できる。 | 同じキャプチャ実装での[待機時の改善](https://github.com/webrtc-mirror/webrtc/commit/58e8cb0553694a999f83508f705cd7184dc50b3b)は約 60 Hz のスレッド起床を除き、初期測定で消費電力が減少。画素比較単体の測定値は含まない。 |
| 回線固有の遅延と滞留の分離 [`frameAcknowledged`](../lib/kitty.js)・[`adapt`](../lib/browser.js) | [voxl](https://github.com/tembo/voxl/blob/6a8870d6894a1ca76a2c8ca1813f8c84c1573fbd/src/hub.rs#L57-L103) は ACK までの時間から有効期限付きの最小値を引いて平滑化し、[最古の未確認フレームの経過時間](https://github.com/tembo/voxl/blob/6a8870d6894a1ca76a2c8ca1813f8c84c1573fbd/src/video.rs#L322-L354)も見る。X11 を H.264 で送る独自方式。 | [2560×1600 の Chromium スクロール](https://github.com/tembo/voxl/blob/6a8870d6894a1ca76a2c8ca1813f8c84c1573fbd/README.md#L37-L53)で LAN と 5 Mbit/s・RTT 60 ms の両方が 60 fps。描画から復号までの中央値は 37 ms と 98 ms。改造版 x264 と専用クライアントで各 3 回中の最良値。 |

## クラウドゲームの入力と表示

casty はすでに入力で連続取得に切り替え、送信待ちの画像を最新の 1 枚に絞る。次に調べるときは、待ち始めから送信再開までの時間、実際に送った画像の待ち時間、クリックから画素が変わるまでの時間を分ける。差し替えが続くと、最後の画像だけを見ていては長い停止を見逃す。

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| キー・クリック直後の画面取得 [`noteMotion`](../lib/browser.js) | [Moonlight Web](https://github.com/linckosz/moonlight-web/blob/bc508449abdbcc1ae1a7d3fbf3339443d7328939/backend/native-host/src/core/InputAdmit.h#L32-L68) は押し始めとキーリピートを区別し、[回線とエンコーダーに余裕があれば](https://github.com/linckosz/moonlight-web/blob/bc508449abdbcc1ae1a7d3fbf3339443d7328939/backend/native-host/src/core/InputAdmit.h#L280-L321) 次の送信予定より前に画像を追加する。 | [Windows・240 Hz 仮想画面から 60 fps で配信](https://github.com/linckosz/moonlight-web/blob/bc508449abdbcc1ae1a7d3fbf3339443d7328939/README.md#L75-L79)した試験でクリックの反映が中央値で 5.8 ms 短縮。20 ms 以内の割合は 18% → 72%。1 回の押下で約 3 枚の追加送信。 |
| 描画中のマウス入力 [`flushMotion`](../lib/input.js)・[`writeInline`](../lib/kitty.js) | [Nightjar](https://github.com/RamazanKara/nightjar/blob/74defd688b65c1aedea09ba905a287497dad1f87/protocol/desktop-media/src/stream/direct_motion.rs#L803-L847) は描画待ちの間にも相対移動を送り、クリックをまたぐときは順序を守る。casty の端末入力は絶対座標。 | [Wi-Fi 6E・1 kHz の疑似入力](https://github.com/RamazanKara/nightjar/blob/74defd688b65c1aedea09ba905a287497dad1f87/docs/mouse-pace.md#L176-L193)でホスト側ポインターの更新間隔 p90 は 13.6 → 2.1–3.3 ms。無線設定と送信間隔も変更。画面への反映時間は含まない。 |
| 送信する画像を選ぶ時点 [`sendPendingFrame`](../lib/kitty.js) | [Moonlight Qt](https://github.com/moonlight-stream/moonlight-qt/blob/292c58a594c5f34047c8dc3238b79607f07cde96/app/streaming/video/ffmpeg-renderers/pacer/pacer.cpp#L187-L214) は描画可能になるまで待ってからフレームを選ぶ。[古い画像を捨てる前に、先頭の画像をキューに入れた時刻](https://github.com/moonlight-stream/moonlight-qt/blob/292c58a594c5f34047c8dc3238b79607f07cde96/app/streaming/video/ffmpeg-renderers/pacer/pacer.cpp#L409-L463)も記録し、最新画像の待ち時間だけでは見えない滞留を測る。 | [MoltenVK での変更](https://github.com/moonlight-stream/moonlight-qt/commit/6e231778a2adcacbe2328142e4aa09b682fa45bc)で垂直同期時の遅延が画面更新 1 回分短縮。[M4 Mac mini でバッファを 2 枚にすると fps が半減する例](https://github.com/moonlight-stream/moonlight-qt/commit/d997a0d0c878afa9eeaf7c81b5e315f02e52749e)もある。 |
| 取得タイミングと重複判定 [`onScreencastFrame`](../lib/browser.js) | [Sunshine](https://github.com/SunshineStream/Sunshine/blob/2db60ea3f8a623baefd736030465a5f445242db3/src/platform/linux/kms_vblank.h#L276-L337) は Linux KMS の更新周期に合わせ、区間内で画面が変わった最初の機会に取得する。変更がなければ区間末尾で前の画像を繰り返す。CDP には同じ同期信号がない。 | [AMD RDNA3・1080p・119.88 Hz](https://github.com/SunshineStream/Sunshine/pull/6237)で、取得時刻から垂直帰線の時刻を引いた平均は +3.2 → −0.23 ms。負値はドライバーの時刻基準による。入力遅延の測定はない。 |
| 出力待ちの画像と処理中の領域 [`deferFrame`・`sendPendingFrame`](../lib/kitty.js) | [GamingAnywhere](https://github.com/chunying/gaminganywhere/blob/616db19c0b8101bddd7418a4723170cf83fd9710/ga/core/dpipe.cpp#L147-L201) は空きバッファが尽きたら出力待ちの最古の画像を外し、その領域を再利用する。処理中のバッファには触れない。 | [開発者の比較](https://gaminganywhere.org/perf.html)でゲーム別の平均サーバー処理時間は最大 34 ms。[論文の図 8・9](https://gaminganywhere.org/pub/2014tomccap.pdf#page=14)は送受信側の処理を分けている。旧版全体の測定。 |
| 静止後の PNG タイル再利用 [`outputFrame`](../lib/kitty.js) | [Selkies](https://github.com/selkies-project/selkies/blob/2497a1a19f942e3e357390ddc7ace81c5c19d17d/web/selkies-web-core/lib/still-overlay.ts#L107-L163) は同じ更新内で連続する小さな PNG の寸法と全バイトを比較し、一致したら復号結果を複数の配置で共有する。既定では無効。 | [4K 画像の再生試験](https://github.com/selkies-project/selkies/pull/824)で 2,160 回の描画に対する復号要求が 2,160 → 1,184 件に減り、32 回とも画素が一致。実配信の 4 MiB 設定では入力から合成処理への提出までの p95 は 228.0 → 229.2 ms。 |

## 調査を引き継ぐとき

- 候補を増やすときは、casty の関数名、上流のタグかコミットで固定したソース、速さを示す資料とその測定範囲を同じ行に残す。
- 改善に着手したら、[UI の計測](v8/ui.ja.md)・[PNG と CDP の採用判断](v8/decisions.ja.md)・[端末別の試験](../test/README.md)で過去の反例を確認する。検証結果と採否は [V8 の実験記録](v8/README.ja.md)に残す。
- ブラウザ全体の挙動を比較したい場合は [2.x の品質調査](quality-2.x.md)を参照。
