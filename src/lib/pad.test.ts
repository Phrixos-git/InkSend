import { describe, expect, it } from 'vitest'
import {
  PAD_BUTTONS,
  defaultPad,
  holdable,
  nextSize,
  normalizePad,
  padStep,
  penStep,
  setAct,
  type PenState,
} from './pad'

describe('defaultPad', () => {
  it('follows spec 8.6', () => {
    expect(defaultPad()).toEqual({
      ek1: { act: 'undo', mode: 'tap' },
      ek2: { act: 'toggle', mode: 'tap' },
      ek3: { act: 'ocr', mode: 'tap' },
      ek4: { act: 'copy', mode: 'tap' },
      sideLow: { act: 'eraser', mode: 'hold' },
      sideUp: { act: 'undo', mode: 'tap' },
    })
  })

  it('lists six buttons with labels', () => {
    expect(PAD_BUTTONS.map((b) => b.id)).toEqual(['ek1', 'ek2', 'ek3', 'ek4', 'sideLow', 'sideUp'])
    expect(PAD_BUTTONS[4].label).toBe('サイドスイッチ 下')
  })
})

describe('holdable and setAct', () => {
  it('allows hold only for tools', () => {
    expect(holdable('pen')).toBe(true)
    expect(holdable('eraser')).toBe(true)
    expect(holdable('select')).toBe(true)
    expect(holdable('undo')).toBe(false)
    expect(holdable('toggle')).toBe(false)
  })

  it('forces tap when the act cannot hold', () => {
    expect(setAct({ act: 'eraser', mode: 'hold' }, 'undo')).toEqual({ act: 'undo', mode: 'tap' })
    expect(setAct({ act: 'eraser', mode: 'hold' }, 'select')).toEqual({ act: 'select', mode: 'hold' })
  })
})

describe('normalizePad', () => {
  it('returns defaults for junk', () => {
    expect(normalizePad(undefined)).toEqual(defaultPad())
    expect(normalizePad('x')).toEqual(defaultPad())
  })

  it('keeps valid bindings and fixes bad ones per button', () => {
    const p = normalizePad({
      ek1: { act: 'redo', mode: 'tap' },
      ek2: { act: 'nope', mode: 'tap' },
      ek3: { act: 'copy', mode: 'hold' },
      sideUp: { act: 'select', mode: 'hold' },
    })
    expect(p.ek1).toEqual({ act: 'redo', mode: 'tap' })
    expect(p.ek2).toEqual(defaultPad().ek2)
    expect(p.ek3).toEqual({ act: 'copy', mode: 'tap' })
    expect(p.ek4).toEqual(defaultPad().ek4)
    expect(p.sideUp).toEqual({ act: 'select', mode: 'hold' })
  })
})

describe('nextSize', () => {
  it('cycles S M L XL', () => {
    expect(nextSize('s')).toBe('m')
    expect(nextSize('l')).toBe('xl')
    expect(nextSize('xl')).toBe('s')
  })
})

describe('padStep', () => {
  const pad = defaultPad()

  it('runs a tap act on press only', () => {
    expect(padStep({}, pad, 'ek1', true, 'pen')).toEqual({ held: {}, effect: { kind: 'act', act: 'undo' } })
    expect(padStep({}, pad, 'ek1', false, 'pen')).toEqual({ held: {}, effect: null })
  })

  it('switches tools on tap', () => {
    const p = { ...pad, ek1: { act: 'select', mode: 'tap' } } as const
    expect(padStep({}, p, 'ek1', true, 'pen').effect).toEqual({ kind: 'tool', tool: 'select' })
  })

  it('toggles between pen and eraser', () => {
    expect(padStep({}, pad, 'ek2', true, 'pen').effect).toEqual({ kind: 'tool', tool: 'eraser' })
    expect(padStep({}, pad, 'ek2', true, 'eraser').effect).toEqual({ kind: 'tool', tool: 'pen' })
    expect(padStep({}, pad, 'ek2', true, 'select').effect).toEqual({ kind: 'tool', tool: 'eraser' })
  })

  it('does nothing for none', () => {
    const p = { ...pad, ek1: { act: 'none', mode: 'tap' } } as const
    expect(padStep({}, p, 'ek1', true, 'pen').effect).toBeNull()
  })

  it('holds a tool and returns to the previous one', () => {
    const down = padStep({}, pad, 'sideLow', true, 'select')
    expect(down).toEqual({ held: { sideLow: 'select' }, effect: { kind: 'tool', tool: 'eraser' } })
    const again = padStep(down.held, pad, 'sideLow', true, 'eraser')
    expect(again).toEqual({ held: { sideLow: 'select' }, effect: null })
    expect(padStep(down.held, pad, 'sideLow', false, 'eraser')).toEqual({
      held: {},
      effect: { kind: 'tool', tool: 'select' },
    })
  })

  it('returns to the previous tool even if the binding changed while held', () => {
    const down = padStep({}, pad, 'sideLow', true, 'pen')
    const changed = { ...pad, sideLow: { act: 'undo', mode: 'tap' } } as const
    expect(padStep(down.held, changed, 'sideLow', false, 'eraser')).toEqual({
      held: {},
      effect: { kind: 'tool', tool: 'pen' },
    })
  })

  it('ignores a release without a held press', () => {
    expect(padStep({}, pad, 'sideLow', false, 'pen')).toEqual({ held: {}, effect: null })
  })
})

describe('penStep', () => {
  const start: PenState = { side: false, tip: false }
  const ev = (type: 'down' | 'move' | 'up' | 'cancel', button: number, buttons: number) => ({ type, button, buttons })

  it('passes a plain stroke with the tip', () => {
    let r = penStep(start, ev('down', 0, 1))
    expect(r).toEqual({ state: start, block: false, synth: null })
    r = penStep(r.state, ev('move', -1, 1))
    expect(r).toEqual({ state: start, block: false, synth: null })
    r = penStep(r.state, ev('up', 0, 0))
    expect(r).toEqual({ state: start, block: false, synth: null })
  })

  it('blocks presses of other buttons, also from a mouse', () => {
    let r = penStep(start, ev('down', 1, 4))
    expect(r).toEqual({ state: { side: true, tip: false }, block: true, synth: null })
    r = penStep(r.state, ev('up', 1, 0))
    expect(r).toEqual({ state: start, block: true, synth: null })
    r = penStep(start, ev('down', 2, 2))
    expect(r.block).toBe(true)
  })

  it('follows what WebKitGTK sends for a tip stroke with the side switch held', () => {
    let r = penStep(start, ev('down', 1, 4))
    r = penStep(r.state, ev('move', -1, 0))
    expect(r).toEqual({ state: { side: true, tip: false }, block: false, synth: null })
    r = penStep(r.state, ev('move', 0, 1))
    expect(r).toEqual({ state: { side: true, tip: true }, block: false, synth: 'down' })
    r = penStep(r.state, ev('move', -1, 1))
    expect(r.synth).toBeNull()
    r = penStep(r.state, ev('up', 0, 0))
    expect(r).toEqual({ state: { side: true, tip: false }, block: false, synth: null })
    r = penStep(r.state, ev('up', 1, 0))
    expect(r).toEqual({ state: start, block: true, synth: null })
  })

  it('synthesizes the tip release when it shows up in a move', () => {
    let r = penStep(start, ev('down', 1, 4))
    r = penStep(r.state, ev('move', 0, 5))
    expect(r.synth).toBe('down')
    r = penStep(r.state, ev('move', 0, 4))
    expect(r).toEqual({ state: { side: true, tip: false }, block: false, synth: 'up' })
  })

  it('synthesizes the tip release when the side switch ends the session first', () => {
    let r = penStep(start, ev('down', 1, 4))
    r = penStep(r.state, ev('move', 0, 5))
    r = penStep(r.state, ev('up', 1, 0))
    expect(r).toEqual({ state: start, block: true, synth: 'up' })
  })

  it('ignores other buttons during a tip stroke', () => {
    let r = penStep(start, ev('down', 0, 1))
    r = penStep(r.state, ev('move', 1, 5))
    expect(r).toEqual({ state: start, block: false, synth: null })
  })

  it('resets on cancel and on the next press', () => {
    let r = penStep(start, ev('down', 1, 4))
    r = penStep(r.state, ev('cancel', -1, 0))
    expect(r).toEqual({ state: start, block: false, synth: null })
    r = penStep({ side: true, tip: true }, ev('down', 0, 1))
    expect(r).toEqual({ state: start, block: false, synth: null })
  })
})
