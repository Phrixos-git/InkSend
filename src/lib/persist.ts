/**
 * Saved-state format helpers.
 *
 * `serialize` / `parse` convert between the `state.json` shape and plain
 * objects. They never mutate their input; values inside `docs` are opaque
 * tldraw documents and are passed through untouched.
 */

import { normalizeSettings, type Settings } from './settings'
import { normalize, type Tab } from './tabs'

export type Theme = 'light' | 'dark' | null

export type Persisted = {
  tabs: Tab[]
  activeId: string
  theme: Theme
  docs: Record<string, unknown>
  settings: Settings
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const keepKnown = (docs: Record<string, unknown>, tabs: Tab[]): Record<string, unknown> => {
  const ids = new Set(tabs.map((tab) => tab.id))
  const kept: Record<string, unknown> = {}
  for (const [id, doc] of Object.entries(docs)) {
    if (ids.has(id)) kept[id] = doc
  }
  return kept
}

/** Build the JSON string for `state.json`, dropping docs of deleted tabs. */
export function serialize(p: Persisted): string {
  return JSON.stringify({
    tabs: p.tabs,
    activeId: p.activeId,
    theme: p.theme,
    docs: keepKnown(p.docs, p.tabs),
    settings: p.settings,
  })
}

/**
 * Parse the contents of `state.json`. Returns `null` when the JSON or the
 * tab state is invalid. An unknown theme becomes `null` (follow the OS) and
 * docs of unknown tabs are dropped; missing or invalid docs become `{}`.
 * Settings are normalized (missing or broken settings become defaults).
 */
export function parse(json: string): Persisted | null {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null

  const tabsState = normalize({ tabs: raw.tabs, activeId: raw.activeId })
  if (tabsState === null) return null

  const theme = raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : null
  const docs = isRecord(raw.docs) ? keepKnown(raw.docs, tabsState.tabs) : {}

  const settings = normalizeSettings(raw.settings)

  return { tabs: tabsState.tabs, activeId: tabsState.activeId, theme, docs, settings }
}
