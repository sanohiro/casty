# casty

ターミナルで本物の Chrome ブラウザを動かす。

**[English](README.md)** · [インストール](#インストール) · [キーバインド](#キーバインド) · [設定](#設定) · [トラブルシューティング](#トラブルシューティング)

casty は w3m や lynx のようなテキストブラウザではありません。ヘッドレス Chrome を起動し、CDP でレンダリング結果を取得して、Kitty graphics protocol でターミナルに描画します。Chrome のリモートデスクトップがターミナルに収まった感じです。

![Ghostty 上で動作する casty](docs/screenshot-ghostty.png)

<video src="https://github.com/user-attachments/assets/552f1972-bb53-481e-9516-c36b7e5085d8" autoplay loop muted playsinline></video>

[デモをアニメーション GIF で見る](https://raw.githubusercontent.com/sanohiro/casty/main/docs/casty-demo.gif)

## 仕組み

```
ターミナル（あなた）     casty               Chrome（ヘッドレス）
┌──────────────┐      ┌──────────────┐      ┌──────────────┐
│  Kitty       │ ←──  │  Screencast  │ ←──  │  完全な Web   │
│  graphics    │      │  + 高解像度   │      │  レンダリング  │
│  画面表示     │      │  キャプチャ   │      │  JS, CSS,    │
│              │ ──→  │  入力        │ ──→  │  Canvas,     │
│  マウス/KB    │      │  ブリッジ     │      │  WebGL       │
└──────────────┘      └──────────────┘      └──────────────┘
```

ページの描画は Chrome が行います。casty は画面をターミナルに表示し、キーとマウスの入力を CDP で Chrome に送ります。

JavaScript、CSS、Canvas、WebGL を使うページを、マウスやキーボードで操作できます。ログインの可否はサイトや実行環境によって異なります。

## どういうときに使う？

たとえば SSH 接続先で動かしている Web アプリを、ターミナルからそのまま操作できます。Kitty graphics protocol 対応の端末があれば、X11 転送や VNC は不要です。

### Google Meet でカメラ＆マイク（実験的）

![casty で Google Meet](docs/screenshot-meet.png)

Google Meet などの WebRTC サイトでカメラやマイクを使うには、casty を実行するマシンに `ffmpeg` をインストールし、[設定](#設定)で `media` を有効にします。すべての casty ウィンドウを閉じて起動し直してください。SSH 接続時に使えるのは接続先の機器です。背景エフェクトには対応していません。

HTTPS または localhost などのループバックアドレスで開いたページが機器を要求すると、アドレスバーに確認が出ます。**F2** で許可、**Esc** で拒否します。許可は機器とオリジンごとに最後のウィンドウを閉じるまで共有されます。使用中は URL の前に **[Mic]**、**[Cam]**、**[Mic+Cam]** が表示されます。

<p><img src="docs/screenshot-media-permission.png" alt="サイトがマイクを要求したときの許可表示" width="780"></p>

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="カメラとマイクの使用中の表示" width="780"></p>

## インストール

```bash
npm install -g @sanohiro/casty
casty
```

ソースから:

```bash
git clone https://github.com/sanohiro/casty.git
cd casty && npm install
./bin/casty
```

アップデート後は、共有しているブラウザの管理プロセスも新版に切り替わるよう、すべての casty ウィンドウを閉じてから起動し直してください。

初回起動時に Chrome Headless Shell が `~/.casty/browsers/` に自動インストールされます。

既存の standalone headless shell（デスクトップ版 Chrome ではないもの）を使うときは、`--headless-shell PATH` を指定するか、`~/.casty/config.json` に `"headlessShellPath"` を設定します。この場合は casty による自動ダウンロードと更新を行いません。Debian なら `apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji` で入れ、`/usr/bin/chromium-headless-shell` を指定します。

### 必要環境

- macOS、Linux、または Windows 上の WSL 2（Windows ネイティブ実行は非対応）
- **Kitty graphics protocol** 対応ターミナル（動作確認済みの端末は Ghostty, kitty, Rio 0.5, iTerm2 3.7, WezTerm 20240203, bcon）
- Node.js 22 以上（推奨は Node.js 24 または 26 の LTS 版）
- Bash。ブラウザの自動インストールには macOS と Linux x64 で `curl` と `unzip`、Linux ARM64 で `npx` が必要です。

### Windows で WSL 2 を使う場合

WSL 2 内に Node.js と casty をインストールし、Windows 側のターミナルから WSL を開いて実行します。[Rio](https://github.com/raphamorim/rio/releases) 0.5.32 は既定の設定で動作しました。[Rio の試験結果](docs/rio-wsl/README.ja.md) · [WezTerm でページが表示されない場合](#windows-版-wezterm-でページが表示されない)

### ターミナルマルチプレクサ

Linux の kitty 0.41.1 を外側の端末として、casty のページ表示を確認しました。

| マルチプレクサ | ページ表示 | 設定・対処方法 |
|---|---|---|
| [tmux](#tmux) 3.5a | 表示できました | 画像コマンドを外側の端末に渡すため、パススルーを有効にします。 |
| Zellij 0.46.1 | 表示できました | Zellij 自体が Kitty graphics に対応しており、追加設定は不要でした。 |
| GNU Screen 4.9.1 | 画像データが文字列として表示されました | casty は Screen 専用のパススルーに未対応です。Screen の外で起動するか、tmux または Zellij を使ってください。 |

tmux は画像コマンドを外側の端末に渡します。Zellij は自分で画像を読み込み、
外側の端末への転送方式を選びます。macOS では casty → Zellij 0.46.1 が `file`、
Zellij → kitty 0.45.0 が `inline` でした。
[Herdr](https://herdr.dev/tui/docs/configuration/#kitty-graphics) も画像を自分で読み込みます。
SSH 接続時にローカルと同じ判定をするのは、Herdr（`HERDR_PANE_ID`）と
Zellij（`ZELLIJ`）のペインだけです。Zellij の [Kitty 画像設定](https://zellij.dev/documentation/options.html#support_kitty_graphics_protocol)
は画像対応の有効・無効を切り替えるもので、tmux のようなパススルーにはなりません。

#### tmux

画像を表示するには、tmux 3.3 以降で `~/.tmux.conf` に次の行を追加します。

```tmux
set -g allow-passthrough on
```

**Alt+C** でコピーするには、端末が OSC 52 の書き込みに対応している必要があります。**Ctrl+V** の貼り付け設定は tmux のバージョンで異なります。`tmux -V` で確認してください。

- tmux 3.7 以降では `set -s set-clipboard on` と `set -s get-clipboard request` を追加します。端末側でも OSC 52 の読み取りを許可してください。
- tmux 3.3〜3.6 では `set -s set-clipboard on` で tmux の最新バッファを貼り付けます。システムのクリップボードから貼り付けるには端末の貼り付け操作を使います。

同じ大きさのペインを入れ替えて画像が元の位置に残った場合は、ペインをリサイズすると新しい位置に描画されます。Ghostty から SSH 先の tmux を使うときは、必要に応じて `infocmp -x xterm-ghostty | ssh SERVER tic -x -` で端末情報をコピーしてください。

SSH 接続前から開いていたペインでも接続を判定できるよう、casty は起動時に tmux セッションの `SSH_CONNECTION` も確認します。ローカル接続と SSH 接続を切り替えた場合は、casty を再起動してください。

## 使い方

```bash
casty https://google.com
casty https://youtube.com
casty   # ホームページを開く
```

### キーバインド

| キー | アクション |
|------|-----------|
| Alt+L | アドレスバー |
| Alt+F | ヒントモード（Vimium 風） |
| Alt+Left / Right | 戻る / 進む |
| Ctrl+T / Ctrl+W | 新しいタブを開く / 現在のタブを閉じる |
| Alt+↑ / Alt+↓ | 前のタブ / 次のタブ（Ctrl+PageUp / PageDown でも切替可能） |
| Alt+C | 選択テキストをコピー |
| Ctrl+V | ペースト |
| Ctrl+Q | ウィンドウを閉じる |
| Ctrl+C | ウィンドウを閉じる。アドレスバー、ヒント、メニュー、ダイアログの表示中はキャンセル |

キーバインドは `~/.casty/keys.json` で変更できます。`"ctrl+c": "none"` にすると Ctrl+C をページに渡します。

macOS では Option が Alt として働きます。Option で **ç** などの文字を入力したいときは `--no-mac-option` で起動します。

### Mac から SSH で使う場合

Mac は Option を文字として送る（Option+L は `¬`）ため、SSH 先の casty には普通の入力と区別できません。SSH 先では `--mac-option` を付けて起動するか、端末側で Option を Alt として送る設定にしてください。

### ヒントモード

**Alt+F** で画面内のリンクや入力欄などに最大 300 個のラベルを表示します。`a s d f j k l` の組み合わせを入力して選択し、**Esc** でキャンセルします。

### アドレスバー

**Alt+L** で URL を編集します。URL 以外の入力は検索になります。`/b` でブックマーク一覧、`/b 検索語` で名前または URL に部分一致する最初のブックマークを開きます。右クリックで Back、Forward、Reload、Home を表示します。

<p><img src="docs/screenshot-address-menu.png" alt="アドレスバーの右クリックメニュー" width="780"></p>

### マウスとトラックパッドで戻る・進む

マウスのサイドボタンで戻る・進むができます。アドレスバー上、またはページの端を越えての横スワイプ・横ホイールでも移動します。

### タブ

![Reading List、選択中のField Notes、Referenceの3タブ](docs/screenshot-tabs.png)

- **Ctrl+T** で新規、**Ctrl+W** で閉じる、**Alt+↑ / Alt+↓**（または Ctrl+PageUp / PageDown）で前後のタブに移動します。
- 2枚目を開くと画面下にタブ行が出ます。タブ名クリックで切り替え、**＋** で新規、**×** か中クリックで閉じ、**‹ / ›** で隠れたタブへ移動します。**!** の付いたタブはダイアログの応答待ちです。
- リンクを **Ctrl+クリック** か中クリックすると背景タブで開き、**Shift** も押すとそのタブに切り替わります。bcon は Ctrl+クリックを URL コピーに使うので、中ボタンを使ってください。
- `casty` を起動した端末ごとに別ウィンドウになり、それぞれタブを持ちます。ウィンドウ間で Chrome とサイトデータを共有します。

### ページのダイアログ

`alert`、`confirm`、`prompt`、未保存ページの離脱確認はアドレスバーに表示されます。表示されたボタンはマウスでもクリックできます。

<p><img src="docs/screenshot-alert.png" alt="EnterまたはEscで閉じる通知" width="780"></p>

<p><img src="docs/screenshot-confirm.png" alt="下書きを破棄するかをEnterとEscで選ぶ確認ダイアログ" width="780"></p>

| ダイアログ | Enter | Esc |
|------------|-------|-----|
| 通知（`alert`） | 閉じる | 閉じる |
| 確認（`confirm`） | OK | キャンセル |
| テキスト入力（`prompt`） | 編集した文字列を送信 | キャンセル |
| 未保存の変更（`beforeunload`） | ページを離れる | ページに残る |

<p><img src="docs/screenshot-prompt.png" alt="表示名の入力欄で初期値Guestが選択された状態" width="780"></p>

<p><img src="docs/screenshot-beforeunload.png" alt="未保存のページを離れるときの確認" width="780"></p>

長いメッセージは **← / →** で送ります。

### ダウンロード

`~/Downloads` に保存します。既存のファイルは上書きせず、`report (1).pdf` のように番号を付けます。

### ブックマーク

`casty://bookmarks`（または `/b`）でブックマークを管理します。保存先は `~/.casty/bookmarks.json` です。

![検索欄、保存したリンク、編集・削除ボタンが並ぶブックマーク画面](docs/screenshot-bookmarks.png)

```json
{
  "GitHub": "https://github.com",
  "YouTube": "https://youtube.com"
}
```

### 設定

`casty://settings` で設定を変更できます。`~/.casty/config.json` を直接編集した場合も、開いている設定ページに変更が反映されます。

| 反映のタイミング | 設定 |
|---|---|
| 開いているウィンドウで次に使うとき | ホームページ、検索 URL |
| 新しい casty ウィンドウを開いたとき | 言語、画像転送、キャプチャ形式、マウス追跡、スクロール量 |
| すべての casty ウィンドウを閉じて起動し直したとき | カメラ・マイク、Chrome Headless Shell のパス |

![ホームページ、検索URL、ブラウザの言語、カメラ・マイクを変更できる設定画面](docs/screenshot-settings.png)

サイトデータは `~/.casty/profile` に残ります。**Clear cache…** は HTTP キャッシュだけを消します。

```json
{
  "homeUrl": "https://github.com/sanohiro/casty",
  "searchUrl": "https://www.google.com/search?q=",
  "transport": "auto",
  "format": "auto"
}
```

| キー | 説明 | デフォルト |
|------|------|-----------|
| `homeUrl` | スタートページ | `https://github.com/sanohiro/casty` |
| `headlessShellPath` | 外部の standalone headless shell の実行ファイル | 空（自動取得版） |
| `searchUrl` | 検索 URL の先頭部分。末尾にエンコードした検索語を追加 | `https://www.google.com/search?q=` |
| `language` | ブラウザの言語（例 `ja-JP`） | システムの言語 |
| `transport` | 画像転送方式: `auto`, `shm`, `file`, `inline` | `auto` |
| `format` | キャプチャ形式: `auto`, `png`, `jpeg`（JPEG は bcon の file / shm 転送のみ。他は PNG） | `auto` (bcon の file / shm 転送では JPEG と PNG を自動切替、それ以外は PNG) |
| `mouseMode` | ポインターの移動をホバーとドラッグの両方で送信（`1003`）、またはドラッグ中だけ送信（`1002`）。クリックとスクロールはどちらでも使えます。 | `1003` |
| `scrollStep` | スクロール1回あたりの量: `line`（端末1行分、トラックパッド向け）、`notch`（100 px、マウスホイール向け）、`auto` | `auto`（Option 変換が有効なら `line`、無効なら `notch`。macOS では既定で有効） |
| `media` | WebRTC 用カメラ/マイク有効化（実験的、`ffmpeg` 必要） | `false` |

### 画像転送方式の選択

`auto` は起動時に上から順に使える方式を選び、終了まで固定します。

| 優先順 | 転送方式 | Linux | macOS |
|---|---|---|---|
| 1 | `shm`（POSIX 共有メモリ） | 端末と共有する `/dev/shm` | `shm_open`（`/dev/shm` は不要） |
| 2 | `file`（ファイルパス） | `/dev/shm`（tmpfs）→ 通常の一時ディレクトリ | 通常の一時ディレクトリ |
| 3 | `inline` | PNG を端末に直接送信 | PNG を端末に直接送信 |

Linux では `file` を直接指定しても tmpfs 上の専用ディレクトリを優先します。
tmpfs が使えないときや容量不足のときは、転送方式を `file`（`t=f`）に保ったまま保存先を切り替えます。
bcon の既定設定で共有メモリ転送（`t=s`）が無効でも、tmpfs を利用できます。

- **SSH** を検出すると、tmux 内でも、直接指定の有無にかかわらず `inline` に固定します。Herdr・Zellij 内、または SSH を検出できない環境ではローカル扱いです。
- **直接指定**では別の方式に切り替わりません。`CASTY_TRANSPORT` は `casty://settings` や `~/.casty/config.json` の設定より優先されます。
- **`shm` の直接指定に失敗**すると、ページを開く前にエラーで終了します。`CASTY_TRANSPORT=auto casty casty://settings` で設定を戻せます。

SSH 判定には `SSH_CONNECTION`、`SSH_CLIENT`、`SSH_TTY` と、tmux セッションの `SSH_CONNECTION` を使います。
[Linux 仮想環境でのテスト](test/README.md#linux-desktop-terminals-in-qemu)

bcon で共有メモリ転送が無効な場合は、設定ファイルの `[security]` に
`allow_kitty_remote = true` を設定します。端末への出力からローカルファイルの読み取りや
共有メモリの削除を要求できるようになるため、信頼できるセッションでのみ有効にしてください。

### macOS の共有メモリ転送

Apple Silicon と Intel Mac ではオプションのビルド済み Koffi を使います。
読み込めない場合、`auto` はファイル転送を試します。
M1 Mac では `auto` で iTerm2、Ghostty、kitty、Rio が `shm`、
WezTerm 20240203 が `file` を選択しました。
[端末別の動作確認と速度測定](test/README.md#apple-m1-terminal-results)

## 比較

| | casty | Browsh | w3m/lynx |
|---|---|---|---|
| エンジン | Chrome | Firefox | 独自パーサー |
| 描画 | Chrome の描画画像 | テキスト近似 | テキストのみ |
| JavaScript | 動く | 動く | 動かない |
| 表示方式 | Kitty graphics | 文字セル | 文字セル |
| 依存 | Node.js + Chrome | Go + Firefox | 単体 |

<details>
<summary>技術詳細</summary>

- chrome-headless-shell を起動して生 CDP WebSocket で通信
- `Runtime.enable` は絶対に送らない（Google ログインが壊れる。これは苦労して発見した）
- ステルスパッチは `Page.addScriptToEvaluateOnNewDocument` でページロード前に注入
- 操作中は高解像度の映像を直接表示します。Linux の file・shm 転送時や bcon の JPEG 使用時は、動画のように画面が連続して変わる間も直接表示を続けます。操作や連続更新が止まって約 2 秒後に低解像度の映像で変化を検知する方式に戻り、`Page.captureScreenshot` で高解像度の画像を取得します。
- bcon のファイル転送と共有メモリ転送では JPEG→PNG のアダプティブ切替: スクロール中や動画再生中は高速な JPEG、止まったら鮮明な PNG
- CSI 16t でセルサイズを取得して自動ズーム（CSI 14t はフォールバック）

[ソース構成と実装メモ](CLAUDE.md) · [テストの実行方法](test/README.md)

</details>

## トラブルシューティング

### アドレスバーしか表示されない

端末が Kitty graphics protocol に対応しているか確認してください。[tmux](#tmux) を使っている場合は、まず tmux の外で試します。

SSH 接続などで端末から casty の一時ファイルを読めない場合は、次のコマンドで画像を端末に直接送ります。

```sh
CASTY_TRANSPORT=inline casty https://example.com
```

これで表示できたら、`casty://settings` の **Advanced settings → Image transfer** で **Inline** を保存し、新しいウィンドウで開きます。Windows 版 WezTerm では [ConPTY の確認](#windows-版-wezterm-でページが表示されない)も参照してください。

### Ctrl+V で貼り付けられない

**Ctrl+V** は端末に OSC 52 でクリップボードの内容を問い合わせます。読み取りに対応していない端末では、端末の貼り付け操作（macOS では通常 **Cmd+V**）を使います。[tmux の設定](#tmux)も確認してください。

### casty が起動しない、または Chrome がクラッシュする

`--headless-shell` または `headlessShellPath` を指定している場合は、実行ファイルのパスと権限を確認します。ブラウザを切り替えるときは、先にすべての casty ウィンドウを閉じてください。

自動インストールしたブラウザが破損している場合は、すべてのウィンドウを閉じてから次のコマンドで退避し、再ダウンロードします。設定やブックマーク、ログイン情報はそのまま残ります。

```bash
mv ~/.casty/browsers ~/.casty/browsers.backup-$(date +%s) && casty
```

設定やプロファイルも初期状態で試したい場合は、すべてのウィンドウを閉じてから `~/.casty` 全体を別名で退避します。元のブックマークやログイン情報は退避先に残ります。

### 音が出ない

音声は Chrome を実行しているマシンから出ます。SSH 接続では手元の端末に音声は転送されません。接続先の出力デバイスと音量を確認してください。Linux で PulseAudio を使っている場合は、casty と同じユーザーで `pactl info` を実行し、音声サーバーに接続できるか確認します。

### ARM64 Linux で動画を読み込めない

対応する動画・音声形式は headless-shell のビルドによって異なります。一部の ARM64 Linux 版は、AV1／VP9 動画や Opus 音声には対応していても、H.264 動画や AAC 音声には対応していません。動画が読み込めない、長さが 0 秒と表示される場合は、この制限が関係している可能性があります。端末への画像転送形式を変更してもコーデックは追加されません。

ソースのルートディレクトリで、casty と同じユーザーとして次のコマンドを実行します。診断対象は最初に見つかった YouTube のタブ、なければ Chrome が返す最初のページです。対象を確実に選ぶには、問題のタブだけを開いておいてください。

```bash
node scripts/diagnose-playback.mjs
```

ブラウザのバージョン、対応形式、再生エラー、再生状態、Linux の音声出力情報が `.local-logs/playback-*.json` に保存されます。既存のセッションを調べるだけで、ページの移動は行いません。

### Windows 版 WezTerm でページが表示されない

Windows x64 版 WezTerm 20240203 では、同梱の ConPTY が WSL 2 からの画像表示命令を通さず、アドレスバーだけが表示されました。[試験時の構成](docs/wezterm-wsl/README.ja.md)を再現するには、WezTerm を別フォルダにコピーし、`wezterm-gui.exe` と同じ場所の `conpty.dll` と `OpenConsole.exe` を [Microsoft.Windows.Console.ConPTY](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY) 1.25.261109001 の x64 版に置き換えます。コピー先から起動して確認してください。

## 謝辞

**@vroby65** さんが実装したアドレスバーの確認ダイアログを取り込みました。また、Chrome が開いたタブを追跡する仕組みとキーボード操作は、同氏の実装をもとに下部タブに取り入れました。[確認ダイアログの元 PR](https://github.com/sanohiro/casty/pull/13)・[タブの元 PR](https://github.com/sanohiro/casty/pull/14)

入力とページ遷移の修正は、[Issue #5](https://github.com/sanohiro/casty/issues/5) で共有された
[jjtseng93 さんの fork](https://github.com/jjtseng93/casty) をもとに取り込みました。

## ライセンス

MIT
