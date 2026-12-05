# InkSend 設計メモ

機能の仕様は `docs/spec.md` の 8 章を正とする。この文書は作り方だけを書く。

## 構成

- Tauri v2(Rust)+ React 19 + TypeScript + Vite + tldraw 5
- パッケージ管理は pnpm。フロントのテストは Vitest、Rust のテストは `cargo test`
- 見た目はデモ(`docs/design-demo.html`)に合わせる。色は温かい無彩色のトークンとアクセント 1 色(琥珀)、書体は IBM Plex Sans JP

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
- `state.json` の形は `{ tabs: Tab[], activeId, theme: "light" | "dark" | null, settings, docs: { [tabId]: document } }`(`settings` は「設定」の節)。`theme` が `null` なら OS の設定に従う。読み書きの変換は `src/lib/persist.ts` の純粋関数(`serialize` / `parse`)にまとめ、Vitest で確かめる。`parse` は形が合わなければ `null` を返し、`docs` にないタブは空のキャンバスとして扱う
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
    servers: [{ id, name, url, models: [{ id, label, model, prompt, effort, budget }] }]
  }
  ```

  - `effort`: `"off"`(既定。何も送らない)/ `"none"` / `"low"` / `"medium"` / `"high"`
  - `budget`: `reasoning_budget_tokens` の値。`null` なら送らない
- シートの中身
  - 画像の背景: 「画像コピー」と「文字起こし」をそれぞれ白 / 透過で選ぶ
  - NDLOCR-Lite の起動のしかた: 「文字起こしのたびに起動」/「常駐」
  - モデルプロバイダー: サーバーの追加・編集・削除(名前、URL、API キー)。サーバーの下にモデルを追加・削除し、モデルごとに effort を選び、接続テストを押せる。モデルはテンプレート(PaddleOCR-VL 0.9B、Qwen3-VL 4B、Qwen3-VL 8B、自分で入力)から作り、表示名、サーバー上のモデル名、指示文を直せる
- 文字起こしで使うモデルの選択(`engine`)の画面は段階 4 で付ける

## API キーと外部モデルへの送信

- API キーは `state.json` に入れない。Rust 側で `keyring` クレート(4 系、`v1` 機能。Linux では Secret Service)に、サービス名 `local.inksend.app`、ユーザー名をサーバーの id として保存する
- 資格情報ストアが使えないときは、Rust のメモリ上の表に入れ、アプリを閉じるまで使う。設定画面には「資格情報ストアを使えないため、アプリを閉じるまでだけ覚えます」と出す
- Rust のコマンド
  - `set_api_key(server_id, key) -> "keyring" | "memory"`: 保存先を返す
  - `delete_api_key(server_id)`、`has_api_key(server_id) -> bool`
  - `llm_chat(server_id, url, body) -> String`: `<url>/v1/chat/completions` に `body`(JSON 文字列)を POST し、`choices[0].message.content` を返す。キーがあれば `Authorization: Bearer` を付ける。タイムアウトは 120 秒。2xx 以外はステータスと本文の先頭をエラーにする
- 送る本文はフロントの純粋関数 `chatBody(model, imageDataUrl)`(`src/lib/settings.ts`)で作る: `model`、`messages`(指示文と画像の `image_url`)、`temperature: 0`。`effort` が `off` 以外なら `reasoning_effort`、`budget` があれば `reasoning_budget_tokens` を足す
- 接続テスト: 「InkSend 123」と書いたサンプル画像(`src/lib/sample.ts` でキャンバスに描いて PNG にする)を送り、返ってきた文字に「123」が入っていれば成功とする

## 段階

1. 土台: 雛形、タブ、保存と復元、テーマ、ドックの道具と線の太さ、元に戻す
2. 画像: 画像コピー、クリア、画像の貼り付け
3. 設定とモデルプロバイダー、API キー
4. 文字起こし(外部 llama.cpp、NDLOCR-Lite)
5. ペンとタブレットのボタン

## tldraw のライセンス

`tauri://localhost` は開発環境とみなされ、キーなしで動く見込み(spec 2 章)。
