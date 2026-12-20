// キャンバスのドキュメントと、画面に依らない処理(docs/architecture.md「描画」)

export type Size = 's' | 'm' | 'l' | 'xl'
export type Stroke = { kind: 'stroke'; id: string; size: Size; pts: number[] }
export type ImageItem = { kind: 'image'; id: string; name: string; x: number; y: number; w: number; h: number }
export type Item = Stroke | ImageItem
export type Doc = { items: Item[] }
export type Rect = { x: number; y: number; w: number; h: number }
export type History = { past: Doc[]; future: Doc[] }

export const WIDTH: Record<Size, number> = { s: 2, m: 3.5, l: 5, xl: 10 }
const ERASE_MARGIN = 8
const MIN_SELECTION = 4

export const emptyDoc = (): Doc => ({ items: [] })

export function addPoint(pts: number[], x: number, y: number): number[] {
  const n = pts.length
  if (n >= 2 && pts[n - 2] === x && pts[n - 1] === y) return pts
  return [...pts, x, y]
}

// 点 (px, py) と線分 (ax, ay)-(bx, by) の距離の 2 乗
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
  const cx = ax + t * dx - px
  const cy = ay + t * dy - py
  return cx * cx + cy * cy
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

// 2 つの線分の距離の 2 乗
function segSegDist2(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): number {
  const d1 = cross(ax, ay, bx, by, cx, cy)
  const d2 = cross(ax, ay, bx, by, dx, dy)
  const d3 = cross(cx, cy, dx, dy, ax, ay)
  const d4 = cross(cx, cy, dx, dy, bx, by)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0
  return Math.min(
    segDist2(ax, ay, cx, cy, dx, dy),
    segDist2(bx, by, cx, cy, dx, dy),
    segDist2(cx, cy, ax, ay, bx, by),
    segDist2(dx, dy, ax, ay, bx, by),
  )
}

// 消しゴムの線分 (x0, y0)-(x1, y1) から「太さの半分 + 8px」以内にある線の id
export function hitStrokes(doc: Doc, x0: number, y0: number, x1: number, y1: number): string[] {
  const hits: string[] = []
  for (const it of doc.items) {
    if (it.kind !== 'stroke') continue
    const r = WIDTH[it.size] / 2 + ERASE_MARGIN
    const p = it.pts
    let hit = false
    if (p.length === 2) {
      hit = segDist2(p[0], p[1], x0, y0, x1, y1) <= r * r
    } else {
      for (let i = 0; i + 3 < p.length && !hit; i += 2) {
        hit = segSegDist2(p[i], p[i + 1], p[i + 2], p[i + 3], x0, y0, x1, y1) <= r * r
      }
    }
    if (hit) hits.push(it.id)
  }
  return hits
}

export function removeItems(doc: Doc, ids: Set<string>): Doc {
  return { items: doc.items.filter((it) => !ids.has(it.id)) }
}

// 消すものがなければ null
export function clearDoc(doc: Doc, withImages: boolean): Doc | null {
  const items = withImages ? [] : doc.items.filter((it) => it.kind === 'image')
  return items.length === doc.items.length ? null : { items }
}

// クリアで画像も消すか。「画像も消す」が OFF でも、線がなく画像だけなら消す
export function clearsImages(doc: Doc, withImages: boolean): boolean {
  return withImages || !doc.items.some((it) => it.kind === 'stroke')
}

export const emptyHistory = (): History => ({ past: [], future: [] })

// 変える前のドキュメントを積み、やり直しの分を捨てる
export function pushHistory(h: History, before: Doc): History {
  return { past: [...h.past, before], future: [] }
}

export function undo(h: History, current: Doc): { history: History; doc: Doc } | null {
  if (h.past.length === 0) return null
  return {
    doc: h.past[h.past.length - 1],
    history: { past: h.past.slice(0, -1), future: [current, ...h.future] },
  }
}

export function redo(h: History, current: Doc): { history: History; doc: Doc } | null {
  if (h.future.length === 0) return null
  return {
    doc: h.future[0],
    history: { past: [...h.past, current], future: h.future.slice(1) },
  }
}

// 縦横とも 4px 未満なら選択を外す(null)
export function selectionRect(x0: number, y0: number, x1: number, y1: number): Rect | null {
  const w = Math.abs(x1 - x0)
  const h = Math.abs(y1 - y0)
  if (w < MIN_SELECTION && h < MIN_SELECTION) return null
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w, h }
}

function itemBox(it: Item): Rect {
  if (it.kind === 'image') return { x: it.x, y: it.y, w: it.w, h: it.h }
  const half = WIDTH[it.size] / 2
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i + 1 < it.pts.length; i += 2) {
    minX = Math.min(minX, it.pts[i])
    maxX = Math.max(maxX, it.pts[i])
    minY = Math.min(minY, it.pts[i + 1])
    maxY = Math.max(maxY, it.pts[i + 1])
  }
  return { x: minX - half, y: minY - half, w: maxX - minX + half * 2, h: maxY - minY + half * 2 }
}

// 全部の線と画像を囲む矩形に余白を足す。何もなければ null
export function contentBounds(doc: Doc, pad: number): Rect | null {
  if (doc.items.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const it of doc.items) {
    const b = itemBox(it)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.w)
    maxY = Math.max(maxY, b.y + b.h)
  }
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

// 範囲に入る線か画像があるか
export function hasContent(doc: Doc, rect: Rect): boolean {
  return doc.items.some((it) => overlaps(itemBox(it), rect))
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string' && v !== ''
const SIZES = new Set<unknown>(['s', 'm', 'l', 'xl'])

function parseItem(v: unknown): Item | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (o.kind === 'stroke') {
    const pts = o.pts
    if (!isStr(o.id) || !SIZES.has(o.size)) return null
    if (!Array.isArray(pts) || pts.length < 2 || pts.length % 2 !== 0 || !pts.every(isNum)) return null
    return { kind: 'stroke', id: o.id, size: o.size as Size, pts: [...pts] }
  }
  if (o.kind === 'image') {
    if (!isStr(o.id) || !isStr(o.name) || ![o.x, o.y, o.w, o.h].every(isNum)) return null
    return {
      kind: 'image', id: o.id, name: o.name,
      x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number,
    }
  }
  return null
}

// 合わない項目は落とす。ドキュメント自体の形が合わなければ null
export function parseDoc(v: unknown): Doc | null {
  if (typeof v !== 'object' || v === null) return null
  const items = (v as Record<string, unknown>).items
  if (!Array.isArray(items)) return null
  return { items: items.map(parseItem).filter((it): it is Item => it !== null) }
}
