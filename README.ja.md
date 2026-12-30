# casty

ターミナルで本物の Chrome ブラウザを動かす。

**[English](README.md)** · [インストール](#インストール) · [使い方](#使い方) · [キーバインド](#キーバインド) · [設定](#設定) · [端末別の設定](#環境別の設定) · [トラブルシューティング](#トラブルシューティング)

Kitty graphics protocol 対応の[端末](#環境別の設定)で、JavaScript や WebGL を使うページも操作できます。SSH 先の Web アプリにも X11 転送や VNC は不要です。

🚀 **casty 2.x** なら、ターミナルで DOOM を遊んだり、Web アプリで絵を描いたりできます。 [見どころを見る →](#casty-2x-の見どころ)

![Ghostty 上で動作する casty](docs/screenshot-ghostty.png)

[▶ ブラウザ操作 · 41秒](https://github.com/user-attachments/assets/552f1972-bb53-481e-9516-c36b7e5085d8) &nbsp; [▶ DOOM · 13秒](https://github.com/user-attachments/assets/73ffc41d-2dc1-4708-b22d-79d70341eeaf) &nbsp; [▶ Web アプリ · 17秒](docs/casty-web-apps.mp4)

## casty 2.x の見どころ

<p align="center">
  <img width="46%" src="docs/casty-doom.gif" alt="kitty 上の casty で旋回しながら射撃する DOOM">
  <a href="docs/casty-web-apps.mp4"><img width="46%" src="docs/casty-web-apps.gif" alt="Excalidraw で手描き、Monaco でコード補完、tldraw で図形を移動する様子"></a>
</p>

どちらも kitty 上の casty で操作しています。左は [DOOM](https://js-dos.com/games/doom.exe.html) で旋回しながら射撃する様子。右は Excalidraw で絵を描き、Monaco でコードを補完し、tldraw で図形を動かしています。

- **[キーボード](#キーバインド)** — 対応端末では、長押し・同時押し・キーを離した瞬間もページに伝わります。
- **[アドレスバー](#アドレスバー)** — 最近の URL を補完し、`/` でコマンドを検索。`/zoom` でタブごとに拡大・縮小できます。
- **部分転送** — 文字入力など、画面の一部だけが変わるときの転送量を抑えます。
- **動的解像度** — 転送が追いつかないときに一時的に解像度を下げ、動きを滑らかにします（既定でオン）。

本文中の ![NEW][new] は 2.x の新機能を示します。

## 仕組み

```
ターミナル（あなた）  casty                 Chrome（ヘッドレス）
┌──────────────┐      ┌──────────────┐      ┌──────────────┐
│  Kitty       │ ←──  │  Screencast  │ ←──  │  完全な Web  │
│  graphics    │      │  + 高解像度  │      │  レンダリング│
│  画面表示    │      │  キャプチャ  │      │  JS, CSS,    │
│              │ ──→  │  入力        │ ──→  │  Canvas,     │
│  マウス/KB   │      │  ブリッジ    │      │  WebGL       │
└──────────────┘      └──────────────┘      └──────────────┘
```

ページの描画は Chrome が行います。casty は画面をターミナルに表示し、キーとマウスの入力を CDP で Chrome に送ります。

JavaScript、CSS、Canvas、WebGL を使うページを、マウスやキーボードで操作できます。ログインの可否はサイトや実行環境によって異なります。

<br>

## ほかのターミナルブラウザとの比較

casty とほかの TUI ブラウザを、ページの表示方法と JavaScript 対応の 2 点で比較します。

| ブラウザ | ターミナルでの表示 | JavaScript |
|---|---|---|
| casty | Chrome の画面（Kitty graphics） | ○ |
| Browsh | Firefox の画面を文字で再現 | ○ |
| w3m / Lynx | テキスト | × |

<br>

## インストール

```bash
npm install -g @sanohiro/casty
```

<br>

### 必要環境

- macOS、Linux、または Windows 上の [WSL 2](#windows-で-wsl-2-を使う場合)（Windows ネイティブは非対応）
- [Kitty graphics protocol 対応端末](#環境別の設定)（[tmux の設定](#tmux)）
- Node.js 22 以上（推奨は 24 または 26 LTS）と Bash
- ブラウザの自動インストール用に、macOS と x64 Linux では `curl` と `unzip`、ARM64 Linux では `npx`

**Linux（WSL 2 を含む）** では、互換性のため Chrome のサンドボックスを無効にしています（`--no-sandbox`）。その分、通常の Chrome よりセキュリティ上のリスクが高くなります。

<details>
<summary>アップデート・ソースからの起動</summary>

`npm install -g @sanohiro/casty` で更新後、すべての casty ウィンドウを閉じて起動し直します。

**ソースから起動**

```bash
git clone https://github.com/sanohiro/casty.git
cd casty && npm install
./bin/casty
```

</details>

<details>
<summary>既存の Chrome Headless Shell を使う</summary>

すべての casty ウィンドウを閉じてから `casty --headless-shell PATH` で起動します。常に使う場合は[設定](#設定)の **Advanced settings → Chrome Headless Shell path** にパスを保存します。

指定できるのは単体の Headless Shell です。デスクトップ版 Chrome は使えません。指定中は casty によるブラウザのインストールと更新をスキップします。

Debian の例

```bash
sudo apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji
casty --headless-shell /usr/bin/chromium-headless-shell
```

</details>

<br>

## 使い方

```bash
casty https://google.com
```

`casty` だけで起動するとホームページが開きます。初回起動時に Chrome Headless Shell を自動でインストールします。

**Alt+L** で URL や検索語を入力し、**Enter** で開きます。終了は **Ctrl+Q** です。

<br>

### キーバインド

| キー | アクション |
|------|-----------|
| Alt+L | [アドレスバー](#アドレスバー) |
| Alt+F | [ヒントモード](#ヒントモード)（Vimium 風） |
| Alt+S | [ページ内検索](#ページ内検索) |
| Alt+← / Alt+→ | 戻る / 進む |
| Ctrl+T / Ctrl+W | [タブ](#タブ)を開く / 閉じる |
| Alt+↑ / Alt+↓ | 前のタブ / 次のタブ（Ctrl+PageUp / Ctrl+PageDown も可） |
| Alt+C / Ctrl+V | 選択範囲をコピー / [貼り付け](#ctrlv-で貼り付けられない) |
| Ctrl+Q | 未保存の変更を確認せずウィンドウを閉じる |
| Ctrl+C | アドレスバー・検索・ヒント・メニュー・ダイアログではキャンセル。それ以外は終了 |

Mac の **Alt** は **Option** です。[Option の設定と SSH](#mac-の-option-キー)

![NEW][new] 長押し・同時押しを使うには、[対応端末](test/README.md#held-keys)で tmux を通さずに casty を起動してください。

<details>
<summary>キーバインドを変更する（<code>~/.casty/keys.json</code>）</summary>

例として、Ctrl+C をページに渡し、F5 で再読み込みする設定です。

```json
{
  "ctrl+c": "none",
  "f5": "reload"
}
```

検索には `search`、ズームには `zoom_in`・`zoom_out`・`zoom_reset` を指定できます。変更後は新しいウィンドウで試してください。

</details>

<br>

### アドレスバー

イントラの短いホスト名は、検索を避けるため `http://devbox/` のようにスキームを付けてください。

**Alt+L** で開きます。薄く表示された URL は **→** または **Tab** で補完し、**Enter** だけなら入力した文字列を使います。

候補はこのウィンドウで開いた URL から選びます。認証情報付きの URL は除外し、クエリとフラグメントは取り除きます。

アドレスバーを右クリックすると、戻る・進む・再読み込み・ホームを選べます。

<p><img src="docs/screenshot-address-menu.png" alt="アドレスバーの右クリックメニュー" width="780"></p>

<br>

#### コマンド

![NEW][new] **Alt+L** → `/` で一覧を開き、続けて入力すると絞り込めます。**↑/↓** で選択、**Tab** またはクリックで補完、**Enter** で実行、**Esc** でキャンセルします。

| コマンド | 操作 |
|---|---|
| `/bookmark` ![NEW][new] | 現在のページやファイルをタイトル付きで登録。重複 URL はスキップ |
| `/b` | [ブックマーク](#ブックマーク)を開く |
| `/b 検索語` | 名前か URL に検索語を含む最初のブックマークを開く |
| `/stop` | 読み込みを中止 |
| `/reload` | 再読み込み。タブがクラッシュしたときにも使えます |
| `/reload!` | HTTP キャッシュを使わず再読み込み |
| `/touch` | 左クリックとドラッグでタップ・スワイプを行うモードをタブごとに切り替え |
| `/zoom`、`/zoom 125` | タブの倍率を確認、または指定（50〜200%） |
| `/zoom +`、`/zoom -`、`/zoom reset` | 拡大、縮小、100% に戻す |
| `/pdf`、`/shot`、`/mhtml` | [ページを保存](#ダウンロードとページの保存) |
| `/drop` | [ファイルをドロップ](#アップロード) |

<br>

### ヒントモード

**Alt+F** で画面内のリンクや入力欄などに最大 300 個のラベルを表示します。`a s d f j k l` の組み合わせを入力して選択し、**Esc** でキャンセルします。

![NEW][new] 同一オリジンのフレーム内も選択できます。別オリジンでは枠にフォーカスします。

<br>

### ページ内検索

**Alt+S** でページ内を検索します。大文字を含めると大文字・小文字を区別します。フレーム内は対象外です。

| 操作 | キー |
|---|---|
| 次へ / 前へ | Ctrl+S / Ctrl+R |
| 前回の検索を繰り返す | 検索欄が空のときに Ctrl+S |
| 一致箇所に留まる | Enter |
| 元の位置に戻る | Esc または Ctrl+G |

<br>

### マウスとトラックパッド

マウスのサイドボタンで戻る・進むができます。アドレスバー上、またはページの端を越えての横スワイプ・横ホイールでも移動します。

<br>

### タブ

<p><img src="docs/screenshot-tabs.png" alt="Reading List、選択中のField Notes、Referenceの3タブ" width="720"></p>

- タブが2つ以上あると画面下にタブバーが出ます。**＋** で新規、**×** か中クリックで閉じます。**‹ / ›** でスクロール。**!** はダイアログの応答待ちです。
- リンクを**中クリック**または **Ctrl+クリック**で背景タブに開きます。**Shift** を押しながら開くと、そのタブに移動します。
- 端末ごとにタブは独立し、Chrome とサイトデータは共有します。

<br>

### ダイアログとプルダウン

アドレスバーの **!** が点滅しているときは応答待ちです。アドレスバーのボタンまたは下のキーで操作します。長いメッセージは **← / →** でスクロールします。

| ダイアログ | Enter | Esc |
|------------|-------|-----|
| 通知 | 閉じる | 閉じる |
| 確認 | OK | キャンセル |
| テキスト入力 | 編集した文字列を送信 | キャンセル |
| 未保存の変更 | ページを離れる | ページに残る |

![NEW][new] Basic 認証ではアドレスバーで接続先を確認し、ユーザー名とパスワードを順に入力して、それぞれ **Enter** で確定します。**Esc** でキャンセルできます。HTTP では認証情報が暗号化されません。

![NEW][new] 対応する Chrome では、単一選択のプルダウンをページ内で操作できます。

<br>

### ダウンロードとページの保存

保存先は casty を実行するマシンの `~/Downloads` です。同名ファイルには連番が付きます。

ページを保存するには **Alt+L** → コマンド → **Enter** の順に入力します。

- `/pdf` — 印刷用レイアウトの PDF
- `/shot` — ページ全体の PNG
- ![NEW][new] `/mhtml` — ページと読み込み済みの画像などを1ファイルに保存。ログイン後の非公開情報も含まれる場合があります。

スクロールして初めて読み込まれる部分は、先に表示してから保存してください。

<br>

### アップロード

ファイル選択時はアドレスバーにパスを入力します。貼り付けや端末へのドロップも使えます。**SSH では接続先のパスを指定します。**

- **Tab** で補完・候補の切り替え、**Enter** で確定、**Esc** でキャンセル。
- 複数選択できる場合は `~/Pictures/*.png` のように指定できます（最大200件）。複数件に一致したら件数を確認して再度 **Enter**。
- ![NEW][new] ドロップ欄に渡すには、`/drop` を実行 → ドロップ先をクリック → ファイル1件のパスを入力 → **Enter**。すぐにアップロードされる場合があります。

<br>

### ブックマーク

![NEW][new] **Alt+L** → `/bookmark` → **Enter** で現在のページを登録します。

`/b` または `casty://bookmarks` で一覧を開いて編集できます。保存先は `~/.casty/bookmarks.json` です。

<p><img src="docs/screenshot-bookmarks.png" alt="検索欄、保存したリンク、編集・削除ボタンが並ぶブックマーク画面" width="620"></p>

<br>

### Google Meet でカメラ＆マイク（実験的）

<p><img src="docs/screenshot-meet.png" alt="Ghostty 上の casty で Google Meet のビデオ通話" width="720"></p>

1. casty を動かすマシンに `ffmpeg` をインストールします。SSH では接続先のカメラとマイクを使います。
2. `casty://settings` で **Enable camera and microphone for WebRTC** をオンにして **Save changes** を押します。
3. すべての casty ウィンドウを閉じてから起動し直します。
4. サイトからの要求を **F2** で許可、**Esc** で拒否します。

<p><img src="docs/screenshot-media-permission.png" alt="サイトがマイクを要求したときの許可表示" width="780"></p>

カメラとマイクを両方使っている間は、URL の前に `[Mic+Cam]` が表示されます。

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="カメラとマイクの使用中の表示" width="780"></p>

HTTPS または localhost などのループバックアドレスが対象です。許可はサイト・機器ごとに全ウィンドウで共有され、最後のウィンドウを閉じると失効します。背景エフェクトは非対応です。

<br>

## 設定

アドレスバーで `casty://settings` を開き、変更後に **Save changes** を押します。

<p><img src="docs/screenshot-settings.png" alt="ホームページ、配色、PDF 用紙サイズ、言語、カメラとマイクを選べる設定画面" width="620"></p>

| 変更した項目 | 反映されるタイミング |
|---|---|
| ホームページ、検索 URL、PDF 用紙サイズ | 次に使うとき |
| カメラ・マイク、Chrome Headless Shell のパス | 全ウィンドウを閉じて再起動したとき |
| その他の設定 | 新しいウィンドウを開いたとき（新規タブには反映されません） |

![NEW][new] **Site data** では URL を入力するか、**Recent sites** でこのウィンドウの閲覧履歴から選びます。

| 操作 | 削除範囲の例（全ウィンドウ共通） |
|---|---|
| **Clear cache…** | キャッシュのみ。ログイン情報とブックマークは残ります。 |
| **Site data** → **Stored data** | `https://www.example.com:8080` の保存データのみ |
| **Site data** → **Cookies** | `www.example.com` 専用の Cookie（全ポート） |
| **Cookies by domain** | `example.com` 専用の Cookie とサブドメイン共有の Cookie を別々に選択 |

<details>
<summary>設定ファイルの項目と既定値（<code>~/.casty/config.json</code>）</summary>

| キー | 設定内容 | 既定値 |
|---|---|---|
| `homeUrl` | 起動時と新規タブのページ | `https://github.com/sanohiro/casty` |
| `searchUrl` | 検索語の前に付ける URL | `https://www.google.com/search?q=` |
| `appearance` ![NEW][new] | ページとタブの配色。端末に合わせる `auto`、`light`、`dark` | `auto` |
| `pdfPaper` | `/pdf` の用紙サイズ。`a4` または `letter` | `a4` |
| `language` | サイトに要求する言語（例 `ja-JP`） | システムの言語 |
| `media` | カメラとマイクの使用を許可できるようにする（実験的） | `false` |
| `headlessShellPath` | 単体の Headless Shell のパス | 空（自動取得） |
| `transport` | [画像転送方式](#画像転送方式の選択) | `auto` |
| `imageLayer` | [Page image layer](#page-image-layer) | `normal` |
| `format` | `auto`、`png`、`jpeg`。JPEG は bcon の `file`・`shm` で画面が動いている間のみ | `auto` |
| `adaptiveResolution` ![NEW][new] | 表示倍率1.5倍以上で、転送が遅れると一時的に解像度を下げる | `true` |
| `minimizeBackgroundTabs` ![NEW][new] | 非表示タブの描画を抑える（実験的）。動画・通話・ゲームが止まる場合あり | `false` |
| `mouseMode` | ホバーとドラッグは `1003`、ドラッグのみは `1002` | `1003` |
| `scrollStep` | `line` は端末1行、`notch` は100 px。`auto` は Option 変換時に `line`、それ以外は `notch` | `auto` |

</details>

<br>

### 画像転送方式の選択

casty が Chrome の画面を画像として端末に送る方法を選びます。**通常は Automatic（自動）のままで使えます。**

| 方式 | 使い分け |
|---|---|
| Automatic（`auto`） | 起動時に端末が対応する方式を自動で選びます。 |
| Shared memory（`shm`） | casty と端末が同じ共有メモリを使える場合に選べます。 |
| File（`file`） | 端末が casty の一時ファイルを読める場合に使えます。 |
| Inline（`inline`） | 画像を端末に直接送ります。ローカルでアドレスバーしか表示されないときに試してください。 |

今回だけ試すには `CASTY_TRANSPORT=inline casty` のように指定します。次回以降も使うには、`casty://settings` の **Advanced settings → Image transfer** で方式を選び、**Save changes** を押します。

**SSH で使う場合**

- **直接接続・tmux** — 手元の端末から SSH 先の一時ファイルや共有メモリを読み取れないため、**Inline** 固定です。
- **SSH 先の Zellij・Herdr** — casty と同じマシンで Zellij や Herdr が画像を受け取り、手元の端末に送ります。casty 側は **Automatic** のままで使えます。

<br>

### Page image layer

`casty://settings` → **Advanced settings** → **Page image layer (IME composition)** で、IME の変換中の文字を表示する位置を選びます。**bcon は既定の Normal のままで入力欄に表示できます。**

| 選択肢 | 変換中の文字の位置 | 描画速度への影響 |
|---|---|---|
| Normal（`normal`、既定） | アドレスバー。bcon では入力欄 | 通常の速度 |
| Automatic（`auto`） | 対応端末では入力欄 | 入力欄にカーソルがある間は、英字入力でも遅くなる場合あり |
| Background（`background`） | 対応端末では最初の変換から入力欄 | 入力時以外も遅くなる場合あり |
| Native IME overlay（`native`） | 入力欄。画像の上に文字を表示できる IME が必要 | 通常の速度 |

**Automatic** は日本語・中国語・韓国語環境では最初から有効です。英語環境では、これらの言語の文字を一度確定すると、同じウィンドウの次の変換から有効になります。

<img width="540" src="docs/screenshot-ime-settings.png" alt="Page image layer (IME composition) で Automatic を選んだ状態">

<br>

## 環境別の設定

お使いの端末で追加設定が必要な場合は、「設定・注意点」欄のリンクから手順を確認できます。

| 端末名 | ページ表示を確認した環境 | 設定・注意点 |
|---|---|---|
| Ghostty | macOS、Linux | [Ctrl+Enter で全画面になる場合](#shiftenterctrlenter-が効かない) |
| kitty | macOS、Linux | [tmux でのキー設定](#tmux) |
| Rio | macOS（0.5）、Linux（0.5.32、0.6.0）、WSL 2（0.5.32） | [IME の変換中の文字はアドレスバーに表示](#ime-の変換中の文字がアドレスバーに出る) |
| WezTerm 20240203 | macOS、Linux、WSL 2 | Windows 版は [ConPTY の更新](#windows-版-wezterm-でページが表示されない)が必要です。[Shift+Enter・Ctrl+Enter の設定](#shiftenterctrlenter-が効かない) |
| iTerm2 3.7 | macOS | — |
| bcon | Linux | 背景タブで開くには中クリック。Ctrl+クリックは URL コピー |

<br>

### Mac の Option キー

- **Mac で特殊文字を入力する** — `casty --no-mac-option`
- **SSH 先で Option を Alt として使う** — 接続先で `casty --mac-option`。端末が Alt を送る場合は不要です。

<br>

### Windows で WSL 2 を使う場合

Node.js と casty は **WSL 2 内**にインストールします。Windows 版の端末では `inline` で画像を転送します。

`shm` や `file` を使うには、同じ WSL ディストリビューションに Linux 版の端末をインストールし、[WSLg](https://learn.microsoft.com/ja-jp/windows/wsl/tutorials/gui-apps) で起動します。

<br>

### ターミナルマルチプレクサ

| マルチプレクサ | 表示 | 設定・注意点（kitty で検証） |
|---|:---:|---|
| tmux 3.5a、3.7c | ○ | [パススルーの設定](#tmux)が必要。tmux 内から SSH する場合、起動時とリサイズ時はそのペインを選択 |
| Zellij 0.46.1 | ○ | 追加設定なし。macOS では SSD への書き込みが増える場合あり |
| Herdr 0.9.5 | ○ | 追加設定なし |
| zmx 1.0.2 | ○ | 追加設定なし |
| GNU Screen 4.9.1 | × | 画像のパススルーに非対応 |

<br>

#### tmux

tmux 3.3 以降では `~/.tmux.conf` に次の設定を追加します。

```tmux
set -g allow-passthrough on # Images

# casty 2.0
# Distinguish Shift/Ctrl+Enter
set -s extended-keys on
# End drags when switching panes
set -s focus-events on
```

> ![NEW][new] **casty 2.0 に更新する方へ** — `extended-keys` と `focus-events` の2行を追加してください。

<br>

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

<br>

**端末別の tmux の起動方法（Shift+Enter・Ctrl+Enter 対応）**

既存のセッションでは `tmux source-file ~/.tmux.conf` を実行後、デタッチして再接続します。

| 端末と事前設定 | 新規 | 再接続 |
|---|---|---|
| bcon・WezTerm | `tmux -T extkeys` | `tmux -T extkeys attach` |
| Ghostty（Ctrl+Enter の割り当てを解除） | `tmux -T extkeys` | `tmux -T extkeys attach` |
| kitty・Rio（下のキー設定を追加） | `tmux` | `tmux attach` |

> [!TIP]
> 毎回 `-T extkeys` を使う場合は `~/.zshrc` や `~/.bashrc` に追加できます。
>
> ```sh
> alias tmux='tmux -T extkeys'
> ```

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

既存の `[bindings]` がある場合は、`keys` 配列に2件だけ追加します。Rio 0.5.32 では `ctrl` の代わりに `control` を使ってください。

```toml
[bindings]
keys = [
    { key = "Enter", with = "shift", esc = "\u001b[13;2u" },
    { key = "Enter", with = "control", esc = "\u001b[13;5u" },
]
```

</details>

<br>

## トラブルシューティング

![NEW][new] まず、問題が起きた端末・ペインで `casty doctor` を実行してください。端末や設定に加え、casty が自動取得した Chrome のバージョンと更新確認の最終成功日時も確認できます。起動中のセッションでは古い版が動いている場合があります。`unconfirmed` は端末から確認応答がなかったことを示します。

<br>

### casty が起動しない、または Chrome がクラッシュする

- **画像転送方式を変更した後** — `CASTY_TRANSPORT=auto casty casty://settings` で開き、**Advanced settings → Image transfer** を **Automatic** に戻します。
- **外部の Headless Shell を指定した場合** — `--headless-shell` または `headlessShellPath` のパスと実行権限を確認します。ブラウザの切り替え前に全ウィンドウを閉じてください。

<details>
<summary>ブラウザを再インストールする・新しいプロファイルで試す</summary>

自動取得したブラウザが壊れた場合は、全ウィンドウを閉じてから次を実行します。ブラウザだけを退避して再取得するため、設定やログイン情報は残ります。

```bash
mv ~/.casty/browsers ~/.casty/browsers.backup-$(date +%s) && casty
```

初期設定で試す場合は、全ウィンドウを閉じて `~/.casty` を別名で退避します。ブックマークやログイン情報は退避先に残ります。

</details>

<br>

### アドレスバーしか表示されない

- **赤い `!`** — URL の横にエラーを表示します。`ERR_NAME_NOT_RESOLVED` ならホスト名と DNS、`ERR_CONNECTION_REFUSED` ならサーバーの起動状況とポート番号を確認してください。
- **`ERR_CERT_…`** — Chrome がサイトの証明書を拒否しました。ホスト名と端末の時計を確認してください。casty では証明書エラーを無視できません。
- **tmux** — まず tmux の外で試します。表示できたら[パススルーの設定](#tmux)を確認します。[SSH で再接続した場合](#tmux-と-ssh)
- **Windows 版 WezTerm** — [ConPTY の更新手順](#windows-版-wezterm-でページが表示されない)を確認します。
- **画像の描画順** — `casty --image-layer normal` でページを表示できたら、**Advanced settings → Page image layer** で **Normal** を選んで保存します。
- **ローカル端末** — `CASTY_TRANSPORT=inline casty` を試します。表示できたら[画像転送方式](#画像転送方式の選択)に **Inline** を保存し、新しいウィンドウを開きます。

<br>

### IME の変換中の文字がアドレスバーに出る

変換中の文字を入力欄に表示するには、`casty://settings` → **Advanced settings** → [Page image layer](#page-image-layer) を **Automatic** に変更します。**Save changes** を押し、casty を新しいウィンドウで開きます。bcon では **Normal** のままで使えます。

| Normal（既定）・アドレスバー | Automatic・入力欄の近く（kitty） |
|---|---|
| ![Search articles の入力欄にフォーカスがあり、変換中の「日本語」が URL に重なっている](docs/screenshot-ime-normal.png) | ![同じ「日本語」が検索欄の中に表示されている](docs/screenshot-ime-auto.png) |

| 症状 | 対処 |
|---|---|
| 入力中の描画が遅い | **Normal** に戻します。 |
| 英語環境で最初の変換だけアドレスバーに出る | **Background** に変更します。 |
| Native IME overlay で変換候補しか見えない | **Automatic** に変更します。 |
| ページが消えて設定を開けない | `casty --image-layer normal` で起動し、**Normal** を保存します。 |

<details>
<summary>変換候補だけが見えて、読みが隠れる例</summary>

<img width="480" src="docs/screenshot-ime-hidden.png" alt="読みが見えず、空の検索欄の下に変換候補だけが出ている">

</details>

<br>

### 残像・文字のぼやけ

| 症状 | 試すこと |
|---|---|
| 古い画像が残る | `CASTY_PARTIAL=0 casty` で部分転送を無効にする |
| スクロール中に文字がぼやける | `CASTY_ADAPTIVE_RESOLUTION=0 casty` で動的解像度を無効にする |

<br>

### bcon で共有メモリが使えない

信頼できるセッションでのみ、bcon の設定ファイルの `[security]` に `allow_kitty_remote = true` を追加します。端末出力からローカルファイルの読み取りや共有メモリの削除を要求できるようになります。

<br>

### tmux と SSH

- **SSH で再接続すると画像が出ない** — そのペインで casty を再起動します。画像転送方式は起動時に決まります。
- **tmux 内から SSH すると画像がずれる** — casty のペインを選択してリサイズします。
- **SSH 先に Ghostty の端末情報がない** — ローカルの Ghostty で `SERVER` を接続先に置き換えて実行します。

  ```sh
  infocmp -x xterm-ghostty |
    ssh SERVER tic -x -
  ```

<br>

### Shift+Enter・Ctrl+Enter が効かない

| 症状 | 対処 |
|---|---|
| tmux で通常の Enter になる | [端末別の起動方法](#tmux)に従って再接続 |
| WezTerm で通常の Enter になる（tmux 外） | `~/.wezterm.lua` の設定テーブルに `enable_kitty_keyboard = true` を追加し、casty を再起動 |
| Ghostty で Ctrl+Enter が全画面になる | [Ghostty の設定](https://ghostty.org/docs/config)に `keybind = ctrl+enter=unbind` を追加。他のアプリでもこのショートカットは無効になります |

<br>

### ページのコピーボタンが効かない

テキストのコピーボタンと **Alt+C** には端末の OSC 52 書き込み許可が必要です。埋め込みフレーム内のボタンでは、テキストを選択して **Alt+C** を試してください。

<br>

### Ctrl+V で貼り付けられない

端末側の貼り付け操作（macOS では通常 **Cmd+V**）を使えます。**Ctrl+V** には端末の OSC 52 読み取り対応が必要です。[tmux の設定](#tmux)も確認してください。

<br>

### 音が出ない

音声は casty を実行しているマシンで再生されます。SSH では手元に転送されません。実行先の出力デバイスと音量を確認してください。

<br>

### ARM64 Linux で動画を読み込めない

動画の長さが 0 秒になる場合は、Headless Shell が H.264 や AAC に対応していない可能性があります。[再生環境の診断手順](test/README.md#video-playback-diagnostics)

<br>

### Windows 版 WezTerm でページが表示されない

WezTerm 20240203（Windows x64）で確認した手順です。

1. WezTerm を別フォルダにコピーします。
2. コピー先の `wezterm-gui.exe` と同じ場所にある `conpty.dll` と `OpenConsole.exe` を [Microsoft.Windows.Console.ConPTY 1.25.261109001](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY/1.25.261109001) の x64 版に置き換えます。
3. コピー先から WezTerm を起動し、WSL 2 で casty を試します。

<br>

## 謝辞

**@vroby65** さんが実装したアドレスバーの確認ダイアログを取り込みました。また、Chrome が開いたタブを追跡する仕組みとキーボード操作は、同氏の実装をもとに下部タブに取り入れました。[確認ダイアログの元 PR](https://github.com/sanohiro/casty/pull/13)・[タブの元 PR](https://github.com/sanohiro/casty/pull/14)

入力とページ遷移の修正は、[Issue #5](https://github.com/sanohiro/casty/issues/5) で共有された
[jjtseng93 さんの fork](https://github.com/jjtseng93/casty) をもとに取り込みました。

<br>

## ライセンス

MIT

---

[ソース構成と実装メモ](CLAUDE.md) · [テストの実行方法](test/README.md) · [V8 の実験ノート](docs/v8/README.ja.md)

[new]: docs/new.svg
