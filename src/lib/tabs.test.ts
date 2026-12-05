import { describe, expect, it } from 'vitest'

import {
  addTab,
  closeTab,
  createInitial,
  moveTab,
  newTabName,
  normalize,
  renameTab,
  selectTab,
  type Tab,
  type TabsState,
} from './tabs'

const t = (id: string, name: string): Tab => ({ id, name })
const s = (tabs: Tab[], activeId: string): TabsState => ({ tabs, activeId })
const ids = (state: TabsState): string[] => state.tabs.map((tab) => tab.id)
const snapshot = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('newTabName', () => {
  it('returns タブ 1 for an empty list', () => {
    expect(newTabName([])).toBe('タブ 1')
  })

  it('returns the next number after a single default name', () => {
    expect(newTabName([t('a', 'タブ 1')])).toBe('タブ 2')
    expect(newTabName([t('a', 'タブ 1'), t('b', 'タブ 2')])).toBe('タブ 3')
  })

  it('fills the smallest unused number', () => {
    expect(newTabName([t('a', 'タブ 1'), t('b', 'タブ 3')])).toBe('タブ 2')
    expect(newTabName([t('a', 'タブ 5')])).toBe('タブ 1')
  })

  it('compares names exactly, not by prefix or trimmed value', () => {
    expect(newTabName([t('a', 'タブ 1 '), t('b', 'タブ2')])).toBe('タブ 1')
    expect(newTabName([t('a', 'タブ 100'), t('b', 'カスタム')])).toBe('タブ 1')
    expect(newTabName([t('a', 'タブ 1'), t('b', 'タブ 12')])).toBe('タブ 2')
  })
})

describe('createInitial', () => {
  it('creates a single active tab with a fresh tab object', () => {
    const first = createInitial('doc-1')
    expect(first).toEqual({ tabs: [{ id: 'doc-1', name: 'タブ 1' }], activeId: 'doc-1' })
    expect(createInitial('doc-2').tabs[0]).not.toBe(first.tabs[0])
  })
})

describe('addTab', () => {
  it('appends a new tab and makes it active', () => {
    expect(addTab(createInitial('doc-1'), 'doc-2')).toEqual({
      tabs: [t('doc-1', 'タブ 1'), t('doc-2', 'タブ 2')],
      activeId: 'doc-2',
    })
  })

  it('names the new tab with the smallest unused number', () => {
    const state = s([t('a', 'タブ 2'), t('b', 'カスタム')], 'a')
    expect(addTab(state, 'c').tabs[2]).toEqual(t('c', 'タブ 1'))
  })

  it('keeps existing tabs and does not mutate the input', () => {
    const state = s([t('a', 'タブ 1'), t('b', 'タブ 2')], 'a')
    const before = snapshot(state)
    const next = addTab(state, 'c')
    expect(next.tabs.slice(0, 2)).toEqual(state.tabs)
    expect(state).toEqual(before)
  })
})

describe('renameTab', () => {
  it('trims the new name and keeps order and active tab', () => {
    const state = s([t('a', 'タブ 1'), t('b', 'タブ 2')], 'b')
    const next = renameTab(state, 'a', '  議事録  ')
    expect(next.tabs[0]).toEqual(t('a', '議事録'))
    expect(ids(next)).toEqual(['a', 'b'])
    expect(next.activeId).toBe('b')
  })

  it('returns the state unchanged for a blank name or an unknown id', () => {
    const state = s([t('a', 'タブ 1')], 'a')
    expect(renameTab(state, 'a', '   ')).toEqual(state)
    expect(renameTab(state, 'zzz', 'メモ')).toEqual(state)
  })

  it('does not mutate the input', () => {
    const state = s([t('a', 'タブ 1'), t('b', 'タブ 2')], 'a')
    const before = snapshot(state)
    renameTab(state, 'b', 'メモ')
    expect(state).toEqual(before)
  })
})

describe('moveTab', () => {
  it('moves a tab forwards', () => {
    expect(ids(moveTab(s([t('a', '1'), t('b', '2'), t('c', '3')], 'a'), 0, 2))).toEqual(['b', 'c', 'a'])
  })

  it('moves a tab backwards', () => {
    expect(ids(moveTab(s([t('a', '1'), t('b', '2'), t('c', '3')], 'c'), 2, 0))).toEqual(['c', 'a', 'b'])
  })

  it('is a no-op when both indexes are equal', () => {
    const state = s([t('a', '1'), t('b', '2')], 'b')
    expect(moveTab(state, 1, 1)).toEqual(state)
  })

  it('clamps indexes to the tab list', () => {
    const state = s([t('a', '1'), t('b', '2'), t('c', '3')], 'b')
    expect(ids(moveTab(state, -5, -9))).toEqual(['a', 'b', 'c'])
    expect(ids(moveTab(state, 99, 99))).toEqual(['a', 'b', 'c'])
    expect(ids(moveTab(state, 0, 99))).toEqual(['b', 'c', 'a'])
  })

  it('keeps the active id and does not mutate the input', () => {
    const state = s([t('a', '1'), t('b', '2'), t('c', '3')], 'c')
    const before = snapshot(state)
    expect(moveTab(state, 2, 0).activeId).toBe('c')
    expect(state).toEqual(before)
  })
})

describe('closeTab', () => {
  it('activates the right neighbour of the closed active tab', () => {
    expect(closeTab(s([t('a', '1'), t('b', '2'), t('c', '3')], 'b'), 'b', 'new')).toEqual({
      tabs: [t('a', '1'), t('c', '3')],
      activeId: 'c',
    })
  })

  it('activates the left neighbour when there is no right one', () => {
    expect(closeTab(s([t('a', '1'), t('b', '2'), t('c', '3')], 'c'), 'c', 'new')).toEqual({
      tabs: [t('a', '1'), t('b', '2')],
      activeId: 'b',
    })
  })

  it('keeps the active tab when closing another one', () => {
    const state = s([t('a', '1'), t('b', '2'), t('c', '3')], 'a')
    expect(closeTab(state, 'c', 'new')).toEqual({ tabs: [t('a', '1'), t('b', '2')], activeId: 'a' })
    expect(closeTab(state, 'b', 'new')).toEqual({ tabs: [t('a', '1'), t('c', '3')], activeId: 'a' })
  })

  it('returns a fresh initial state when closing the only tab', () => {
    expect(closeTab(createInitial('doc-1'), 'doc-1', 'doc-9')).toEqual(createInitial('doc-9'))
  })

  it('returns the state unchanged for an unknown id and never mutates', () => {
    const state = s([t('a', '1'), t('b', '2')], 'a')
    const before = snapshot(state)
    expect(closeTab(state, 'zzz', 'new')).toEqual(state)
    closeTab(state, 'b', 'new')
    expect(state).toEqual(before)
  })
})

describe('selectTab', () => {
  it('activates the given tab without mutating the input', () => {
    const state = s([t('a', '1'), t('b', '2')], 'a')
    const before = snapshot(state)
    expect(selectTab(state, 'b')).toEqual({ tabs: [t('a', '1'), t('b', '2')], activeId: 'b' })
    expect(state).toEqual(before)
  })

  it('returns the state unchanged for an unknown id', () => {
    const state = s([t('a', '1'), t('b', '2')], 'a')
    expect(selectTab(state, 'zzz')).toEqual(state)
  })
})

describe('normalize', () => {
  it('accepts a valid state', () => {
    const input = { tabs: [t('a', 'タブ 1'), t('b', 'タブ 2')], activeId: 'b' }
    expect(normalize(input)).toEqual(input)
  })

  it('falls back to the first tab for an unknown or invalid activeId', () => {
    const tabs = [t('a', 'タブ 1'), t('b', 'タブ 2')]
    expect(normalize({ tabs, activeId: 'zzz' })?.activeId).toBe('a')
    expect(normalize({ tabs })?.activeId).toBe('a')
    expect(normalize({ tabs, activeId: 42 })?.activeId).toBe('a')
  })

  it('copies the tabs and keeps only id and name', () => {
    const input = { tabs: [{ id: 'a', name: 'タブ 1', extra: true }], activeId: 'a' }
    const result = normalize(input)
    expect(result?.tabs[0]).toEqual({ id: 'a', name: 'タブ 1' })
    expect(result).not.toBe(input)
    expect(result?.tabs).not.toBe(input.tabs)
    expect(result?.tabs[0]).not.toBe(input.tabs[0])
  })

  it('rejects non-objects', () => {
    expect(normalize(null)).toBeNull()
    expect(normalize(undefined)).toBeNull()
    expect(normalize('tabs')).toBeNull()
    expect(normalize([])).toBeNull()
  })

  it('rejects a missing, non-array or empty tabs field', () => {
    expect(normalize({ activeId: 'a' })).toBeNull()
    expect(normalize({ tabs: 'a' })).toBeNull()
    expect(normalize({ tabs: {} })).toBeNull()
    expect(normalize({ tabs: [], activeId: 'a' })).toBeNull()
  })

  it('rejects malformed tab entries and duplicated ids without mutating', () => {
    for (const tabs of [[null], [{ id: 'a' }], [{ id: '', name: 'x' }], [{ id: 1, name: 'x' }], [{ id: 'a', name: 2 }]]) {
      expect(normalize({ tabs })).toBeNull()
    }
    expect(normalize({ tabs: [t('a', '1'), t('a', '2')], activeId: 'a' })).toBeNull()

    const input = { tabs: [t('a', 'タブ 1')], activeId: 'a' }
    const before = snapshot(input)
    normalize(input)
    expect(input).toEqual(before)
  })
})
