import { useRef } from "react";

/** 右下に出す文字起こしの進み具合 */
export type OcrStatusView =
  | { kind: "running"; tabName: string; engine: string; stage: string }
  | { kind: "cancelled"; tabName: string }
  | { kind: "done"; tabName: string; sec: number; away: boolean }
  | { kind: "error"; engine: string; message: string };

type Props = {
  view: OcrStatusView | null;
  onCancel: () => void;
  onGo: () => void;
  onClose: () => void;
  onRetry: () => void;
};

export function OcrStatus({ view, onCancel, onGo, onClose, onRetry }: Props) {
  // 消えるときのフェード中も、直前の中身を出しておく
  const last = useRef<OcrStatusView | null>(null);
  if (view) last.current = view;
  const v = view ?? last.current;
  if (!v) return <div className="status" role="status" />;

  const show = view ? " show" : "";
  if (v.kind === "running") {
    return (
      <div className={`status${show}`} role="status">
        <div className="row">
          <span className="title">「{v.tabName}」を文字起こし中</span>
        </div>
        <div className="sub">
          {v.engine}・{v.stage}
        </div>
        <div className="bar indet">
          <i />
        </div>
        <div className="acts">
          <button type="button" className="btn btn-small btn-secondary" onClick={onCancel}>
            中止
          </button>
        </div>
      </div>
    );
  }
  if (v.kind === "cancelled") {
    return (
      <div className={`status${show}`} role="status">
        <div className="row">
          <span className="title">中止しました</span>
        </div>
        <div className="sub">「{v.tabName}」</div>
      </div>
    );
  }
  if (v.kind === "done") {
    return (
      <div
        className={`status${show}${v.away ? " clickable" : ""}`}
        role="status"
        onClick={v.away ? onGo : undefined}
      >
        <div className="row">
          <span className="title">文字起こしが終わりました</span>
        </div>
        <div className="sub">
          「{v.tabName}」・{v.sec.toFixed(1)}秒{v.away ? "・押すとタブへ移動" : ""}
        </div>
      </div>
    );
  }
  return (
    <div className={`status error${show}`} role="alert">
      <div className="row">
        <span className="title">読み取りに失敗しました</span>
      </div>
      <div className="sub">
        {v.engine}: {v.message}
      </div>
      <div className="acts">
        <button type="button" className="btn btn-small btn-secondary" onClick={onClose}>
          閉じる
        </button>
        <button type="button" className="btn btn-small btn-primary" onClick={onRetry}>
          再試行
        </button>
      </div>
    </div>
  );
}
