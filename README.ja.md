# casty

ターミナルで本物の Chrome ブラウザを動かす。

**[English](README.md)** · [インストール](#インストール) · [キーバインド](#キーバインド) · [設定](#設定) · [トラブルシューティング](#トラブルシューティング)

casty は w3m や lynx のようなテキストブラウザではありません。ヘッドレス Chrome を起動し、CDP でレンダリング結果を取得して、Kitty graphics protocol でターミナルに描画します。Chrome のリモートデスクトップがターミナルに収まった感じです。

🚀 **casty 2.0** なら、ターミナルで DOOM が遊べます！ [見どころを見る →](#casty-20-の見どころ)

![Ghostty 上で動作する casty](docs/screenshot-ghostty.png)

<video src="https://github.com/user-attachments/assets/552f1972-bb53-481e-9516-c36b7e5085d8" autoplay loop muted playsinline></video>

[デモをアニメーション GIF で見る](https://raw.githubusercontent.com/sanohiro/casty/main/docs/casty-demo.gif)

## casty 2.0 の見どころ

kitty で[ブラウザ版 DOOM](https://js-dos.com/games/doom.exe.html) を起動し、旋回しながらの連射まで[確認しました](test/README.md#doom)。

- **[キーボード入力](#キーバインド)** — Kitty Keyboard Protocol（KKP）のキーイベントに対応する端末では、長押しや同時押し、キーを離した瞬間もページに伝わります。
- **[部分転送](#画像転送方式の選択)** — 文字入力などで画面の一部だけが変わると、PNG の転送量を抑えられます。スクロール時は全画面を送ります。
- **[動的解像度](#画像転送方式の選択)（既定でオン）** — 画像転送が追いつかないときに一時的に解像度を下げ、動きを滑らかに保ちます。
- **[アドレスバー](#アドレスバー)** — 最近開いた URL を補完できます。`/` でコマンドを探し、`/zoom` でタブごとに倍率を変えられます。

casty 2.0 の新機能には ![NEW][new] を付けています。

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

Node.js と casty は WSL 2 内にインストールします。Windows 版の Rio や WezTerm では、WSL の共有メモリを利用できず、Linux のパスでファイルを開けないため、画像転送は `inline` のみです。

共有メモリやファイル転送で高速化を試すには、casty と同じ WSL ディストリビューションに Ghostty、kitty、Rio などの Kitty graphics 対応ターミナル（Linux 版）をインストールし、[WSLg](https://learn.microsoft.com/ja-jp/windows/wsl/tutorials/gui-apps) で起動して casty を実行します。

[Rio の試験結果](docs/rio-wsl/README.ja.md) · [WezTerm でページが表示されない場合](#windows-版-wezterm-でページが表示されない)

### ターミナルマルチプレクサ

| マルチプレクサ | ページ表示 | kitty での確認結果 |
|---|:---:|---|
| [tmux](#tmux) 3.5a、3.7c | ○ | パススルーを有効にしてください。![NEW][new] tmux 内から SSH する場合は、起動時とリサイズ時にそのペインを選択しておいてください。 |
| [Zellij](https://zellij.dev/documentation/options.html#support_kitty_graphics_protocol) 0.46.1 | ○ | SSH 先で Zellij を動かす場合はローカル扱いです。検証時はファイル転送になりました。Linux ではメモリ上の一時領域（tmpfs）を優先します。**macOS では SSD への書き込みが増える場合があります。** |
| [Herdr](https://herdr.dev/tui/docs/configuration/#kitty-graphics) 0.9.5 | ○ | SSH 先で Herdr を動かす場合はローカル扱いです。 |
| [zmx](https://zmx.sh/) 1.0.2 | ○ | 追加設定は不要です。 |
| GNU Screen 4.9.1 | × | casty は GNU Screen 専用のパススルーに対応していません。 |

#### tmux

tmux 3.3 以降では、次の設定を `~/.tmux.conf` に追加してください。

```tmux
set -g allow-passthrough on  # Display images

# casty 2.0
set -s extended-keys on      # Distinguish Shift+Enter and Ctrl+Enter
set -s focus-events on       # Cancel drags when switching panes
```

> ![NEW][new] **casty 2.0 に更新する方へ** — Shift+Enter と Ctrl+Enter を区別するには `extended-keys`、ペイン切り替え時にドラッグを解除するには `focus-events` を有効にしてください。

**クリップボード（任意）**

**Alt+C** でのコピーには端末の OSC 52 書き込み対応が必要です。**Ctrl+V** を使う場合は、`tmux -V` で確認したバージョンに合う設定を追加してください。

**3.7 以降** — システムのクリップボードから貼り付けます。端末で OSC 52 の読み取りを許可してください。

```tmux
set -s set-clipboard on
set -s get-clipboard request
```

**3.3〜3.6** — tmux の最新バッファから貼り付けます。システムのクリップボードには端末の貼り付け操作を使ってください。

```tmux
set -s set-clipboard on
```

**端末別の tmux の起動方法**

**bcon・WezTerm・Ghostty** で **Shift+Enter** と **Ctrl+Enter** を区別するには、tmux の起動時に `-T extkeys` が必要です。

| 端末 | 起動前の端末設定 | 新規セッション | 再接続 |
|---|---|---|---|
| bcon・WezTerm | 追加設定なし | `tmux -T extkeys` | `tmux -T extkeys attach` |
| Ghostty | `keybind = ctrl+enter=unbind` | `tmux -T extkeys` | `tmux -T extkeys attach` |
| kitty・Rio | 下の設定例を追加 | `tmux` | `tmux attach` |

すでに tmux を使っている場合は、`tmux source-file ~/.tmux.conf` を実行してデタッチし、表の「再接続」のコマンドを使ってください。

<details>
<summary>Ghostty — <code>config.ghostty</code></summary>

Ctrl+Enter で全画面表示に切り替わる場合は、[Ghostty の設定ファイル](https://ghostty.org/docs/config)に次の行を追加します。他のアプリでもこのショートカットは無効になります。

```conf
keybind = ctrl+enter=unbind
```

</details>

<details>
<summary>kitty — <code>~/.config/kitty/kitty.conf</code></summary>

次の2行を追加します。他のアプリにも影響するため、casty 専用の設定ファイルを推奨します。

```conf
map shift+enter send_text all \x1b[13;2u
map ctrl+enter send_text all \x1b[13;5u
```

</details>

<details>
<summary>Rio — <code>~/.config/rio/config.toml</code></summary>

すでに `[bindings]` がある場合は、既存の `keys` 配列に下の2件を追加します。Rio 0.5.32 では `control` と指定してください（`ctrl` だと通常の Enter も Ctrl+Enter になります）。

```toml
[bindings]
keys = [
    { key = "Enter", with = "shift", esc = "\u001b[13;2u" },
    { key = "Enter", with = "control", esc = "\u001b[13;5u" },
]
```

</details>

<details>
<summary>ペインの切り替えと SSH 接続</summary>

- tmux の状態を取得できる場合、casty は同じ大きさのペインを入れ替えても画像を移動し、非表示のペインでは画像取得だけを休止します。音声は続きます。
- tmux 内から SSH して画像が元の位置に残ったら、ペインをリサイズしてください。
- Ghostty から SSH 先の tmux に接続する場合は、必要に応じて `infocmp -x xterm-ghostty | ssh SERVER tic -x -` で端末情報をコピーしてください。
- ローカル接続と SSH 接続を切り替えたら、casty を再起動してください。

</details>

## 使い方

```bash
casty https://google.com
casty https://youtube.com
casty   # ホームページを開く
```

![NEW][new] 画像が出ないときやキーが効かないときは、同じ端末・ペインで `casty doctor` を実行してください。Chrome の実行ファイル、画像転送方式、キーボード、配色、tmux の設定を確認します。ブラウザの起動や設定の変更は行いません。`unconfirmed` は端末から成功応答を確認できなかったことを示します。

### キーバインド

| キー | アクション |
|------|-----------|
| Alt+L | アドレスバー |
| Alt+F | ヒントモード（Vimium 風） |
| Alt+S | ページ内検索 |
| Alt+Left / Right | 戻る / 進む |
| Ctrl+T / Ctrl+W | 新しいタブを開く / 現在のタブを閉じる |
| Alt+↑ / Alt+↓ | 前のタブ / 次のタブ（Ctrl+PageUp / PageDown でも切替可能） |
| Alt+C | 選択テキストをコピー |
| Ctrl+V | ペースト |
| Ctrl+Q | ウィンドウを閉じる |
| Ctrl+C | ウィンドウを閉じる。アドレスバー、検索、ヒント、メニュー、ダイアログの表示中はキャンセル |

キーバインドは `~/.casty/keys.json` で変更できます。`"ctrl+c": "none"` にすると Ctrl+C をページに渡します。

![NEW][new] 対応端末で **Shift+Enter**、**Ctrl+Enter**、**Enter** を区別できます。キーの長押し・リピート・解放もページに伝わり、SSH 経由でも使えます。同時押しが必要なゲームは tmux の外で起動してください。[動作確認済みの端末](test/README.md#held-keys)と [tmux](#tmux)・[WezTerm](#wezterm)・[Ghostty](#ghostty) の設定も参照してください。

macOS では Option が Alt として働きます。Option で **ç** などの文字を入力したいときは `--no-mac-option` で起動します。

### Mac から SSH で使う場合

Mac は Option を文字として送る（Option+L は `¬`）ため、SSH 先の casty には普通の入力と区別できません。SSH 先では `--mac-option` を付けて起動するか、端末側で Option を Alt として送る設定にしてください。

### ヒントモード

**Alt+F** で画面内のリンクや入力欄などに最大 300 個のラベルを表示します。`a s d f j k l` の組み合わせを入力して選択し、**Esc** でキャンセルします。

![NEW][new] open Shadow DOM と同一オリジンのフレーム内も対象です。別オリジンのフレームを選ぶと、その枠にフォーカスします。

### ページ内検索

**Alt+S** で入力に合わせてページ内を検索します。操作は Emacs 風です。**Ctrl+S** と **Ctrl+R** で次と前の一致へ移動し、**Enter** でその位置に留まり、**Esc** か **Ctrl+G** で検索開始時の位置に戻ります。大文字を含めると大文字と小文字を区別します。空の検索で **Ctrl+S** を押すと前回の検索を繰り返します。開始も Emacs と同じキーにするには `keys.json` に `"ctrl+s": "search"` を追加します。フレーム内のテキストは検索しません。

### アドレスバー

**Alt+L** で URL を編集します。URL 以外の入力は検索になります。`/b` でブックマーク一覧、`/b 検索語` で名前または URL に部分一致する最初のブックマークを開きます。右クリックで Back、Forward、Reload、Home を表示します。

![NEW][new] **コマンドと URL 補完**

**Alt+L** で開き、`/` を入力するとコマンド一覧が出ます。続けて入力すると絞り込めます。**↑/↓** で選択、**Enter** で実行、**Esc** でキャンセルです。**Tab** またはクリックで補完できます。`/zoom` の後にスペースを入れると倍率の候補が出ます。

薄く表示されたアドレスは **→** または **Tab** で補完できます。**Enter** だけなら入力した文字列を使います。候補はこのウィンドウで最近開いた HTTP(S) ページから選び、ウィンドウを閉じると消えます。パスは先頭の文字を入力すると候補に出ます。認証情報付きの URL、クエリ、フラグメントは補完しません。

`/stop` で読み込みを中止し、`/reload` でタブを再読み込みできます。ページがクラッシュした場合も手動で再読み込みできます。

`/touch` で現在のタブのタッチ操作を切り替えます。左クリックとドラッグが1本指のタップとスワイプになります。修飾キー付きのクリックとホイールは通常どおりです。

`/zoom 125` で現在のタブを125%で表示します（50〜200%）。`/zoom +` と `/zoom -` で段階的に変更し、`/zoom reset` で100%に戻します。`/zoom` で倍率を確認できます。キーには `zoom_in`、`zoom_out`、`zoom_reset` を割り当てられます。

<p><img src="docs/screenshot-address-menu.png" alt="アドレスバーの右クリックメニュー" width="780"></p>

### マウスとトラックパッドで戻る・進む

マウスのサイドボタンで戻る・進むができます。アドレスバー上、またはページの端を越えての横スワイプ・横ホイールでも移動します。

![NEW][new] 対応する Chrome では、単一選択のプルダウンをクリックするとページ内に選択肢が表示されます。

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

### ページの保存

アドレスバーに `/pdf` または `/shot` を入力すると、ページ全体を PDF または PNG 画像として `~/Downloads` に保存します。ファイル名はページのタイトルから付けます。PDF は印刷用のレイアウトになります。スクロールして初めて読み込まれる部分は含まれないことがあります。

![NEW][new] `/mhtml` ではページと読み込み済みのリソースを1ファイルにまとめて保存します。ログイン後の非公開情報も含まれる場合があります。

### アップロード

ページがファイル選択を開くと、アドレスバーでパスを入力できます。**Tab** で補完（続けて押すと候補を順に切り替え）、**Enter** でアップロード、**Esc** でキャンセルです。パスの貼り付けや、端末へのファイルのドロップも使えます。複数ファイルを受け付けるページでは、ファイル名の `*` で一致するファイルをまとめて選べます（`~/Pictures/*.png`）。件数を表示するので、もう一度 **Enter** で確定します。200 個を超える場合は受け付けません。パスは casty を実行しているマシン上のものです（SSH 経由の場合は接続先）。

![NEW][new] ドロップ領域にファイルを渡すには `/drop` を入力し、対象をクリックしてからファイル1件のパスを入力して **Enter** を押します。**Esc** でキャンセルできます。ページによっては即座にアップロードされます。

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
| 開いているウィンドウで次に使うとき | ホームページ、検索 URL、PDF の用紙サイズ |
| 新しい casty ウィンドウを開いたとき | 言語、ページとタブの配色、画像転送、キャプチャ形式、動的解像度、非表示タブの動作、マウス追跡、スクロール量 |
| すべての casty ウィンドウを閉じて起動し直したとき | カメラ・マイク、Chrome Headless Shell のパス |

![ホームページ、検索URL、ブラウザの言語、カメラ・マイクを変更できる設定画面](docs/screenshot-settings.png)

サイトデータは `~/.casty/profile` に残ります。**Clear cache…** は HTTP キャッシュだけを消します。

```json
{
  "homeUrl": "https://github.com/sanohiro/casty",
  "searchUrl": "https://www.google.com/search?q=",
  "transport": "auto",
  "format": "auto",
  "adaptiveResolution": true
}
```

| キー | 説明 | デフォルト |
|------|------|-----------|
| `homeUrl` | スタートページ | `https://github.com/sanohiro/casty` |
| `headlessShellPath` | 外部の standalone headless shell の実行ファイル | 空（自動取得版） |
| `searchUrl` | 検索 URL の先頭部分。末尾にエンコードした検索語を追加 | `https://www.google.com/search?q=` |
| `pdfPaper` | `/pdf` の用紙サイズ: `a4`、`letter` | `a4` |
| `language` | ブラウザの言語（例 `ja-JP`） | システムの言語 |
| `appearance` ![NEW][new] | ページとタブの配色（`light`、`dark`）。`auto` は端末の配色に従います。判定できない場合はタブを明るい配色にし、ページにはブラウザの既定値を使います。 | `auto` |
| `transport` | 画像転送方式: `auto`, `shm`, `file`, `inline` | `auto` |
| `format` | キャプチャ形式: `auto`, `png`, `jpeg`（JPEG は bcon の file / shm 転送のみ。他は PNG） | `auto` (bcon の file / shm 転送では JPEG と PNG を自動切替、それ以外は PNG) |
| `adaptiveResolution` ![NEW][new] | 端末の表示倍率が1.5倍以上で転送が追いつかないときに一時的に解像度を下げ、動きが止まると元に戻す | `true` |
| `minimizeBackgroundTabs` ![NEW][new] | 非表示タブのアニメーションを抑える。サイトによっては動画・通話・ゲームも止まる。新しいウィンドウから適用（実験的） | `false` |
| `mouseMode` | ポインターの移動をホバーとドラッグの両方で送信（`1003`）、またはドラッグ中だけ送信（`1002`）。クリックとスクロールはどちらでも使えます。 | `1003` |
| `scrollStep` | スクロール1回あたりの量: `line`（端末1行分、トラックパッド向け）、`notch`（100 px、マウスホイール向け）、`auto` | `auto`（Option 変換が有効なら `line`、無効なら `notch`。macOS では既定で有効） |
| `media` | WebRTC 用カメラ/マイク有効化（実験的、`ffmpeg` 必要） | `false` |

### 画像転送方式の選択

`auto` は起動時に表の上から順に使える方式を選びます。

| 方式 | 特徴 |
|---|---|
| `shm` | 共有メモリを使います。 |
| `file` | 一時ファイルを使います。Linux ではメモリ上の一時ファイル（tmpfs）を優先します。 |
| `inline` | 画像を端末に直接送ります。 |

- SSH 接続では、SSH 先の Zellij または Herdr 内で casty を実行する場合を除き、設定にかかわらず `inline` を使います。[SSH の検証結果](test/README.md#ssh-and-multiplexers)
- ![NEW][new] 動画やゲームで画面が頻繁に変わる間は、操作を止めても連続描画が続きます。動的解像度がオフでも、SSH 接続でも有効です。
- ![NEW][new] `inline`・`file`・`shm` では、負荷を減らせると判断したときに PNG の変更部分だけを送ります。古い表示が残る場合は `CASTY_PARTIAL=0 casty` を試してください。[検証結果](test/README.md#partial-png-updates)
- ![NEW][new] 端末の表示倍率が1.5倍以上（文字セル幅が12px以上）では、画面が動く間に文字が一時的にぼやけることがあります。ページのレイアウトとズーム倍率は変わりません。鮮明さを優先するには、`casty://settings` の **Advanced settings → Adaptive resolution** のチェックを外してください。起動時に `CASTY_ADAPTIVE_RESOLUTION=0`（オフ）または `1`（オン）を指定すると、そのウィンドウだけ設定を変更できます。
- `CASTY_TRANSPORT` は保存した設定より優先されます。方式を直接指定すると、失敗しても別の方式に切り替わりません。
- 起動できない場合は `CASTY_TRANSPORT=auto casty casty://settings` で設定を戻せます。

bcon で共有メモリ転送が無効な場合は、設定ファイルの `[security]` に
`allow_kitty_remote = true` を設定します。端末への出力からローカルファイルの読み取りや
共有メモリの削除を要求できるようになるため、信頼できるセッションでのみ有効にしてください。

[Linux の動作確認](test/README.md#linux-desktop-terminals-in-qemu) · [M1 Mac の端末別動作確認と速度測定](test/README.md#apple-m1-terminal-results)

## 比較

| | casty | Browsh | w3m/lynx |
|---|---|---|---|
| エンジン | Chrome | Firefox | 独自パーサー |
| 描画 | Chrome の描画画像 | テキスト近似 | テキストのみ |
| JavaScript | 動く | 動く | 動かない |
| 表示方式 | Kitty graphics | 文字セル | 文字セル |
| 依存 | Node.js + Chrome | Go + Firefox | 単体 |

[ソース構成と実装メモ](CLAUDE.md) · [テストの実行方法](test/README.md)

## トラブルシューティング

### アドレスバーしか表示されない

端末が Kitty graphics protocol に対応しているか確認してください。[tmux](#tmux) を使っている場合は、まず tmux の外で試します。

SSH 接続などで端末から casty の一時ファイルを読めない場合は、次のコマンドで画像を端末に直接送ります。

```sh
CASTY_TRANSPORT=inline casty https://example.com
```

これで表示できたら、`casty://settings` の **Advanced settings → Image transfer** で **Inline** を保存し、新しいウィンドウで開きます。Windows 版 WezTerm では [ConPTY の確認](#windows-版-wezterm-でページが表示されない)も参照してください。

### WezTerm

![NEW][new] tmux の外で Shift+Enter が Enter になる場合は、`~/.wezterm.lua` の設定テーブルに `enable_kitty_keyboard = true` を追加し、casty を起動し直してください。tmux 内では [tmux の設定](#tmux)を確認してください。

### Ghostty

![NEW][new] Ctrl+Enter で全画面表示に切り替わる場合、キー入力は casty に届きません。ページに渡すには Ghostty の設定に `keybind = ctrl+enter=unbind` を追加してください。他のアプリでもこの全画面ショートカットは無効になります。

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

動画が読み込めない、または長さが 0 秒と表示される場合は、headless-shell が H.264 や AAC に対応していない可能性があります。

診断するには、casty で問題のタブだけを開き、casty と同じユーザーでリポジトリのルートから次を実行します。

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

[new]: docs/new.svg
