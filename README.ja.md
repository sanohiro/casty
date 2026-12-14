# casty

ターミナルで本物の Chrome ブラウザを動かす。

**[English](README.md)**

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

本物の Chrome なので JavaScript, CSS, Canvas, WebGL 全部動きます。ステルスパッチで Google ログインも通ります。マウスのクリック、スクロール、ドラッグ、キーボード入力 — 普通のブラウザと同じ操作ができます。

## どういうときに使う？

SSH でヘッドレスサーバーに入っていて Web ページを確認したいとき、普通は `curl` か `lynx` か X11 転送しかない。casty ならターミナルを離れずに本物のブラウザが使えます。X11 も VNC も Wayland もいらない。Kitty 対応ターミナルさえあれば OK。

### Google Meet でカメラ＆マイク（実験的）

![casty で Google Meet](docs/screenshot-meet.png)

ffmpeg 経由でカメラとマイクをキャプチャし、Google Meet や Zoom 等の WebRTC サイトで使えます。`ffmpeg` のインストールが必要です。映像はデバイスから直接取得するため、背景エフェクトは使えません。有効にするには[設定](#設定)を参照。

サイトがカメラやマイクを要求すると、アドレスバーにサイト名と機器名が出ます。**F2** で許可、**Esc** で拒否できます。表示された操作名をクリックしても応答できます。許可はサイト・機器ごとに全ウィンドウで共有され、最後のウィンドウを閉じるまで有効です。

<p><img src="docs/screenshot-media-permission.png" alt="サイトがマイクを要求したときの許可表示" width="780"></p>

機器の使用中は、別のタブでもURLの先頭に **[Mic]**、**[Cam]**、または **[Mic+Cam]** が表示されます。

<p><img src="docs/screenshot-microphone-active.png" alt="マイクだけを使用中のアドレスバー" width="780"></p>

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="カメラとマイクの使用中に別のタブで見える表示" width="780"></p>

**Alt+L** でURLを編集中は表示だけが隠れ、収録は続きます。別ページへ移動すると、元のページの収録と未回答の許可要求は終了します。ページ内リンク（`#`）での移動中や、別のタブが同じ機器を使っている間は収録が続きます。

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

初回起動時に Chrome Headless Shell が `~/.casty/browsers/` に自動インストールされます。

既存の standalone headless shell を使う場合は、実行ファイルを明示的に指定できます。

```bash
casty --headless-shell /usr/bin/chromium-headless-shell https://example.com
```

`~/.casty/config.json` に `"headlessShellPath": "/usr/bin/chromium-headless-shell"`
を保存することもできます。起動引数が設定ファイルより優先されます。明示指定した場合は
自動ダウンロード・更新確認を行わず、無効なパスはエラーになります。指定がなければ
casty 管理の headless shell を使い、システムの Chrome/Chromium は自動選択しません。
外部の実行ファイルも、デスクトップ版ではなく standalone headless shell が対象です。

最小構成の Debian で外部の headless shell を選ぶ場合は、
`apt install chromium-headless-shell ca-certificates fonts-noto-cjk fonts-noto-color-emoji`
でブラウザとフォントを導入し、上の例のように実行ファイルを指定できます。

### 必要環境

- **Kitty graphics protocol** 対応ターミナル（動作確認済みの端末は Ghostty, kitty, Rio 0.5, iTerm2 3.7, WezTerm 20240203, bcon）
- Node.js >= 18
- `unzip`（Chrome 自動インストールに必要）

### Windows で WSL 2 を使う場合

**WSL 2 で casty を使うなら Rio をおすすめします。** [Rio 0.5.32 の公式 Windows x64 版](https://github.com/raphamorim/rio/releases/tag/v0.5.32)（`rio-installer-x86_64.msi`）では、同梱の ConPTY のままページを表示できます。[Rio の実機試験レポート](docs/rio-wsl/README.ja.md)

Windows 版 WezTerm 20240203 を使う場合は、[ConPTY の更新](#conpty-の更新)が必要です。同梱版では `wsl.exe` 経由で画像表示命令が届かず、アドレスバーだけが表示されます。

### tmux

tmux 3.3 以降で使えます。画像を表示するには、`~/.tmux.conf` で passthrough を有効にします。

```tmux
set -g allow-passthrough on
set -g set-clipboard on
set -g get-clipboard request     # tmux 3.5 以降
```

コピー（Alt+C）には passthrough、貼り付け（Ctrl+V）には `set-clipboard on` が必要です。tmux 3.5 以降では `get-clipboard request` で端末のクリップボードを読み取れます。tmux 3.3〜3.4 では tmux のバッファを貼り付けます。

同じ大きさのペインを入れ替えて画像が元の位置に残った場合は、ペインをリサイズすると新しい位置に描画されます。Ghostty から SSH 先の tmux を使うときは、必要に応じて `infocmp -x xterm-ghostty | ssh SERVER -- tic -x -` で端末情報をコピーしてください。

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
| Ctrl+Q | 現在のcastyウィンドウとそのタブをすぐ閉じる |
| Ctrl+C | 閲覧中はウィンドウを閉じる。編集中やヒント・メニュー・ダイアログの表示中はキャンセル |

ページ内のシェルなどに Ctrl+C を渡す場合は、`~/.casty/keys.json` に `"ctrl+c": "none"` を設定します。この場合も Ctrl+Q でウィンドウを閉じられます。

macOS で Option を使って **ç** や **ƒ** を入力したい場合は、`--no-mac-option` で起動できます。端末が Option+F と Option+右矢印の両方で `Esc f` を送る場合は、Alt+F の割り当てが優先されます。「進む」には、Alt+右矢印のシーケンス（`CSI 1;3C`）を送る端末設定が使えます。

### Mac から SSH で使う場合

Mac の端末が Option+L を `¬` のような文字として送る場合は、SSH 先で `casty --mac-option` を実行すると、アドレスバーやヒントのショートカットを使えます。Mac 上で直接起動するときや、端末側で Option を Alt として送る設定にしているときは、通常どおり `casty` で起動できます。

### ヒントモード

**Alt+F** でクリック可能な要素にラベルを表示。ラベルを入力してクリック。ホームロウキー (`a s d f j k l`) を使用。

### アドレスバー

**Alt+L** で開き、URL か検索語を入力して Enter で移動します。`/b` でブックマーク一覧、`/b 検索語` で最初に一致したブックマークを開きます。

- **Ctrl+W** でカーソルの左の単語を削除します。
- 複数行を貼り付けると1行にまとまり、編集してから Enter で確定できます。bracketed paste のない端末では改行が Enter 扱いになることがあるので、**Ctrl+V** で貼り付けてください。
- **Ctrl+V** は OSC 52 でクリップボードを読み、端末の許可ダイアログを最大1分待ちます。**Esc** で取り消せます。WezTerm は OSC 52 の読み取りに非対応なので、端末側の貼り付け（Cmd+V）を使ってください。
- 端末からの貼り付けが1秒以上止まったら、**Esc** で破棄できます。
- 右クリックで **Back**、**Forward**、**Reload**、**Home** を表示します（クリック、または **← / →** と **Enter**。**Esc** で閉じる）。

<p><img src="docs/screenshot-address-menu.png" alt="アドレスバーの右クリックメニュー" width="780"></p>

### マウスとトラックパッドで戻る・進む

対応端末ではマウスの戻る・進むボタンで履歴を1件ずつ移動できます。横スクロールを送れる端末では、トラックパッドやマウスの横ホイールも使えます。アドレスバー上で横にスクロールすると履歴を移動します。本文上ではページの横スクロールが優先され、端でさらに同じ方向にスクロールすると履歴を移動できます。

長いスワイプでは履歴を2件以上移動することがあります。1件ずつ移動するには、サイドボタンか **Alt+← / Alt+→** を使います。

### タブ

![Reading List、選択中のField Notes、Referenceの3タブ](docs/screenshot-tabs.png)

- **Ctrl+T** で新規、**Ctrl+W** で閉じる、**Alt+↑ / Alt+↓**（または Ctrl+PageUp / PageDown）で前後のタブに移動します。
- 2枚目を開くと画面下にタブ行が出ます。タブ名クリックで切り替え、**＋** で新規、**×** か中クリックで閉じ、**‹ / ›** で隠れたタブへ移動します。**!** の付いたタブはダイアログの応答待ちです。
- リンクを **Ctrl+クリック** か中クリックすると背景タブで開き、**Shift** も押すとそのタブに切り替わります。`target="_blank"` や `window.open()` は同じウィンドウの新しいタブで開きます。bcon は Ctrl+クリックを URL コピーに使うので、中ボタン（または3本指タップ）を使ってください。
- `casty` を起動した端末ごとに別ウィンドウになり、タブ、表示サイズ、入力は独立します。同じプロファイルのウィンドウは Chrome とサイトデータを共有し、最後のウィンドウを閉じると Chrome も終了します。
- 端末のタイトルに `ページタイトル | casty` を表示し、終了時に元に戻します。

### ページのダイアログ

ページの通知、確認、テキスト入力、未保存ページからの離脱確認は、画面最上部のアドレスバーに表示されます。表示されたキーを押すか、キー名をクリックして応答できます。

<p><img src="docs/screenshot-alert.png" alt="EnterまたはEscで閉じる通知" width="780"></p>

<p><img src="docs/screenshot-confirm.png" alt="下書きを破棄するかをEnterとEscで選ぶ確認ダイアログ" width="780"></p>

| ダイアログ | Enter | Esc |
|------------|-------|-----|
| 通知（`alert`） | 閉じる | 閉じる |
| 確認（`confirm`） | OK | キャンセル |
| テキスト入力（`prompt`） | 編集した文字列を送信 | キャンセル |
| 未保存の変更（`beforeunload`） | ページを離れる | ページに残る |

ページのダイアログでは **Ctrl+C** も **Esc** と同じ操作です。現在の casty ウィンドウを閉じるには **Ctrl+Q** を押します。

テキスト入力では初期値が選択されており、文字を入力すると置き換わります。アドレスバーの編集と同じように、**Ctrl+W** でカーソルの左の単語を削除できます。

<p><img src="docs/screenshot-prompt.png" alt="表示名の入力欄で初期値Guestが選択された状態" width="780"></p>

<p><img src="docs/screenshot-beforeunload.png" alt="未保存のページを離れるときの確認" width="780"></p>

通知や確認の長いメッセージはアドレスバーの幅に合わせてページ分けされます。**← / →** で前後のページを読み、**Home / End** で先頭・末尾へ移動できます。表示幅に余裕があれば、`1/3 →` のように現在のページと総ページ数も表示されます。どのページでも **Enter** と **Esc** は上の表のとおりに使えます。

### ダウンロード

ダウンロードは `~/Downloads` にサイトが指定した名前で保存します。同じ名前のファイルがあれば上書きせず、`report (1).pdf` のように番号を付けます。進行状況と保存した名前はアドレスバーに表示します。

### ブックマーク

`casty://bookmarks`（アドレスバーでは `/b`）で、ブックマークの絞り込み、追加、編集、削除ができます。手で編集するときと同じ `~/.casty/bookmarks.json` に保存されます。

![検索欄、保存したリンク、編集・削除ボタンが並ぶブックマーク画面](docs/screenshot-bookmarks.png)

ブックマークの名前かURLをクリックすると開きます。キーボードでは **Tab / Shift+Tab** でリンクやボタンを選び、**Enter** で開きます。追加・編集を取り消すには **Esc** を押します。削除の確認では **Enter** で確定、**Esc** で取り消せます。

```json
{
  "GitHub": "https://github.com",
  "YouTube": "https://youtube.com"
}
```

### 設定

`casty://settings` で、ホームページ、検索URL、言語、カメラ・マイク、下の表の詳細設定を変更できます。

![ホームページ、検索URL、ブラウザの言語、カメラ・マイクを変更できる設定画面](docs/screenshot-settings.png)

- ホームページと検索URLはすぐ反映されます。言語は新しいウィンドウから、カメラ・マイクと Chrome のパスはすべてのウィンドウを閉じて起動し直すと反映されます。
- 画像転送・キャプチャ形式は **Automatic**、マウス追跡は **Hover and drag**（既定値）でほとんどの端末に合います。SSH 越しにページが表示されないときは、画像転送を **Inline** にしてください。
- `~/.casty/config.json` をエディタで編集すると、開いている設定ページにも反映されます。同じ項目が両方で変わったときは **Keep my edit** か **Use saved value** を選びます。JSON が壊れている間は、直前の正しい値を使います。
- **Clear cache…** は HTTP キャッシュだけを消します。Cookie、サイトの保存データ、ブックマークは残ります。
- サイトデータ（Cookie、localStorage、IndexedDB）は `~/.casty/profile` に残ります。セッション Cookie は最後のウィンドウを閉じると失効します。

`~/.casty/config.json` を直接編集することもできます。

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
| `searchUrl` | 検索エンジン URL | `https://www.google.com/search?q=` |
| `language` | ブラウザの言語（例 `ja-JP`） | システムの言語 |
| `transport` | 画像転送方式: `auto`, `file`, `inline` | `auto` (bcon→file、他は起動時の確認で読めれば file（ローカルの kitty や Ghostty など）、だめなら inline) |
| `format` | キャプチャ形式: `auto`, `png`, `jpeg`（JPEG は bcon の file 転送のみ。他は PNG） | `auto` (bcon の file→jpeg adaptive、他→png) |
| `mouseMode` | ポインターの移動をホバーとドラッグの両方で送信（`1003`）、またはドラッグ中だけ送信（`1002`）。クリックとスクロールはどちらでも使えます。 | `1003` |
| `scrollStep` | スクロール1回あたりの量: `line`（端末1行分、トラックパッド向け）、`notch`（100 px、マウスホイール向け）、`auto` | `auto`（macOS か `--mac-option` 指定時は `line`、それ以外は `notch`） |
| `media` | WebRTC 用カメラ/マイク有効化（実験的、`ffmpeg` 必要） | `false` |

Ghostty ではピクセル単位のマウス座標を使い、拡大時のホバーとクリックを正確にします。tmux 内ではセル座標を使います。

## 比較

| | casty | Browsh | w3m/lynx |
|---|---|---|---|
| エンジン | Chrome | Firefox | 独自パーサー |
| 描画 | ピクセルそのまま | テキスト近似 | テキストのみ |
| JavaScript | 動く | 動く | 動かない |
| 表示方式 | Kitty graphics | 文字セル | 文字セル |
| 依存 | Node.js + Chrome | Go + Firefox | 単体 |

<details>
<summary>技術詳細</summary>

- chrome-headless-shell を起動して生 CDP WebSocket で通信
- `Runtime.enable` は絶対に送らない（Google ログインが壊れる。これは苦労して発見した）
- ステルスパッチは `Page.addScriptToEvaluateOnNewDocument` でページロード前に注入
- フレーム取得はハイブリッド方式: 低解像度 Screencast で変更を検知して、`Page.captureScreenshot` で DPR 対応の高解像度フレームを取得
- bcon のファイル転送では JPEG→PNG のアダプティブ切替: スクロール中や動画再生中は高速な JPEG、止まったら鮮明な PNG
- CSI 16t でセルサイズを取得して自動ズーム（CSI 14t はフォールバック）

ソースの構成と実装メモは [CLAUDE.md](CLAUDE.md) を参照してください。

</details>

## トラブルシューティング

### ConPTY の更新

Windows x64 版 WezTerm 20240203 で [Microsoft.Windows.Console.ConPTY 1.25.261109001](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY/1.25.261109001) を使うと、`wsl.exe` 経由でページ本文まで表示できることを確認しました。現在の環境を残して試すには、WezTerm のフォルダをコピーし、NuGet パッケージを ZIP として展開します。次の 2 ファイルで、コピー先の `wezterm-gui.exe` と同じ場所にある同名のファイルを置き換えてください。

- `runtimes/win-x64/native/conpty.dll`
- `build/native/runtimes/x64/OpenConsole.exe`

既存のプロセスを再利用しないよう、コピー先のフォルダで `.\wezterm-gui.exe start --always-new-process` を実行します。あとは WSL を開き、通常どおり casty を起動します。

[Windows 版 WezTerm と WSL 2 の実機試験レポート](docs/wezterm-wsl/README.ja.md)

### bconでアドレスバーだけが表示される

bcon 1.7.1 では、systemd のログインコンソールでも既定の設定でローカルのファイル転送が使えます。お使いの版や設定でファイル転送が無効になっている場合は、次のコマンドでその回だけ画像を端末に直接送れます。[bcon 1.7.1 のリリースノート](https://github.com/sanohiro/bcon/releases/tag/v1.7.1)

```sh
CASTY_TRANSPORT=inline casty http://info.cern.ch/
```

### ARM64 Linux で動画を読み込めない

対応する動画・音声形式は headless-shell のビルドによって異なります。一部の ARM64 Linux 版は、AV1／VP9 動画や Opus 音声には対応していても、H.264 動画や AAC 音声には対応していません。動画が読み込めない、長さが 0 秒と表示される場合は、この制限が関係している可能性があります。端末への画像転送形式を変更してもコーデックは追加されません。

ソースコードを取得している場合は、問題のページを casty で開いたまま、同じユーザーの別端末から診断できます。

```bash
node scripts/diagnose-playback.mjs
```

ブラウザのバージョン、対応形式、再生エラー、再生状態、Linux の音声出力情報が `.local-logs/playback-*.json` に保存されます。既存のセッションを調べるだけで、ページの移動は行いません。

### YouTube で音が出ない（Ubuntu Server）

Chrome はシステムのオーディオサーバーを通じて直接音声を再生します。音が出ない場合：

```bash
sudo apt install pulseaudio
sudo usermod -aG audio $USER
# ログアウトして再ログイン後：
pulseaudio --start
```

### Chrome がクラッシュする

casty が起動しない、または Chrome がクラッシュする場合、ブラウザキャッシュを削除してください：

```bash
rm -rf ~/.casty/browsers
casty  # Chrome が自動で再ダウンロードされます
```

すべての設定とプロファイルをリセットするには：

```bash
rm -rf ~/.casty
```

## 謝辞

**@vroby65** さんが実装したアドレスバーの確認ダイアログを取り込みました。また、Chrome が開いたタブを追跡する仕組みとキーボード操作は、同氏の実装をもとに下部タブに取り入れました。[確認ダイアログの元 PR](https://github.com/sanohiro/casty/pull/13)・[タブの元 PR](https://github.com/sanohiro/casty/pull/14)

入力とページ遷移の修正は、[Issue #5](https://github.com/sanohiro/casty/issues/5) で共有された
[jjtseng93 さんの fork](https://github.com/jjtseng93/casty) をもとに取り込みました。

## ライセンス

MIT
