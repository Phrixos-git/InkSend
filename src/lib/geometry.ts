export type Rect = { x: number; y: number; w: number; h: number };

/** 画像を表示範囲の 80% に収まるよう縮小し(拡大はしない)、中央に置いた位置を返す */
export function fitCentered(w: number, h: number, view: Rect): Rect {
  const scale = w > 0 && h > 0 ? Math.min(1, (view.w * 0.8) / w, (view.h * 0.8) / h) : 1;
  const fw = w * scale;
  const fh = h * scale;
  return { x: view.x + (view.w - fw) / 2, y: view.y + (view.h - fh) / 2, w: fw, h: fh };
}
