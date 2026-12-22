# casty

ターミナルで本物の Chrome ブラウザを動かす。

**[English](README.md)** · [インストールと起動](#インストール) · [キーバインド](#キーバインド) · [設定](#設定) · [環境別の設定](#環境別の設定) · [トラブルシューティング](#トラブルシューティング)

Kitty graphics protocol 対応端末で、JavaScript や WebGL を使うページもマウスとキーボードで操作できます。SSH 先の Web アプリにも X11 転送や VNC は不要です。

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

## インストール

```bash
npm install -g @sanohiro/casty
casty https://google.com
```

`casty` だけで起動するとホームページが開きます。初回起動時に Chrome Headless Shell を `~/.casty/browsers/` に自動インストールします。

更新後はすべての casty ウィンドウを閉じてから再起動してください。

<details>
<summary>ソースからのインストール・既存の Headless Shell の利用</summary>

```bash
git clone https://github.com/sanohiro/casty.git
cd casty && npm install
./bin/casty
```

既存の standalone headless shell（デスクトップ版 Chrome ではないもの）を使うときは、`--headless-shell PATH` を指定するか、`~/.casty/config.json` に `"headlessShellPath"` を設定します。この場合は casty による自動ダウンロードと更新を行いません。Debian なら `apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji` で入れ、`/usr/bin/chromium-headless-shell` を指定します。

</details>

### 必要環境

- macOS、Linux、または Windows 上の [WSL 2](#windows-で-wsl-2-を使う場合)（Windows ネイティブ実行は非対応）
- **Kitty graphics protocol** 対応ターミナル（動作確認済みの端末は Ghostty, kitty, Rio 0.5, iTerm2 3.7, WezTerm 20240203, bcon）
- Node.js 22 以上（推奨は Node.js 24 または 26 の LTS 版）
- Bash。ブラウザの自動インストールには macOS と Linux x64 で `curl` と `unzip`、Linux ARM64 で `npx` が必要です。

## 使い方

### キーバインド

| キー | アクション |
|------|-----------|
| Alt+L | [アドレスバー](#アドレスバー) |
| Alt+F | [ヒントモード](#ヒントモード)（Vimium 風） |
| Alt+S | [ページ内検索](#ページ内検索) |
| Alt+Left / Right | 戻る / 進む |
| Ctrl+T / Ctrl+W | 新しいタブを開く / 現在のタブを閉じる |
| Alt+↑ / Alt+↓ | 前のタブ / 次のタブ（Ctrl+PageUp / PageDown でも切替可能） |
| Alt+C | 選択テキストをコピー |
| Ctrl+V | ペースト |
| Ctrl+Q | ウィンドウを閉じる |
| Ctrl+C | ウィンドウを閉じる。アドレスバー、検索、ヒント、メニュー、ダイアログの表示中はキャンセル |

キーバインドは `~/.casty/keys.json` で変更できます。`"ctrl+c": "none"` にすると Ctrl+C をページに渡します。検索は `search`、ズームは `zoom_in`・`zoom_out`・`zoom_reset` を割り当てます。

![NEW][new] [対応端末](test/README.md#held-keys)では SSH 経由でも長押し・同時押し・キーの解放を認識します。同時押しが必要なゲームは [tmux](#tmux) の外で起動してください。

macOS では **Option** が **Alt** として働きます。文字入力に使う場合は `casty --no-mac-option` で起動します。[Mac から SSH で使う場合](#mac-から-ssh-で使う場合)

### アドレスバー

**Alt+L** で URL または検索語を入力します。右クリックで戻る・進む・再読み込み・ホームを選べます。

![NEW][new] `/` でコマンド一覧を開き、入力して絞り込みます。**↑/↓** で選択、**Tab** またはクリックで補完、**Enter** で実行、**Esc** でキャンセル。

| コマンド | 操作 |
|---|---|
| `/b`、`/b 検索語` | ブックマーク一覧、または名前か URL に検索語を含む最初のページを開く |
| `/stop`、`/reload` | 読み込みを中止、再読み込み（クラッシュ後も可） |
| `/touch` | 左クリックとドラッグをタップとスワイプに切り替える |
| `/zoom`、`/zoom 125` | タブの倍率を確認、指定（50〜200%） |
| `/zoom +`、`/zoom -`、`/zoom reset` | 拡大、縮小、100% に戻す |
| `/pdf`、`/shot`、`/mhtml` | [ページを保存](#ページの保存) |
| `/drop` | [ファイルをドロップ](#アップロード) |

**URL 補完** — **→** または **Tab** で候補を採用、**Enter** で入力分だけを開きます。候補はこのウィンドウの HTTP(S) 履歴から選び、閉じると消えます。認証情報付き URL、クエリ、フラグメントは除外します。

<p><img src="docs/screenshot-address-menu.png" alt="アドレスバーの右クリックメニュー" width="780"></p>

### ヒントモード

**Alt+F** で画面内のリンクや入力欄などに最大 300 個のラベルを表示します。`a s d f j k l` の組み合わせを入力して選択し、**Esc** でキャンセルします。

![NEW][new] open Shadow DOM と同一オリジンのフレーム内も対象です。別オリジンのフレームを選ぶと、その枠にフォーカスします。

### ページ内検索

**Alt+S** で検索。大文字を含めると大小を区別します。フレーム内は対象外です。

| 操作 | キー |
|---|---|
| 次へ / 前へ | Ctrl+S / Ctrl+R |
| 前回の検索を繰り返す | 検索欄が空のときに Ctrl+S |
| 一致箇所に留まる | Enter |
| 元の位置に戻る | Esc または Ctrl+G |

### マウスとトラックパッドで戻る・進む

マウスのサイドボタンで戻る・進むができます。アドレスバー上、またはページの端を越えての横スワイプ・横ホイールでも移動します。

![NEW][new] 対応する Chrome ではプルダウンの選択肢をページ内に表示します（単一選択のみ）。

### タブ

![Reading List、選択中のField Notes、Referenceの3タブ](docs/screenshot-tabs.png)

- 2枚目から画面下にタブを表示します。**＋** で新規、**×** か中クリックで閉じます。**‹ / ›** で隠れたタブに移動。**!** はダイアログの応答待ちです。
- リンクを **Ctrl+クリック** か中クリックすると背景タブで開き、**Shift** も押すとそのタブに切り替わります。bcon は Ctrl+クリックを URL コピーに使うので、中ボタンを使ってください。
- 端末ごとにタブは独立し、Chrome とサイトデータは共有します。

### ページのダイアログ

アドレスバーのボタンまたは下のキーで操作します。長いメッセージは **← / →** でスクロールします。

| ダイアログ | Enter | Esc |
|------------|-------|-----|
| 通知（`alert`） | 閉じる | 閉じる |
| 確認（`confirm`） | OK | キャンセル |
| テキスト入力（`prompt`） | 編集した文字列を送信 | キャンセル |
| 未保存の変更（`beforeunload`） | ページを離れる | ページに残る |

### ダウンロード

保存先は `~/Downloads`。同名のファイルには連番が付きます（例：`report (1).pdf`）。

### ページの保存

**Alt+L** でコマンドを入力します。保存先は `~/Downloads`。スクロール時に読み込まれる部分は含まれないことがあります。

- `/pdf` — 印刷用レイアウトの PDF
- `/shot` — ページ全体の PNG
- ![NEW][new] `/mhtml` — 読み込み済みのリソースを含む単一ファイル。ログイン後の非公開情報も含まれる場合があります。

### アップロード

ファイル選択時にパスを入力・貼り付けするか、端末にファイルをドロップします。**SSH では接続先のパス**を使います。

- **Tab** で補完・候補切り替え、**Enter** で送信、**Esc** でキャンセル。
- 複数選択対応のページでは `~/Pictures/*.png` などで一括選択できます（最大200件）。件数を確認して再度 **Enter**。
- ![NEW][new] `/drop` → ドロップ先をクリック → ファイル1件のパスを入力 → **Enter**。即座にアップロードされる場合があります。

### ブックマーク

`casty://bookmarks`（または `/b`）でブックマークを管理します。保存先は `~/.casty/bookmarks.json` です。

![検索欄、保存したリンク、編集・削除ボタンが並ぶブックマーク画面](docs/screenshot-bookmarks.png)

### Google Meet でカメラ＆マイク（実験的）

1. casty を動かすマシンに `ffmpeg` をインストールします。SSH では接続先のカメラとマイクを使います。
2. [設定](#設定)で `media` を有効にし、全ウィンドウを閉じて再起動します。
3. サイトからの要求を **F2** で許可、**Esc** で拒否します。

HTTPS または localhost などのループバックアドレスが対象です。許可はサイト・機器ごとに全ウィンドウで共有され、最後のウィンドウを閉じると失効します。背景エフェクトは非対応です。

<p><img src="docs/screenshot-media-permission.png" alt="サイトがマイクを要求したときの許可表示" width="780"></p>

![casty で Google Meet](docs/screenshot-meet.png)

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="カメラとマイクの使用中の表示" width="780"></p>

## 設定

`casty://settings` で設定を変更できます。`~/.casty/config.json` を直接編集した場合も、開いている設定ページに変更が反映されます。

| 反映のタイミング | 設定 |
|---|---|
| 開いているウィンドウで次に使うとき | ホームページ、検索 URL、PDF の用紙サイズ |
| 新しい casty ウィンドウを開いたとき | 言語、ページとタブの配色、画像転送、キャプチャ形式、動的解像度、非表示タブの動作、マウス追跡、スクロール量 |
| すべての casty ウィンドウを閉じて起動し直したとき | カメラ・マイク、Chrome Headless Shell のパス |

![ホームページ、検索URL、ブラウザの言語、カメラ・マイクを変更できる設定画面](docs/screenshot-settings.png)

サイトデータは `~/.casty/profile` に残ります。**Clear cache…** は HTTP キャッシュだけを消します。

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

## 環境別の設定

### Mac から SSH で使う場合

SSH 先で `casty --mac-option` を使うか、端末で Option を Alt として送信します。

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

> ![NEW][new] **casty 2.0 に更新する方へ** — 設定例の最後の2行を追加してください。

**クリップボード（任意）**

**Alt+C** には端末の OSC 52 書き込み対応が必要です。**Ctrl+V** には `tmux -V` の結果に合う設定を追加します。

**3.7 以降** — システムのクリップボードから貼り付けます。端末で OSC 52 の読み取りを許可してください。

```tmux
set -s set-clipboard on
set -s get-clipboard request
```

**3.3〜3.6** — tmux の最新バッファから貼り付けます。システムのクリップボードには端末の貼り付け操作を使ってください。

```tmux
set -s set-clipboard on
```

**端末別の tmux の起動方法（Shift+Enter・Ctrl+Enter 対応）**

| 端末 | 起動前の端末設定 | 新規セッション | 再接続 |
|---|---|---|---|
| bcon・WezTerm | 追加設定なし | `tmux -T extkeys` | `tmux -T extkeys attach` |
| Ghostty | `keybind = ctrl+enter=unbind` | `tmux -T extkeys` | `tmux -T extkeys attach` |
| kitty・Rio | 下の設定例を追加 | `tmux` | `tmux attach` |

> [!TIP]
> 毎回 `-T extkeys` を使う場合は `~/.zshrc` や `~/.bashrc` に追加できます。
>
> ```sh
> alias tmux='tmux -T extkeys'
> ```

既存のセッションでは `tmux source-file ~/.tmux.conf` を実行後、デタッチして再接続します。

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

tmux の状態を取得できる場合、同じ大きさのペインを入れ替えても画像が追従します。非表示のペインでは画像取得を休止し、音声は再生を続けます。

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

![NEW][new] 画像やキーに問題があれば、同じ端末・ペインで `casty doctor` を実行してください。`unconfirmed` は応答未確認です。

### アドレスバーしか表示されない

端末が Kitty graphics protocol に対応しているか確認してください。[tmux](#tmux) を使っている場合は、まず tmux の外で試します。

SSH 接続などで端末から casty の一時ファイルを読めない場合は、次のコマンドで画像を端末に直接送ります。

```sh
CASTY_TRANSPORT=inline casty https://example.com
```

これで表示できたら、`casty://settings` の **Advanced settings → Image transfer** で **Inline** を保存し、新しいウィンドウで開きます。Windows 版 WezTerm では [ConPTY の確認](#windows-版-wezterm-でページが表示されない)も参照してください。

### tmux と SSH

- **SSH で再接続すると画像が出ない** — そのペインで casty を再起動してください。画像転送方式は起動時に決まります。
- **tmux 内から SSH すると画像がずれる** — casty のペインを選択してリサイズします。
- **SSH 先に Ghostty の端末情報がない** — ローカルの Ghostty で `SERVER` を接続先に置き換えて実行します。

  ```sh
  infocmp -x xterm-ghostty | ssh SERVER tic -x -
  ```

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

音声は casty の実行先で再生されます。SSH では転送されません。実行先の出力先と音量を確認してください。PulseAudio の接続確認には `pactl info` を使います。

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
