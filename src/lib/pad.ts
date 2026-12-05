export type PadButton = 'ek1' | 'ek2' | 'ek3' | 'ek4' | 'sideLow' | 'sideUp'
export type PadAct =
  | 'pen'
  | 'eraser'
  | 'toggle'
  | 'select'
  | 'undo'
  | 'redo'
  | 'clear'
  | 'copy'
  | 'ocr'
  | 'width'
  | 'none'
export type PadMode = 'tap' | 'hold'
export type PadBinding = { act: PadAct; mode: PadMode }
export type Pad = Record<PadButton, PadBinding>
export type PadTool = 'pen' | 'eraser' | 'select'
export type PadSize = 's' | 'm' | 'l' | 'xl'

export const PAD_BUTTONS: readonly { id: PadButton; label: string }[] = [
  { id: 'ek1', label: 'ExpressKey 1' },
  { id: 'ek2', label: 'ExpressKey 2' },
  { id: 'ek3', label: 'ExpressKey 3' },
  { id: 'ek4', label: 'ExpressKey 4' },
  { id: 'sideLow', label: 'サイドスイッチ 下' },
  { id: 'sideUp', label: 'サイドスイッチ 上' },
]

export const PAD_ACTS: readonly { id: PadAct; label: string }[] = [
  { id: 'pen', label: 'ペン' },
  { id: 'eraser', label: '消しゴム' },
  { id: 'toggle', label: 'ペン/消しゴム切り替え' },
  { id: 'select', label: '選択' },
  { id: 'undo', label: '元に戻す' },
  { id: 'redo', label: 'やり直し' },
  { id: 'clear', label: 'クリア' },
  { id: 'copy', label: '画像をコピー' },
  { id: 'ocr', label: '文字起こし' },
  { id: 'width', label: '線の太さ切り替え' },
  { id: 'none', label: 'なし' },
]

export const PAD_MODES: readonly { id: PadMode; label: string }[] = [
  { id: 'tap', label: '押すたびに' },
  { id: 'hold', label: '押している間' },
]

const SIZES: readonly PadSize[] = ['s', 'm', 'l', 'xl']

export function defaultPad(): Pad {
  return {
    ek1: { act: 'undo', mode: 'tap' },
    ek2: { act: 'toggle', mode: 'tap' },
    ek3: { act: 'ocr', mode: 'tap' },
    ek4: { act: 'copy', mode: 'tap' },
    sideLow: { act: 'eraser', mode: 'hold' },
    sideUp: { act: 'undo', mode: 'tap' },
  }
}

const isTool = (act: PadAct): act is PadTool => act === 'pen' || act === 'eraser' || act === 'select'

/** 「押している間」を選べる操作か */
export const holdable = (act: PadAct) => isTool(act)

export function setAct(b: PadBinding, act: PadAct): PadBinding {
  return { act, mode: holdable(act) ? b.mode : 'tap' }
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x)

export function normalizePad(x: unknown): Pad {
  const pad = defaultPad()
  if (!isRecord(x)) return pad
  for (const { id } of PAD_BUTTONS) {
    const b = x[id]
    if (!isRecord(b) || !PAD_ACTS.some((a) => a.id === b.act)) continue
    const act = b.act as PadAct
    pad[id] = { act, mode: b.mode === 'hold' && holdable(act) ? 'hold' : 'tap' }
  }
  return pad
}

export const nextSize = (s: PadSize): PadSize => SIZES[(SIZES.indexOf(s) + 1) % SIZES.length]

/** 押している間モードで、ボタンごとに覚えた前の道具 */
export type Held = Partial<Record<PadButton, PadTool>>
export type PadEffect = { kind: 'tool'; tool: PadTool } | { kind: 'act'; act: PadAct }

/** ボタンの押下・解放から、することを決める */
export function padStep(
  held: Held,
  pad: Pad,
  button: PadButton,
  down: boolean,
  tool: PadTool,
): { held: Held; effect: PadEffect | null } {
  const prev = held[button]
  if (!down) {
    if (prev === undefined) return { held, effect: null }
    const { [button]: _, ...rest } = held
    return { held: rest, effect: { kind: 'tool', tool: prev } }
  }
  const b = pad[button]
  if (b.mode === 'hold' && isTool(b.act)) {
    if (prev !== undefined) return { held, effect: null }
    return { held: { ...held, [button]: tool }, effect: { kind: 'tool', tool: b.act } }
  }
  if (b.act === 'none') return { held, effect: null }
  if (isTool(b.act)) return { held, effect: { kind: 'tool', tool: b.act } }
  if (b.act === 'toggle') return { held, effect: { kind: 'tool', tool: tool === 'eraser' ? 'pen' : 'eraser' } }
  return { held, effect: { kind: 'act', act: b.act } }
}

/**
 * ペン（とマウス）のポインターイベントの見方。tldraw には主ボタン（ペン先）の操作だけを渡す。
 * `side` は主ボタン以外の押下で始まった操作の途中か、`tip` はその途中でペン先が付いているか
 */
export type PenState = { side: boolean; tip: boolean }
export type PenEvent = { type: 'down' | 'move' | 'up' | 'cancel'; button: number; buttons: number }
export type PenResult = {
  state: PenState
  /** tldraw に渡さない */
  block: boolean
  /** tldraw へ作って送るペン先の押下・解放 */
  synth: 'down' | 'up' | null
}

const TIP = 1
const IDLE: PenState = { side: false, tip: false }

export function penStep(st: PenState, e: PenEvent): PenResult {
  const pass = (state: PenState, synth: PenResult['synth'] = null): PenResult => ({ state, block: false, synth })
  switch (e.type) {
    case 'down':
      return e.button === 0 ? pass(IDLE) : { state: { side: true, tip: false }, block: true, synth: null }
    case 'move': {
      if (!st.side) return pass(st)
      const tip = (e.buttons & TIP) !== 0
      if (tip === st.tip) return pass(st)
      return pass({ side: true, tip }, tip ? 'down' : 'up')
    }
    case 'up': {
      if (!st.side) return pass(IDLE)
      if (st.tip && e.button === 0) return pass({ side: true, tip: false })
      const state = e.button === 0 ? { side: true, tip: false } : IDLE
      return { state, block: true, synth: st.tip ? 'up' : null }
    }
    case 'cancel':
      return pass(IDLE)
  }
}
