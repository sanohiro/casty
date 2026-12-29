# 処理別に探す高速な OSS 実装

casty の改善案を考えるとき、同じ処理を他の実装がどう高速化したかを調べるための索引。知名度や実装言語を問わず、対象分野で性能比較や高速化の報告がある OSS を選んだ。掲載は調査候補を示す。casty で検証した案の効果、反例、採否は[第1回の計測記録](v8/oss-performance.md)、[第2回の計測記録](v8/oss-performance-2.md)、[追加の調査結果](v8/oss-performance-3.md)にまとめた。

[端末入力](#端末入力) · [UTF と表示幅](#utf-と表示幅) · [文字列と検索](#文字列と検索) · [データ構造](#データ構造) · [CDP と通信](#cdp-と通信) · [画像と端末出力](#画像と端末出力)

左列は casty の入口、中央は上流のソース。右列は選定の根拠で、実装と測定の版が違う場合もある。例えば「日本語の入力が重い」なら、端末からの復号、編集時の書記素分割、再描画時のセル幅計算を分けると、読むべきコードを絞れる。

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
| WebSocket の分割受信 [`shareReceiveBuffer`](../lib/cdp.js) | [µWebSockets](https://github.com/uNetworking/uWebSockets/blob/v20.51.0/src/WebSocketProtocol.h#L458-L498) はヘッダーの端数と本文の残量を分けて受信を再開する。ソケットの読み取り境界と WebSocket のフラグメント境界は別。 | [エコー比較](https://github.com/uNetworking/uWebSockets/blob/v20.51.0/benchmarks/README.md)はサーバー側の小さいメッセージが中心。 |
| 大きな JSON の部分読み取り [`parseCdpMessage`](../lib/cdp.js) | [simdjson On-Demand](https://github.com/simdjson/simdjson/blob/v3.13.0/include/simdjson/generic/ondemand/value_iterator-inl.h#L112-L196) は不要な値を読み飛ばし、要求されたフィールドを探す。casty は画像の `data` を分離する。 | [著者の比較論文](https://arxiv.org/abs/2312.17149)では取り出す値の割合と処理量の関係を扱う。 |
| JSON の直列化 [`sendRaw`](../lib/cdp.js)・[`encode`](../lib/window-session.js) | [V8 FastJsonStringifier](https://github.com/v8/v8/blob/13.8.258.31/src/json/json-stringifier.cc#L2159) は副作用のないオブジェクトを特別扱いし、同じ形のキーの判定を再利用する。 | [V8 13.8 の JetStream2 比較](https://v8.dev/blog/json-stringify)は直列化の改良全体。 |
| Base64 の復号 [`decodeBase64Frame`](../lib/kitty.js)・[`unpack`](../lib/png-patch.js) | [simdutf](https://github.com/simdutf/simdutf/blob/00cb6c7b8ccd4c6e0674dd75f4ff90a4f45bbeba/src/generic/base64.h#L43-L150) は通常のブロックを直接復号し、空白を含む場合だけ詰め直す。[Node の呼び出し元](https://github.com/nodejs/node/blob/v22.14.0/src/string_bytes.cc#L344-L399)も読める。 | [Base64 復号の比較論文](https://arxiv.org/abs/2610.17406)。Node 側の文字列変換や Worker 転送は含まない。 |
| Worker の起床とメッセージ受信 [`compareFrame`](../lib/kitty.js)・[PNG Worker](../lib/png-patch.js) | [Piscina](https://github.com/piscinajs/piscina/blob/251859216fa582ae04333ba06033f93f0055ccf9/src/worker.ts#L125-L173) は待機中の通知とキューの読み出しを分け、起床後にポートからまとめて取り出す。 | [プール有無の比較](https://github.com/piscinajs/piscina/blob/251859216fa582ae04333ba06033f93f0055ccf9/examples/server/README.md)は同期・非同期待ちを模したサーバー負荷。起床単体の値はない。 |

## 画像と端末出力

| 処理と casty の入口 | 参考実装と着眼点 | 性能の根拠と範囲 |
|---|---|---|
| DEFLATE 展開 [`decode`](../lib/png-patch.js) | [libdeflate](https://github.com/ebiggers/libdeflate/blob/v1.24/lib/decompress_template.h#L337-L413) は入出力に余裕のある区間と末尾を分け、ループ内の残量確認を減らす。 | [複数 CPU・コンパイラでの版間比較](https://github.com/ebiggers/libdeflate/blob/v1.24/NEWS.md#L151-L174)は DEFLATE 展開のみ。 |
| PNG Up の行復元 [`prefix`・`crop`](../lib/png-patch.js) | [zune-png](https://github.com/etemesi254/zune-image/blob/2f08eca3f221b7531711b75f10f2c9a086dbd5c0/crates/zune-png/src/filters/de_filter.rs#L358-L363) は前行と差分を並行に走査し、各バイトを 256 で折り返して加算する。casty は切り抜き先頭行の必要な区間だけを復元。 | [他の PNG デコーダーとの比較](https://github.com/etemesi254/zune-image/blob/2f08eca3f221b7531711b75f10f2c9a086dbd5c0/crates/zune-png/Benches.md)は同じ壁紙の変種。Up 単体の測定はない。 |
| フレーム差分と矩形分割 [`compare`・`mergeBands`](../lib/png-patch.js) | [TurboVNC](https://github.com/TurboVNC/turbovnc/blob/e6a31885cc4637e036bdc1a8c2a0db6c9019aaa0/unix/Xvnc/programs/Xserver/hw/vnc/rfbserver.c#L2415-L2458) は更新矩形をブロックに分け、前回の画素と行単位で比較する。PNG Up では同じ差分値が続いても画素は違いうる。 | [静的な背景と全面更新の比較](https://github.com/TurboVNC/turbovnc/blob/e6a31885cc4637e036bdc1a8c2a0db6c9019aaa0/doc/performance.txt#L120-L153)に、比較で CPU と転送量が両方増える例もある。 |
| 切り抜き PNG の符号化 [`crop`](../lib/png-patch.js) | [FPNGE](https://github.com/veluca93/fpnge/blob/731e17d30e48f6cf0661e481dd5e519a775d5ab1/fpnge.cc#L1768-L1815) は予測後の行をブロックごとに調べ、ゼロの連続と混在する部分で処理を分ける。 | [作者の処理量報告](https://github.com/veluca93/fpnge/blob/731e17d30e48f6cf0661e481dd5e519a775d5ab1/README.md#L1-L7)は x86 の SIMD 版。画像内容とビット深度で幅がある。 |
| Kitty 画像の分割送信 [`packCommands`・`writeInline`](../lib/kitty.js) | [timg](https://github.com/hzeller/timg/blob/v1.6.3/src/kitty-canvas.cc#L126-L254) は出力領域を先に確保し、Base64 と制御列を書き込む。非同期の符号化と表示順の管理を分けている。 | [作者の再生比較](https://github.com/wezterm/wezterm/issues/537)は端末込み。記録済みの出力を再生して端末側の時間を切り分ける手順もある。 |
| 部分書き込みと出力待ち [`writeInline`](../lib/kitty.js) | [SonicBoom](https://github.com/pinojs/sonic-boom/blob/593b78cf180067a2badb70db5e4f23de32857f69/index.js#L218-L331) は書き込み済みの範囲を解放し、残りの再送と `drain` 通知を管理する。 | [Node の書き込みストリームとの比較](https://github.com/pinojs/sonic-boom/blob/593b78cf180067a2badb70db5e4f23de32857f69/README.md#L1-L16)はファイル出力。端末の応答待ちは含まない。 |

## 調査を引き継ぐとき

- 候補を増やすときは、casty の関数名、上流のタグかコミットで固定したソース、速さを示す資料とその測定範囲を同じ行に残す。
- 改善に着手したら、[UI の計測](v8/ui.ja.md)・[PNG と CDP の採用判断](v8/decisions.ja.md)・[端末別の試験](../test/README.md)で過去の反例を確認する。検証結果と採否は [V8 の実験記録](v8/README.ja.md)に残す。
- ブラウザ全体の挙動を比較したい場合は [2.x の品質調査](quality-2.x.md)を参照。
