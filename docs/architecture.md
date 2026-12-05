# InkSend 設計メモ

機能の仕様は `docs/spec.md` の 8 章を正とする。この文書は作り方だけを書く。

## 構成

- Tauri v2(Rust)+ React 19 + TypeScript + Vite + tldraw 5
- パッケージ管理は pnpm。フロントのテストは Vitest、Rust のテストは `cargo test`
- 見た目はデモ(`docs/design-demo.html`)に合わせる。色は温かい無彩色のトークンとアクセント 1 色(琥珀)、書体は IBM Plex Sans JP
- `src-tauri/src/main.rs` は起動の最初に、`WEBKIT_DISABLE_DMABUF_RENDERER` が未設定なら `1` にする。WebKitGTK の DMA-BUF 描画では、クリアした線の一部が画面に残るため(実機の AMD GPU と Hyprland で確認)

## 画面

- 上部バー: ロゴ、タブ列、文字起こしスイッチ、テーマ切り替え、設定
- キャンバス: tldraw の標準 UI は隠し(`hideUi`)、自前のドックで操作する
- 下部のドック: ペン / 消しゴム / 選択、線の太さ S・M・L・XL、元に戻す、クリアと「画像も消す」、画像を追加、文字起こし、画像をコピー

## タブとキャンバス

- タブごとに `createTLStore` で独立したストアを作る
- `<Tldraw>` はタブを初めて開いたときにマウントし、他のタブに移っても隠すだけで外さない。これでタブごとの元に戻す履歴がアプリを閉じるまで残る
- タブ操作(追加、名前変更、並べ替え、削除)は `src/lib/tabs.ts` の純粋関数にまとめ、Vitest で確かめる

## 保存と復元

- 保存先は app data dir(`~/.local/share/local.inksend.app/`)
  - `state.json`: タブの並び、名前、選択中のタブ、テーマ、各タブの tldraw ドキュメント(`getSnapshot(store).document`)
  - `assets/`: 貼った画像のファイル。`state.json` の tldraw アセットは `src` に `asset:<ファイル名>`(tldraw の検証が許すプロトコル) だけを持つ
- Rust のコマンド
  - `load_state() -> Option<String>`: ファイルがなければ `None`
  - `save_state(json: String)`: 一時ファイルに書いてから名前を変えて置き換える。失敗しても前の `state.json` は残る
- `state.json` の形は `{ tabs: Tab[], activeId, theme: "light" | "dark" | null, settings, docs: { [tabId]: document }, ocr: { [tabId]: { text, engine, at } } }`(`settings` は「設定」、`ocr` は「文字起こし」の節)。`theme` が `null` なら OS の設定に従う。読み書きの変換は `src/lib/persist.ts` の純粋関数(`serialize` / `parse`)にまとめ、Vitest で確かめる。`parse` は形が合わなければ `null` を返し、`docs` にないタブは空のキャンバスとして扱う
- フロントはストアの変更を受けて 500ms まとめてから保存する。保存に失敗したら通知を出す
- 読み込んだ JSON が壊れていたら、そのファイルを `state.broken.json` に退避し、エラーを表示して空のタブ 1 つで始める

## 画像

- 貼り付け(`Ctrl+V`)とドロップは tldraw の標準処理に任せ、「画像を追加」はファイル選択から `editor.putExternalContent({ type: "files" })` に渡す
- アセットの保存は自前の `TLAssetStore`(`src/lib/assets.ts`)
  - `upload`: Rust の `save_asset(bytes, ext)` で `assets/<uuid>.<ext>` に書き、`asset:<ファイル名>`(tldraw の検証が許すプロトコル) を返す
  - `resolve`: `read_asset(name)` で読んだバイト列から blob URL を作って返す(同じオリジンなので書き出し時にキャンバスが汚染されない)。blob URL はファイル名ごとに使い回す
  - 使われなくなったファイルは今は消さない
- 置いた画像は、作成直後(`registerAfterCreateHandler("shape")`、`source === "user"`)に表示範囲の 80% に収まるよう縮小し、表示範囲の中央へ動かす
- 消しゴムが画像に反応しないようにする
  - `instance_page_state` の変更前フックで `erasingShapeIds` から画像を除く(消える予告の半透明表示も出ない)
  - 念のため、消しゴムで消している最中(`eraser.pointing` / `eraser.erasing`)は画像の削除を `registerBeforeDeleteHandler` で止める。元に戻すやクリアによる削除は止めない
- 貼った画像の縮小と中央寄せは、ユーザー操作で新しく作られた画像だけに行う(やり直しで再作成された画像は動かさない)
- クリア: 「画像も消す」が OFF なら画像以外、ON ならページ上の全図形を消す。`markHistoryStoppingPoint` を置いてから消すので `Ctrl+Z` で戻せる。チェックは React の状態だけに持ち、保存しない
- 画像コピー
  - 対象は選択中の図形、なければページ上の全図形
  - `editor.toImage(ids, { format: "png", background: false, darkMode: false, padding: 32 })` で透過 PNG を作る。ダーク表示中でも線は明るい背景向けの色で書き出す
  - 背景が白のときは、同じ大きさのキャンバスに白を塗ってから重ねる(`src/lib/png.ts`)
  - クリップボードへの書き込みは Rust の `copy_png(bytes)`。Wayland では `wl-copy --type image/png` に標準入力で渡す
  - 背景は設定の `copyBg`(白 / 透過)に従う

## 設定

- 上部バーの「設定」で右からシート(`src/components/Settings.tsx`)を出す。見た目はデモの設定シートに合わせる。`Esc` か外側のクリックで閉じる
- 設定は `state.json` の `settings` に入れ、変えたらすぐ自動保存する。型、既定値、読み込み時の補正は `src/lib/settings.ts` の純粋関数にまとめ、Vitest で確かめる

  ```
  settings: {
    copyBg: "white" | "transparent",     // 既定 white
    ocrBg: "white" | "transparent",      // 既定 white
    ndlMode: "oneshot" | "resident",     // 既定 oneshot(文字起こしのたびに起動して終了)
    engine: "ndl" | <モデルの id>,        // 既定 ndl。消えたモデルを指していたら ndl に戻す
    servers: [{ id, name, url, models: [{ id, label, model, prompt, effort, budget }] }],
    pad: { ek1, ek2, ek3, ek4, sideLow, sideUp },  // 各 { act, mode }。「ペンとタブレットのボタン」の節
    fitTablet: boolean                             // 既定 true。「タブレットの範囲」の節
  }
  ```

  - `effort`: `"off"`(既定。何も送らない)/ `"none"` / `"low"` / `"medium"` / `"high"`
  - `budget`: `reasoning_budget_tokens` の値。`null` なら送らない
- シートの中身
  - 画像の背景: 「画像コピー」と「文字起こし」をそれぞれ白 / 透過で選ぶ
  - NDLOCR-Lite の起動のしかた: 「文字起こしのたびに起動」/「常駐」
  - ペンとタブレット: 6 つのボタンの割り当てと ExpressKey の状態(「ペンとタブレットのボタン」の節)、「タブレットの範囲をこのウィンドウに合わせる」の オン / オフ(「タブレットの範囲」の節)
  - モデルプロバイダー: サーバーの追加・編集・削除(名前、URL、API キー)。サーバーの下にモデルを追加・削除し、モデルごとに effort を選び、接続テストを押せる。モデルはテンプレート(PaddleOCR-VL 0.9B、Qwen3-VL 4B、Qwen3-VL 8B、自分で入力)から作り、表示名、サーバー上のモデル名、指示文を直せる
- 文字起こしで使うモデルの選択(`engine`)は、文字起こしパネルの「使うモデル」で行う

## API キーと外部モデルへの送信

- API キーは `state.json` に入れない。Rust 側で `keyring` クレート(4 系、`v1` 機能。Linux では Secret Service)に、サービス名 `local.inksend.app`、ユーザー名をサーバーの id として保存する
- 資格情報ストアが使えないときは、Rust のメモリ上の表に入れ、アプリを閉じるまで使う。設定画面には「資格情報ストアを使えないため、アプリを閉じるまでだけ覚えます」と出す
- Rust のコマンド
  - `set_api_key(server_id, key) -> "keyring" | "memory"`: 保存先を返す
  - `delete_api_key(server_id)`、`has_api_key(server_id) -> bool`
  - `llm_chat(server_id, url, body) -> String`: `<url>/v1/chat/completions` に `body`(JSON 文字列)を POST し、`choices[0].message.content` を返す。キーがあれば `Authorization: Bearer` を付ける。タイムアウトは 120 秒。2xx 以外はステータスと本文の先頭をエラーにする
- 送る本文はフロントの純粋関数 `chatBody(model, imageDataUrl)`(`src/lib/settings.ts`)で作る: `model`、`messages`(指示文と画像の `image_url`)、`temperature: 0`。`effort` が `off` 以外なら `reasoning_effort`、`budget` があれば `reasoning_budget_tokens` を足す
- 接続テスト: 「InkSend 123」と書いたサンプル画像(`src/lib/sample.ts` でキャンバスに描いて PNG にする)を送り、返ってきた文字に「123」が入っていれば成功とする

## 文字起こし

- 画面
  - 文字起こしが ON のときだけ、キャンバスの右に幅 340px のパネル(`src/components/OcrPanel.tsx`)を出す。見出し「読み取ったテキスト」とタブ名、最後に読み取ったエンジンと時刻、「使うモデル」の選択(NDLOCR-Lite と、登録したサーバーの各モデル)、結果の欄(編集できる)、「結果を消す」、「テキストをコピー」
  - 右下に進み具合(`src/components/OcrStatus.tsx`)。見た目はデモに合わせる
- 結果の保存: `state.json` に `ocr: { [tabId]: { text, engine, at } }` を足す。`engine` は表示名、`at` は ISO 時刻。編集したらすぐ書き換えて自動保存する。タブを消したらその結果も消える(`serialize` が知らないタブの結果を落とす)。読み込み時の補正は `src/lib/persist.ts`
- 実行の流れ(`src/App.tsx`)
  1. 対象は画像コピーと同じ(選択中の図形、なければ全図形)。何もなければ「描画がありません」
  2. `toImage` で PNG にし、`settings.ocrBg` が白なら白を敷く
  3. エンジンで分ける
     - 外部モデル: `chatBody` で本文を作り、`ocr_llm(serverId, url, body)` を呼ぶ
     - NDLOCR-Lite: `ocr_ndl(png, resident)` を呼ぶ(「NDLOCR-Lite」の節)。`resident` は `settings.ndlMode` が常駐かどうか
  4. 返った文字を前後の空白を除いて見る。空なら「文字を読み取れませんでした」を失敗として出し、前の結果を残す。空でなければ、実行を始めたタブの結果を置き換える。そのタブが消えていれば捨てる
- 同時に動かせるのは 1 件。Rust 側は今の処理を 1 つだけ持ち(`tauri::async_runtime::spawn` したタスクの `AbortHandle`)、`cancel_ocr()` で止める。止めたタスクの子プロセスは `kill_on_drop` で終わる。止められた呼び出しは「中止しました」のエラーを返し、フロントは中止として扱う
- フロントは処理ごとに番号を振り、今の番号と違う結果は捨てる
- 中止するとき: 「中止」ボタン、文字起こしを OFF にしたとき、「使うモデル」を変えたとき(後の 2 つは通知を出す)
- 進み具合の表示: タブ名、エンジン名、段階名(「画像を準備中」「サーバーに送信中」「NDLOCR-Lite で読み取り中」)。割合は測れないので出さず、動き続ける棒にする。完了は 4 秒で消え、別のタブで始めたものなら押すとそのタブへ移る。中止は 2.5 秒で消える。失敗は「閉じる」「再試行」を押すまで残る
- テキストのコピーは Rust の `copy_text(text)`(`wl-copy --type text/plain`)
- 段階名や結果の扱いなど、画面に依らない部分は `src/lib/ocr.ts` の純粋関数にして Vitest で確かめる
- パネルの欄を手で直したら、そのタブの結果の `text` を書き換える。結果がまだなければ `engine` を「手入力」として作る。メタ行は「エンジン名・時刻(時:分)」、結果がなければ「まだ文字起こししていません」

## NDLOCR-Lite

- 中身は ndlocr-lite 2.0.0(CC BY 4.0)を呼ぶ小さな Python ワーカー。ファイルは `src-tauri/ndl/` に置き、Tauri のリソース(`bundle.resources`)としてアプリに入れる
  - `pyproject.toml`: `ndlocr-lite==2.0.0` を固定。`uv.lock` も入れる
  - `worker.py`: 検出器と 3 つの認識器を 1 回だけ読み込み、標準入力から画像のパスを 1 行ずつ受け取り、標準出力へ `{"text": ...}` か `{"error": ...}` を 1 行の JSON で返す。ライブラリの出力は標準エラーへ回す。透過の画像は白に重ねてから読む
- 起動は `uv run --frozen --quiet --project <リソースのndl> <リソースのndl>/worker.py`。`UV_PROJECT_ENVIRONMENT` を app data dir の `ndl-venv` にして、仮想環境をリソースの外に作る。標準エラーは app data dir の `ndl.log` に書く
- 初回は uv が依存パッケージを、ワーカーがモデル(約 157MB)を `~/.cache/ndlocr-lite/models/v2` へ落とす。2 回目からは通信しない。`uv` が見つからなければ「uv が見つかりません。NDLOCR-Lite を使うには uv を入れてください」を返す
- Rust の `ocr_ndl(png, resident)`: PNG は生の本文で、`resident` はヘッダー `x-resident: 1` で渡す。PNG を一時ファイルに書いてワーカーにパスを渡し、1 行読んで返す。一時ファイルは終わったら消す(中止されても消す)
  - 毎回起動(`resident` が偽): 1 件ごとに起動して、読み終えたら終わらせる
  - 常駐: ワーカーを Rust の状態に 1 つ持ち、使い回す。使っている間は状態から取り出しておき、読み終えたら戻す。中止されたらそのワーカーは `kill_on_drop` で終わる(次は起動し直す)
  - ワーカーが答えずに終わったら「NDLOCR-Lite が途中で終了しました。詳しくは ndl.log を見てください」
- `stop_ndl()`: 常駐のワーカーを止める。フロントは、文字起こしを OFF にしたときと「使うモデル」を外部モデルに変えたときに呼ぶ。アプリの終了時(`RunEvent::Exit`)は Rust が止める

## ペンとタブレットのボタン

- 割り当ては `settings.pad` に入れる。`{ ek1, ek2, ek3, ek4, sideLow, sideUp }` のそれぞれが `{ act, mode }`
  - `act`: `pen` / `eraser` / `toggle`(ペン/消しゴム切り替え)/ `select` / `undo` / `redo` / `clear` / `copy` / `ocr` / `width`(線の太さを S→M→L→XL→S と送る)/ `none`
  - `mode`: `tap`(押すたびに)/ `hold`(押している間)。`hold` は `pen` / `eraser` / `select` のときだけ。それ以外を読み込んだら `tap` に直す
  - 型、既定値(spec 8.6 の表)、読み込み時の補正、押したときの動きは `src/lib/pad.ts` の純粋関数にまとめ、Vitest で確かめる
- 押したときの動き(`padStep`)
  - `tap`: 押したときに 1 回実行し、離したときは何もしない。`pen` / `eraser` / `select` は道具を切り替える
  - `hold`: 押したら今の道具を覚えてその道具に切り替え、離したら覚えた道具に戻す。押している間に割り当てが変わっても、離したら戻す
  - 文字起こしが OFF のときに `ocr` が来たら「文字起こしがオフです」と出す
- 設定シートの「ペンとタブレット」: 6 つのボタンごとに「操作」と「動き方」を選ぶ(見た目はデモの `.pad-row`)。`hold` を選べない操作では「動き方」を選べなくする。パッドの状態を 1 行で出す(ペンもパッドと同じ USB 機器なので、状態はパッドで代表する)
  - つながっている: 「ExpressKey とサイドスイッチを使えます」
  - 見つからない: 「タブレットが見つかりません。つなぐと自動で使えます」
  - 権限がない: 「ExpressKey とサイドスイッチを使うには udev ルールが必要です。ペンで描くことは、ルールがなくてもできます。」と、ルール例と反映のしかた(`sudo udevadm control --reload && sudo udevadm trigger`、またはつなぎ直す)。ルール例の `idProduct` は見つけたパッドの値(見つからなければ `0375`)

### サイドスイッチ

- 押下と解放は ExpressKey と同じく Rust が evdev から読む(下の「evdev」)。WebKitGTK はペンをマウス(`pointerType: "mouse"`)として渡し、下のスイッチは中ボタン(`button` 1、`buttons` 4)として届くが、上のスイッチは届かないため
- ポインターイベント側では、tldraw に主ボタン(ペン先)の操作だけを渡す。ペンとマウスは区別できないので、どちらにも同じ扱いをする。`window` のキャプチャ段階で `pointerdown` / `pointermove` / `pointerup` / `pointercancel` を見て、判断は `src/lib/pad.ts` の純粋関数 `penStep`(状態は `{ side, tip }`)にまとめる
  - `button` が 0 以外の `pointerdown` は止め、「スイッチで始まった操作」に入る(tldraw に中ボタンでの移動や右ボタンの処理をさせない)
  - その操作の途中で `pointermove` の `buttons` に 1 が加わったら(スイッチを押したままペン先が付いた)、`button: 0` の `pointerdown` を作って同じ要素に送る。1 が消えたら `pointerup` を作って送る。ブラウザはボタンの組み合わせの変化を `pointermove` でしか伝えないため、こうしないと tldraw が線を描き始めない
  - その操作の途中の `pointerup` は、ペン先が付いているときの `button: 0` のもの(ペン先が離れた)なら通す。それ以外は止め、`button` が 0 以外なら操作を終える。ペン先が付いたままなら `pointerup` を作って送る
  - 次の `pointerdown` と `pointercancel` で状態を戻す
- `contextmenu` は、入力欄(`input` / `textarea`)の上以外では出さない

### evdev

- Rust の `src-tauri/src/pad.rs`。起動時にパッド用とペン用のスレッドを 1 本ずつ立て、それぞれ次をくり返す
  1. `/sys/class/input/event*/device/` の `name` がパッドなら「 Pad」、ペンなら「 Pen」で終わり、`id/vendor` が `056a` のものを探す(sysfs は権限なしで読める)。`id/product` も読む
  2. 見つからなければ状態を「見つからない」にして 2 秒待つ
  3. `/dev/input/eventN` を開く。権限がなければ状態を「権限がない」にして 2 秒待つ(ルールを入れた後に自動でつながる)
  4. 開けたら状態を「つながっている」にし、`input_event`(64 ビットの Linux で 24 バイト)を読み続ける。値 1 を押下、0 を解放として送る(2 のくり返しは捨てる)。読めなくなったら(抜いた、スリープから戻った)1 秒待って 1 に戻る
- ボタンの対応: パッドの `EV_KEY` `BTN_0`〜`BTN_3` を `ek1`〜`ek4`、ペンの `BTN_STYLUS`(0x14b)を `sideLow`、`BTN_STYLUS2`(0x14c)を `sideUp`。パッドは `BTN_STYLUS` も持つと名乗るので、対応はデバイスの種類ごとに分ける
- 状態(`pad_status()` と `pad-status`)はパッドのスレッドだけが更新する
- 押下は InkSend のウィンドウにフォーカスがあるときだけ送る。解放はいつも送る(`hold` を戻すため)
- フロントへはイベント `pad`(`{ button, down }`)で送る。状態は `pad_status()` コマンドで読め、変わったらイベント `pad-status`(`{ state: "connected" | "missing" | "denied", product }`)で送る
- デバイスの探し方、`input_event` の読み方、ボタンの対応は純粋な関数にして `cargo test` で確かめる(sysfs は一時ディレクトリに作った偽物で試す)

### タブレットの範囲

- Rust の `src-tauri/src/tablet.rs`。Hyprland(環境変数 `HYPRLAND_INSTANCE_SIGNATURE` がある)のときだけ、起動時にスレッドを 1 本立てる
- Hyprland とは制御ソケット(`$XDG_RUNTIME_DIR/hypr/<署名>/.socket.sock`)で話す。要求を書き、閉じられるまで応答を読む(`hyprctl` と同じ)
- スレッドは 300ms ごとに、あるべき状態を求め、前に当てた状態と違うときだけ当て直す
  - あるべき状態: 設定がオンで、`j/activewindow` の `pid` が自分のプロセスなら、そのウィンドウの `at` と `size`(論理座標)と、タブレットの一覧。それ以外は「当てない」
  - タブレットの一覧は `devices`(テキスト)の `Tablets:` から、名前が `wacom-` で始まり `size: <幅>x<高さ>mm` を持つものを読む
- 当てるときは、タブレットごとに `eval` で Lua の `hl.device({ name, output = "", absolute_region_position = true, region_position, region_size, active_area_position, active_area_size })` を送る。範囲はウィンドウの位置と大きさ。使う面は、タブレットの面からウィンドウと同じ縦横比の最大の長方形を中央で切り出す(mm)
- 戻すときは、前に当てたタブレットに `output = ""`、`absolute_region_position = false`、`region_position` と `region_size` を `{0, 0}`、`active_area_position` を `{0, 0}`、`active_area_size` を面の大きさにして送る(Hyprland は `active_area_size` が 0 だと前の値を残すため、面全体を指定する)
- フロントは設定を読み込んだ後と `fitTablet` が変わったときに `fit_tablet(on)` を呼ぶ。アプリの終了時(`RunEvent::Exit`)は Rust が戻す
- 縦横比の切り出し、`devices` と `j/activewindow` の読み方、Lua の文の組み立ては純粋な関数にして `cargo test` で確かめる

## 段階

1. 土台: 雛形、タブ、保存と復元、テーマ、ドックの道具と線の太さ、元に戻す
2. 画像: 画像コピー、クリア、画像の貼り付け
3. 設定とモデルプロバイダー、API キー
4. 文字起こし(外部 llama.cpp、NDLOCR-Lite)
5. ペンとタブレットのボタン

## tldraw のライセンス

`tauri://localhost` は開発環境とみなされ、キーなしで動く見込み(spec 2 章)。
