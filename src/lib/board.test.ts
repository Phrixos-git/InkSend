import { describe, expect, it } from 'vitest'
import {
  Doc,
  WIDTH,
  addPoint,
  clearDoc,
  clearsImages,
  contentBounds,
  emptyHistory,
  hasContent,
  hitStrokes,
  parseDoc,
  pushHistory,
  redo,
  removeItems,
  selectionRect,
  undo,
} from './board'

const stroke = (id: string, pts: number[], size: 's' | 'm' | 'l' | 'xl' = 'm') =>
  ({ kind: 'stroke', id, size, pts }) as const
const image = (id: string, x: number, y: number, w: number, h: number) =>
  ({ kind: 'image', id, name: `${id}.png`, x, y, w, h }) as const

describe('WIDTH', () => {
  it('4段階の太さ', () => {
    expect(WIDTH).toEqual({ s: 2, m: 3.5, l: 5, xl: 10 })
  })
})

describe('addPoint', () => {
  it('点を足す', () => {
    expect(addPoint([1, 2], 3, 4)).toEqual([1, 2, 3, 4])
  })
  it('前の点と同じ位置なら足さない', () => {
    const pts = [1, 2]
    expect(addPoint(pts, 1, 2)).toBe(pts)
  })
  it('空なら最初の点になる', () => {
    expect(addPoint([], 5, 6)).toEqual([5, 6])
  })
})

describe('hitStrokes', () => {
  const doc: Doc = {
    items: [stroke('a', [0, 0, 100, 0]), stroke('b', [0, 50, 100, 50], 'xl'), image('i', 0, 0, 100, 100)],
  }
  it('太さの半分+8px 以内の線を返す', () => {
    // m: 1.75 + 8 = 9.75
    expect(hitStrokes(doc, 50, 9, 50, 9)).toEqual(['a'])
    expect(hitStrokes(doc, 50, 10, 50, 10)).toEqual([])
  })
  it('太い線は遠くからでも当たる', () => {
    // xl: 5 + 8 = 13
    expect(hitStrokes(doc, 50, 37.5, 50, 37.5)).toEqual(['b'])
  })
  it('前の位置との線分で判定する', () => {
    expect(hitStrokes(doc, 50, -20, 50, 70)).toEqual(['a', 'b'])
  })
  it('点が 1 つの線にも当たる', () => {
    const d: Doc = { items: [stroke('p', [10, 10])] }
    expect(hitStrokes(d, 15, 10, 15, 10)).toEqual(['p'])
  })
  it('画像は返さない', () => {
    expect(hitStrokes(doc, 90, 90, 90, 90)).toEqual([])
  })
})

describe('removeItems', () => {
  it('指定した id を消す', () => {
    const doc: Doc = { items: [stroke('a', [0, 0]), stroke('b', [1, 1])] }
    expect(removeItems(doc, new Set(['a'])).items.map((i) => i.id)).toEqual(['b'])
  })
})

describe('clearDoc', () => {
  const doc: Doc = { items: [stroke('a', [0, 0]), image('i', 0, 0, 10, 10)] }
  it('画像を残して線だけ消す', () => {
    expect(clearDoc(doc, false)?.items.map((i) => i.id)).toEqual(['i'])
  })
  it('全部消す', () => {
    expect(clearDoc(doc, true)?.items).toEqual([])
  })
  it('消すものがなければ null', () => {
    expect(clearDoc({ items: [image('i', 0, 0, 1, 1)] }, false)).toBeNull()
    expect(clearDoc({ items: [] }, true)).toBeNull()
  })
})

describe('clearsImages', () => {
  it('ON なら画像も消す', () => {
    expect(clearsImages({ items: [stroke('a', [0, 0]), image('i', 0, 0, 1, 1)] }, true)).toBe(true)
  })
  it('OFF で線があれば画像を残す', () => {
    expect(clearsImages({ items: [stroke('a', [0, 0]), image('i', 0, 0, 1, 1)] }, false)).toBe(false)
  })
  it('OFF でも線がなければ画像を消す', () => {
    expect(clearsImages({ items: [image('i', 0, 0, 1, 1)] }, false)).toBe(true)
  })
})

describe('履歴', () => {
  const d0: Doc = { items: [] }
  const d1: Doc = { items: [stroke('a', [0, 0])] }
  const d2: Doc = { items: [stroke('a', [0, 0]), stroke('b', [1, 1])] }
  it('元に戻してやり直す', () => {
    let h = pushHistory(emptyHistory(), d0)
    h = pushHistory(h, d1)
    const u = undo(h, d2)!
    expect(u.doc).toBe(d1)
    const u2 = undo(u.history, u.doc)!
    expect(u2.doc).toBe(d0)
    expect(undo(u2.history, u2.doc)).toBeNull()
    const r = redo(u2.history, u2.doc)!
    expect(r.doc).toBe(d1)
    const r2 = redo(r.history, r.doc)!
    expect(r2.doc).toBe(d2)
    expect(redo(r2.history, r2.doc)).toBeNull()
  })
  it('新しく変えたらやり直しの分を捨てる', () => {
    let h = pushHistory(emptyHistory(), d0)
    const u = undo(h, d1)!
    h = pushHistory(u.history, u.doc)
    expect(redo(h, d2)).toBeNull()
  })
})

describe('selectionRect', () => {
  it('どの向きにドラッグしても正の矩形にする', () => {
    expect(selectionRect(50, 60, 10, 20)).toEqual({ x: 10, y: 20, w: 40, h: 40 })
  })
  it('縦横とも 4px 未満なら null', () => {
    expect(selectionRect(0, 0, 3, 3)).toBeNull()
    expect(selectionRect(0, 0, 4, 0)).toEqual({ x: 0, y: 0, w: 4, h: 0 })
  })
})

describe('contentBounds', () => {
  it('線の太さの半分と余白を含む', () => {
    const doc: Doc = { items: [stroke('a', [10, 20, 110, 70], 's')] }
    expect(contentBounds(doc, 32)).toEqual({ x: -23, y: -13, w: 166, h: 116 })
  })
  it('画像も含む', () => {
    const doc: Doc = { items: [stroke('a', [10, 10], 's'), image('i', 100, 100, 50, 40)] }
    expect(contentBounds(doc, 0)).toEqual({ x: 9, y: 9, w: 141, h: 131 })
  })
  it('何もなければ null', () => {
    expect(contentBounds({ items: [] }, 32)).toBeNull()
  })
})

describe('hasContent', () => {
  const doc: Doc = { items: [stroke('a', [10, 10, 20, 10], 's'), image('i', 100, 100, 50, 50)] }
  it('範囲に線か画像が入っていれば true', () => {
    expect(hasContent(doc, { x: 0, y: 0, w: 15, h: 15 })).toBe(true)
    expect(hasContent(doc, { x: 140, y: 140, w: 30, h: 30 })).toBe(true)
  })
  it('入っていなければ false', () => {
    expect(hasContent(doc, { x: 40, y: 40, w: 20, h: 20 })).toBe(false)
  })
})

describe('parseDoc', () => {
  it('正しい形をそのまま読む', () => {
    const doc = { items: [stroke('a', [1, 2, 3, 4], 'l'), image('i', 1, 2, 3, 4)] }
    expect(parseDoc(doc)).toEqual(doc)
  })
  it('合わない項目は落とす', () => {
    const v = {
      items: [
        stroke('a', [1, 2]),
        { kind: 'stroke', id: 'b', size: 'huge', pts: [1, 2] },
        { kind: 'stroke', id: 'c', size: 'm', pts: [1] },
        { kind: 'stroke', id: 'd', size: 'm', pts: [] },
        { kind: 'image', id: 'e', name: 'x.png', x: 0, y: 0, w: 'a', h: 1 },
        { kind: 'shape' },
        null,
      ],
    }
    expect(parseDoc(v)?.items.map((i) => i.id)).toEqual(['a'])
  })
  it('ドキュメント自体の形が合わなければ null', () => {
    expect(parseDoc(null)).toBeNull()
    expect(parseDoc({ store: {}, schema: {} })).toBeNull()
    expect(parseDoc({ items: 'x' })).toBeNull()
  })
})
