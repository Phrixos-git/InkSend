/**
 * Pure tab-state helpers.
 *
 * Every function returns a new state (or the very same state when nothing
 * changes) and never mutates the state or the tabs it receives.
 */

export type Tab = { id: string; name: string }

export type TabsState = { tabs: Tab[]; activeId: string }

const NAME_PREFIX = 'タブ '

const clampIndex = (index: number, length: number): number => {
  if (length <= 0) return 0
  const integer = Number.isFinite(index) ? Math.trunc(index) : 0
  return Math.min(Math.max(integer, 0), length - 1)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasTab = (tabs: Tab[], id: string): boolean => tabs.some((tab) => tab.id === id)

/** Smallest `タブ n` (n >= 1) that is not already used as an exact tab name. */
export function newTabName(tabs: Tab[]): string {
  const used = new Set(tabs.map((tab) => tab.name))
  for (let n = 1; ; n += 1) {
    const candidate = `${NAME_PREFIX}${n}`
    if (!used.has(candidate)) return candidate
  }
}

/** A state holding a single active tab. */
export function createInitial(id: string): TabsState {
  return { tabs: [{ id, name: newTabName([]) }], activeId: id }
}

/** Append a new tab with an automatic name and make it active. */
export function addTab(state: TabsState, id: string): TabsState {
  return {
    tabs: [...state.tabs, { id, name: newTabName(state.tabs) }],
    activeId: id,
  }
}

/** Rename a tab; blank names and unknown ids leave the state untouched. */
export function renameTab(state: TabsState, id: string, name: string): TabsState {
  const trimmed = name.trim()
  if (trimmed === '' || !hasTab(state.tabs, id)) return state
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, name: trimmed } : tab)),
  }
}

/** Move the tab at `from` to `to`; both indexes are clamped to the tab list. */
export function moveTab(state: TabsState, from: number, to: number): TabsState {
  const length = state.tabs.length
  if (length === 0) return state

  const source = clampIndex(from, length)
  const target = clampIndex(to, length)
  const moved = state.tabs[source]
  if (!moved) return state

  const tabs = state.tabs.filter((_, i) => i !== source)
  tabs.splice(target, 0, moved)
  return { ...state, tabs }
}

/**
 * Close a tab. When the closed tab was active, its right neighbour is
 * activated, falling back to its left one. Closing the only tab starts over.
 */
export function closeTab(state: TabsState, id: string, newId: string): TabsState {
  const index = state.tabs.findIndex((tab) => tab.id === id)
  if (index === -1) return state
  if (state.tabs.length === 1) return createInitial(newId)

  const tabs = state.tabs.filter((_, i) => i !== index)
  if (state.activeId !== id) return { ...state, tabs }

  const neighbour = tabs[index] ?? tabs[index - 1]
  return { tabs, activeId: neighbour?.id ?? newId }
}

/** Activate the tab with the given id. */
export function selectTab(state: TabsState, id: string): TabsState {
  if (!hasTab(state.tabs, id)) return state
  return { ...state, activeId: id }
}

/**
 * Validate untrusted data (the saved state file) into a `TabsState`.
 * Returns `null` when the shape is invalid; an unknown `activeId` falls back
 * to the first tab.
 */
export function normalize(x: unknown): TabsState | null {
  if (!isRecord(x)) return null

  const rawTabs = x.tabs
  if (!Array.isArray(rawTabs) || rawTabs.length === 0) return null

  const tabs: Tab[] = []
  const ids = new Set<string>()
  for (const rawTab of rawTabs) {
    if (!isRecord(rawTab)) return null

    const { id, name } = rawTab
    if (typeof id !== 'string' || id === '') return null
    if (typeof name !== 'string') return null
    if (ids.has(id)) return null

    ids.add(id)
    tabs.push({ id, name })
  }

  const firstId = tabs[0]?.id ?? ''
  const activeId = typeof x.activeId === 'string' && ids.has(x.activeId) ? x.activeId : firstId
  return { tabs, activeId }
}
