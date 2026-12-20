import { describe, it, expect } from 'vitest'

import { parse, serialize, type Persisted } from './persist'
import { defaultSettings } from './settings'
import type { Tab } from './tabs'

const t = (id: string, name: string): Tab => ({ id, name })
const ocr = (text: string) => ({ text, engine: 'Sarashina Vision', at: '2024-01-02T03:04:05.000Z' })

const p = (overrides: Partial<Persisted> = {}): Persisted => ({
  tabs: [t('a', 'タブ 1'), t('b', 'タブ 2')],
  activeId: 'a',
  theme: 'dark',
  docs: { a: { version: 1 }, b: { version: 2 } },
  ocr: { a: ocr('読み取り結果 a'), b: ocr('読み取り結果 b') },
  settings: { ...defaultSettings(), copyBg: 'transparent' },
  ...overrides,
})

const withTheme = (theme: unknown) => JSON.stringify({ ...p(), theme })
const withDocs = (docs: unknown) => JSON.stringify({ ...p(), docs })
const withOcr = (value: unknown) => JSON.stringify({ ...p(), ocr: value })

describe('serialize', () => {
  it('writes tabs, activeId, theme and docs', () => {
    expect(JSON.parse(serialize(p()))).toEqual(p())
  })

  it('drops docs whose tab no longer exists', () => {
    const state = p({ docs: { a: { version: 1 }, gone: { version: 9 } } })
    expect(JSON.parse(serialize(state)).docs).toEqual({ a: { version: 1 } })
  })
})

describe('parse', () => {
  it('round trips a serialized state', () => {
    expect(parse(serialize(p()))).toEqual(p())
  })

  it('round trips a null theme and tabs without docs', () => {
    const original = p({ theme: null, docs: {} })
    expect(parse(serialize(original))).toEqual(original)
  })

  it('drops docs whose tab no longer exists', () => {
    expect(parse(withDocs({ a: 1, gone: 9 }))?.docs).toEqual({ a: 1 })
  })

  it('keeps doc values as-is', () => {
    const doc = { pages: { p1: { id: 'p1' } }, assets: [] }
    expect(parse(withDocs({ a: doc, b: 42 }))?.docs).toEqual({ a: doc, b: 42 })
  })

  it('returns null for invalid JSON', () => {
    expect(parse('')).toBeNull()
    expect(parse('not json')).toBeNull()
    expect(parse('{')).toBeNull()
  })

  it('returns null for JSON that is not an object', () => {
    for (const json of ['[]', '[1,2]', '42', 'null', '"text"']) expect(parse(json)).toBeNull()
  })

  it('returns null for invalid tabs', () => {
    const bad = [
      { tabs: [], activeId: 'a' },
      { tabs: 'nope', activeId: 'a' },
      { tabs: [{ id: '', name: 'x' }], activeId: 'a' },
      { tabs: [{ id: 'a' }] },
      { tabs: [t('a', 'x'), t('a', 'y')] },
      { activeId: 'a' },
    ]
    for (const raw of bad) expect(parse(JSON.stringify(raw))).toBeNull()
  })

  it('keeps light and dark themes and turns anything else into null', () => {
    expect(parse(withTheme('light'))?.theme).toBe('light')
    expect(parse(withTheme('dark'))?.theme).toBe('dark')
    expect(parse(withTheme(null))?.theme).toBeNull()
    expect(parse(withTheme('blue'))?.theme).toBeNull()
    expect(parse(withTheme(1))?.theme).toBeNull()
    expect(parse(JSON.stringify({ tabs: [t('a', 'x')], activeId: 'a' }))?.theme).toBeNull()
  })

  it('treats missing or non-object docs as an empty record', () => {
    expect(parse(JSON.stringify({ tabs: p().tabs, activeId: 'a' }))?.docs).toEqual({})
    for (const docs of [null, [1, 2], 'x']) expect(parse(withDocs(docs))?.docs).toEqual({})
  })

  it('falls back to the first tab when activeId is missing or unknown', () => {
    expect(parse(JSON.stringify({ ...p(), activeId: 'gone' }))?.activeId).toBe('a')
    expect(parse(JSON.stringify({ tabs: p().tabs }))?.activeId).toBe('a')
  })
})

describe('ocr', () => {
  it('serialize drops results of tabs that no longer exist', () => {
    const state = p({ ocr: { a: ocr('x'), gone: ocr('y') } })
    expect(JSON.parse(serialize(state)).ocr).toEqual({ a: ocr('x') })
  })

  it('parse round trips results', () => {
    expect(parse(serialize(p()))?.ocr).toEqual(p().ocr)
  })

  it('parse drops results of unknown tabs', () => {
    expect(parse(withOcr({ a: ocr('x'), gone: ocr('y') }))?.ocr).toEqual({ a: ocr('x') })
  })

  it('treats missing or broken results as empty', () => {
    const { ocr: _, ...rest } = p()
    expect(parse(JSON.stringify(rest))?.ocr).toEqual({})
    for (const value of [null, [ocr('x')], 'x']) expect(parse(withOcr(value))?.ocr).toEqual({})
    for (const entry of [null, 1, {}, { text: 'x' }, { text: 'x', engine: 'e' }]) {
      expect(parse(withOcr({ a: entry }))?.ocr).toEqual({})
    }
  })
})

describe('settings', () => {
  it('becomes defaults when missing or broken', () => {
    const { settings: _, ...rest } = p()
    expect(parse(JSON.stringify(rest))?.settings).toEqual(defaultSettings())
    expect(parse(JSON.stringify({ ...rest, settings: 'x' }))?.settings).toEqual(defaultSettings())
  })
})
