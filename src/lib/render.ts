// ドキュメントを Canvas 2D に描く(docs/architecture.md「描画」)
import { Doc, Rect, Size, WIDTH } from './board'
import { loadImage, loadedImage } from './assets'
import { encodePng } from './png'

export const INK = { light: '#1A1816', dark: '#EFE9DE' }
const EXPORT_SCALE = 2

/** 点の中点を通る 2 次ベジェ曲線で線を描く。点が 1 つなら丸を描く */
export function drawStroke(ctx: CanvasRenderingContext2D, pts: number[], size: Size) {
  const w = WIDTH[size]
  if (pts.length < 2) return
  if (pts.length === 2) {
    ctx.beginPath()
    ctx.arc(pts[0], pts[1], w / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.lineWidth = w
  ctx.beginPath()
  ctx.moveTo(pts[0], pts[1])
  for (let i = 2; i + 3 < pts.length; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2
    const my = (pts[i + 1] + pts[i + 3]) / 2
    ctx.quadraticCurveTo(pts[i], pts[i + 1], mx, my)
  }
  ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1])
  ctx.stroke()
}

/** ドキュメントを描く。`faded` の線は薄く描く(消しゴムの候補) */
export function drawDoc(ctx: CanvasRenderingContext2D, doc: Doc, color: string, faded?: Set<string>) {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.fillStyle = color
  for (const it of doc.items) {
    if (it.kind === 'image') {
      const img = loadedImage(it.name)
      if (img) ctx.drawImage(img, it.x, it.y, it.w, it.h)
      continue
    }
    ctx.globalAlpha = faded?.has(it.id) ? 0.25 : 1
    drawStroke(ctx, it.pts, it.size)
  }
  ctx.globalAlpha = 1
}

/** 矩形の範囲を透過 PNG にする。画素は CSS ピクセルの 2 倍、線はライトの色 */
export async function exportPng(doc: Doc, rect: Rect): Promise<Blob> {
  await Promise.all(
    doc.items.flatMap((it) => (it.kind === 'image' ? [loadImage(it.name).catch(() => null)] : [])),
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(rect.w * EXPORT_SCALE))
  canvas.height = Math.max(1, Math.ceil(rect.h * EXPORT_SCALE))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画像を作れませんでした')
  ctx.scale(EXPORT_SCALE, EXPORT_SCALE)
  ctx.translate(-rect.x, -rect.y)
  drawDoc(ctx, doc, INK.light)
  return encodePng(canvas)
}
