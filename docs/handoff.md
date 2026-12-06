# 引き継ぎメモ（2026-12-06 時点）

別セッションで作業を続けるためのメモです。仕様の正本は設計書で、このメモは現状と残作業だけを書きます。

## 場所

- リポジトリ: このリポジトリの最上位（Tauri v2 + React + TypeScript + tldraw 5.7.0）
- 仕様書: `docs/spec.md`（8章「機能仕様(確定)」が正本）
- 設計書: `docs/architecture.md`（構成、保存形式、画像、設定、API キー、文字起こし、段階）
- デザインの見本: `docs/design-demo.html`（HTML デモ）
- 保存先: `~/.local/share/local.inksend.app/`（`state.json`、`assets/`）

## 進め方の決まり

- ドキュメントを先に直す → テスト → 最小の実装 → 最終確認
- コミットは `git -c user.name=inksend -c user.email=inksend@localhost commit ...`
- 確認コマンド: `pnpm test`、`pnpm exec tsc --noEmit`、`pnpm build`、`src-tauri` で `cargo test`
- 起動: `pnpm tauri dev`（バックグラウンドで起動する。止めるときは PID で kill。`pkill -f "pnpm tauri dev"` は自分のシェルまで落とすので使わない）
- multi-agent-coder に任せるときは、要件に「指定したファイルだけを変える」「pnpm install と cargo を実行しない」と書く。cargo を走らせると `src-tauri/gen/schemas` などが差分に入り、パッチが切れる
- コードの書き方: `src/lib` はシングルクォート・セミコロンなし、`.tsx` はダブルクォート・セミコロンあり

## 終わった段階

| 段階 | 内容 | 主なコミット |
|---|---|---|
| 1 土台 | タブ（追加・名前変更・並べ替え・閉じる）、タブごとの tldraw キャンバス、自動保存と復元、テーマ、ドック、ショートカット | ee2e05d |
| 2 画像 | 貼り付け・ドロップ・「画像を追加」、消しゴムで消えない画像、「画像も消す」、PNG コピー（`wl-copy`） | 423d469, 44dce50, 78756ac |
| 3 設定 | 設定シート（画像の背景、NDLOCR-Lite の起動のしかた、モデルプロバイダー、接続テスト）、API キーを OS の資格情報ストアへ（使えなければメモリ） | b317e4d, b278c35 |
| 4 文字起こし | OCR パネル、状態表示、外部モデルと NDLOCR-Lite での文字起こし、テキストのコピー | 94f83ce |
| 5 タブレット | ExpressKey とサイドスイッチの割り当て、設定シートの「ペンとタブレット」、udev ルールの案内、タブレットの範囲をウィンドウに合わせる | 7e1a3c3, fdba097, e92db73 |

段階 1〜5 は、利用者が実機で確認済みです。

## 段階 4（文字起こし）の現状

実装は済み。利用者が実機で、パネルの表示、外部モデルと NDLOCR-Lite での読み取り、テキストのコピー、状態表示（中止・移動・再試行）、OCR オフ・モデル変更・タブを閉じたときの中止を確認済み。再起動後にタブごとの結果が残ることも確認済み。

- フロントエンド: `src/components/OcrPanel.tsx`（右の 340px パネル）、`src/components/OcrStatus.tsx`（右下の状態表示）、`src/lib/ocr.ts`（文言・段階名・メタ行・手入力の扱い）、`src/App.tsx`（ジョブ番号で古い結果を捨てる、OCR オフ・モデル変更・タブを閉じたときの中止、結果の保存）
- Rust: `src-tauri/src/ocr.rs`（実行中のジョブを 1 つだけ持つ、`cancel_ocr`、NDLOCR-Lite のワーカー管理）、コマンド `ocr_llm`、`ocr_ndl`（PNG を生のボディで送り、常駐はヘッダー `x-resident: 1`）、`cancel_ocr`、`stop_ndl`、`copy_text`。アプリ終了時にジョブとワーカーを止める
- NDLOCR-Lite: 利用者の判断で「初回ダウンロード」方式。`src-tauri/ndl/`（`worker.py`、ndlocr-lite 2.0.0 を固定した `pyproject.toml`、`uv.lock`）を Tauri のリソースに同梱し、`uv run` で動かす。依存は `<データ>/ndl-venv`、モデル（約 157MB）は `~/.cache/ndlocr-lite/models/v2` に初回に入る。ワーカーの標準エラーは `<データ>/ndl.log`。uv が要る
- 実画像での確認: `INKSEND_NDL_IMAGE=<png> cargo test -- --ignored` で常駐・毎回起動とも読めることを確かめた
- 後回しにした点（Linux では影響が小さいと判断）: ジョブ実行中にアプリを終了したときの孤児プロセス、常駐ワーカーの生存確認の競合
- モデルも同梱する方式は、配布物を作る段階で考える

## 段階 5（タブレット）

実装は済み（7e1a3c3、fdba097、e92db73）。仕様は `docs/spec.md` 8.6、設計は `docs/architecture.md` の「ペンとタブレットのボタン」。

- 割り当て: `src/lib/pad.ts`（型、既定値、補正、`padStep`、`penStep`）、`settings.pad`。設定シートの「ペンとタブレット」で 6 つのボタンの「操作」と「動き方」を選び、状態（使える / 見つからない / udev ルールが要る）を出す
- ExpressKey とサイドスイッチ: `src-tauri/src/pad.rs` がパッドとペンの evdev を 1 スレッドずつで読む。WebKitGTK はペンを `pointerType: "mouse"` として渡し、上のスイッチを届けないため（実機で確認）。フロントは主ボタン以外の押下を tldraw に渡さない（`penStep`）
- タブレットの範囲: `src-tauri/src/tablet.rs`。Hyprland のとき、InkSend にフォーカスがある間だけ、制御ソケット経由の Lua `hl.device` でタブレットをウィンドウに対応させる（縦横比はタブレット面を中央で切り出して合わせる）。設定 `fitTablet`（既定オン）、コマンド `fit_tablet`
- クリアした線が画面に残る件は WebKitGTK の DMA-BUF 描画が原因。`main.rs` で `WEBKIT_DISABLE_DMABUF_RENDERER=1` を既定にした
- この環境のタブレットは Intuos M（product `0375`）。udev ルールは利用者が入れ済み
- 利用者の確認済み: 設定の表示と保存、ExpressKey、サイドスイッチ（下=消しゴム、上=元に戻す）、通常の描画、クリア後の表示（環境変数なしで起動しても線が残らない）、タブレットの範囲（ウィンドウへの対応、大きさや位置を変えたときの追従、フォーカスを外したときと設定オフで画面全体に戻ること）

## 実機で確かめること（spec 8.8）

- Linux で描いて貼り付けるまでの流れ
- 同梱の NDLOCR-Lite が設定なしで動くか
- 日本語の手書きの読み取り精度と待ち時間、effort の違い
