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
  - 貼った画像は後の段階で `assets/` に置き、`state.json` には参照だけを持つ
- Rust のコマンド
  - `load_state() -> Option<String>`: ファイルがなければ `None`
  - `save_state(json: String)`: 一時ファイルに書いてから名前を変えて置き換える。失敗しても前の `state.json` は残る
- `state.json` の形は `{ tabs: Tab[], activeId, theme: "light" | "dark" | null, docs: { [tabId]: document } }`。`theme` が `null` なら OS の設定に従う。読み書きの変換は `src/lib/persist.ts` の純粋関数(`serialize` / `parse`)にまとめ、Vitest で確かめる。`parse` は形が合わなければ `null` を返し、`docs` にないタブは空のキャンバスとして扱う
- フロントはストアの変更を受けて 500ms まとめてから保存する。保存に失敗したら通知を出す
- 読み込んだ JSON が壊れていたら、そのファイルを `state.broken.json` に退避し、エラーを表示して空のタブ 1 つで始める

## 段階

1. 土台: 雛形、タブ、保存と復元、テーマ、ドックの道具と線の太さ、元に戻す
2. 画像: 画像コピー、クリア、画像の貼り付け
3. 設定とモデルプロバイダー、API キー
4. 文字起こし(外部 llama.cpp、NDLOCR-Lite)
5. ペンとタブレットのボタン

## tldraw のライセンス

`tauri://localhost` は開発環境とみなされ、キーなしで動く見込み(spec 2 章)。
