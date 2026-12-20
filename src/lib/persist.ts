/**
 * Saved-state format helpers.
 *
 * `serialize` / `parse` convert between the `state.json` shape and plain
 * objects. They never mutate their input; values inside `docs` are passed
 * through untouched and checked later by `parseDoc` (lib/board).
 */

import { normalizeOcr, type OcrResult } from './ocr'
import { normalizeSettings, type Settings } from './settings'
import { normalize, type Tab } from './tabs'

export type Theme = 'light' | 'dark' | null

export type Persisted = {
  tabs: Tab[]
  activeId: string
  theme: Theme
  docs: Record<string, unknown>
  ocr: Record<string, OcrResult>
  settings: Settings
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const keepKnown = <T>(values: Record<string, T>, tabs: Tab[]): Record<string, T> => {
  const ids = new Set(tabs.map((tab) => tab.id))
  const kept: Record<string, T> = {}
  for (const [id, value] of Object.entries(values)) {
    if (ids.has(id)) kept[id] = value
  }
  return kept
}

/** Build the JSON string for `state.json`, dropping docs and OCR results of deleted tabs. */
export function serialize(p: Persisted): string {
  return JSON.stringify({
    tabs: p.tabs,
    activeId: p.activeId,
    theme: p.theme,
    docs: keepKnown(p.docs, p.tabs),
    ocr: keepKnown(p.ocr, p.tabs),
    settings: p.settings,
  })
}

/**
 * Parse the contents of `state.json`. Returns `null` when the JSON or the
 * tab state is invalid. An unknown theme becomes `null` (follow the OS) and
 * docs of unknown tabs are dropped; missing or invalid docs become `{}`.
 * OCR results are validated the same way (see `normalizeOcr`). Settings are
 * normalized (missing or broken settings become defaults).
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

  const ocr = normalizeOcr(raw.ocr, tabsState.tabs.map((tab) => tab.id))
  const settings = normalizeSettings(raw.settings)

  return { tabs: tabsState.tabs, activeId: tabsState.activeId, theme, docs, ocr, settings }
}
