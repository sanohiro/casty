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

ffmpeg 経由でカメラとマイクを Google Meet や Zoom などの WebRTC サイトで使えます。`ffmpeg` をインストールし、[設定](#設定)で `media` を有効にしてください。背景エフェクトは使えません。

サイトが機器を要求すると、アドレスバーに確認が出ます。**F2** で許可、**Esc** で拒否です。許可は最後のウィンドウを閉じるまで、そのサイトに対して有効です。使用中は URL の前に **[Mic]**、**[Cam]**、**[Mic+Cam]** が表示されます。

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

初回起動時に Chrome Headless Shell が `~/.casty/browsers/` に自動インストールされます。

既存の standalone headless shell（デスクトップ版 Chrome ではないもの）を使うときは、`--headless-shell PATH` を指定するか、`~/.casty/config.json` に `"headlessShellPath"` を設定します。この場合は casty による自動ダウンロードと更新を行いません。Debian なら `apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji` で入れ、`/usr/bin/chromium-headless-shell` を指定します。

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
| Ctrl+Q | ウィンドウを閉じる |
| Ctrl+C | ウィンドウを閉じる。アドレスバー、ヒント、メニュー、ダイアログの表示中はキャンセル |

キーバインドは `~/.casty/keys.json` で変更できます。`"ctrl+c": "none"` にすると Ctrl+C をページに渡します。

macOS では Option が Alt として働きます。Option で **ç** などの文字を入力したいときは `--no-mac-option` で起動します。

### Mac から SSH で使う場合

Mac は Option を文字として送る（Option+L は `¬`）ため、SSH 先の casty には普通の入力と区別できません。SSH 先では `--mac-option` を付けて起動するか、端末側で Option を Alt として送る設定にしてください。

### ヒントモード

**Alt+F** でクリック可能な要素にラベルを表示。ラベルを入力してクリック。ホームロウキー (`a s d f j k l`) を使用。

### アドレスバー

**Alt+L** で URL を編集します。URL でない入力は検索になります。`/b` でブックマーク一覧、`/b 検索語` で最初に一致したブックマークを開きます。コピー・貼り付けは Alt+C / Ctrl+V で使えます（WezTerm では Cmd+V で貼り付け）。右クリックで Back、Forward、Reload、Home を表示します。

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

`alert`、`confirm`、`prompt`、未保存ページの離脱確認はアドレスバーに表示されます。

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

`casty://settings` で `~/.casty/config.json` を編集します（ファイルを直接編集しても、開いている設定ページに反映されます）。ほとんどの変更はすぐ反映されます。言語、カメラ・マイク、Chrome のパスは、すべてのウィンドウを閉じてから反映されます。SSH 越しにページが表示されないときは、画像転送を **Inline** にしてください。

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
| `searchUrl` | 検索エンジン URL | `https://www.google.com/search?q=` |
| `language` | ブラウザの言語（例 `ja-JP`） | システムの言語 |
| `transport` | 画像転送方式: `auto`, `file`, `inline` | `auto` (bcon→file、他は起動時の確認で読めれば file（ローカルの kitty や Ghostty など）、だめなら inline) |
| `format` | キャプチャ形式: `auto`, `png`, `jpeg`（JPEG は bcon の file 転送のみ。他は PNG） | `auto` (bcon の file→jpeg adaptive、他→png) |
| `mouseMode` | ポインターの移動をホバーとドラッグの両方で送信（`1003`）、またはドラッグ中だけ送信（`1002`）。クリックとスクロールはどちらでも使えます。 | `1003` |
| `scrollStep` | スクロール1回あたりの量: `line`（端末1行分、トラックパッド向け）、`notch`（100 px、マウスホイール向け）、`auto` | `auto`（macOS か `--mac-option` 指定時は `line`、それ以外は `notch`） |
| `media` | WebRTC 用カメラ/マイク有効化（実験的、`ffmpeg` 必要） | `false` |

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
