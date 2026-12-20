import { EngineOption, OcrResult, SARASHINA_ID, metaLine } from "../lib/ocr";

type Props = {
  tabName: string;
  result: OcrResult | undefined;
  options: EngineOption[];
  engine: string;
  onEngine: (id: string) => void;
  onEdit: (text: string) => void;
  onClear: () => void;
  onCopy: () => void;
};

/** 文字起こしの結果パネル（文字起こしが ON のときだけ出す） */
export function OcrPanel({ tabName, result, options, engine, onEngine, onEdit, onClear, onCopy }: Props) {
  const sarashina = engine === SARASHINA_ID;
  return (
    <aside className="ocr" aria-label="読み取ったテキスト">
      <div className="ocr-head">
        <h2>
          読み取ったテキスト<span>{tabName}</span>
        </h2>
        <p className="meta">{metaLine(result)}</p>
      </div>
      <div className="ocr-body">
        <div className="engine">
          <label htmlFor="ocr-engine">使うモデル</label>
          <select id="ocr-engine" value={engine} aria-describedby={sarashina ? "ocr-send-note" : undefined} onChange={(e) => onEngine(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          {sarashina && <p id="ocr-send-note" className="meta">文字起こしを実行すると画像を Sarashina に送信します。</p>}
        </div>
        <textarea
          value={result?.text ?? ""}
          onChange={(e) => onEdit(e.target.value)}
          placeholder="「文字起こし」を押すと、選択範囲（未選択ならキャンバス全体）の文字がここに入ります。直してからコピーできます。"
          aria-label="読み取ったテキスト"
        />
        <div className="ocr-actions">
          <button type="button" className="link-btn" onClick={onClear} disabled={!result}>
            結果を消す
          </button>
          <span className="spacer" />
          <button type="button" className="btn btn-primary" onClick={onCopy}>
            テキストをコピー
          </button>
        </div>
      </div>
    </aside>
  );
}
