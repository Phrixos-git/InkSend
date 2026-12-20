/**
 * OCR engine options and result helpers.
 *
 * An `OcrResult` is keyed by tab id: `text` is the recognized text, `engine`
 * the engine's display name and `at` the ISO time it was produced.
 */

import { SARASHINA_ID, findModel, type Settings } from './settings'

export { SARASHINA_ID }

export type OcrResult = { text: string; engine: string; at: string }

export type EngineOption = { id: string; label: string }

export const SARASHINA_LABEL = 'Sarashina Vision'

export const NO_TEXT = '文字を読み取れませんでした'

/** The error string Rust returns for a cancelled job. */
export const CANCELLED = '中止しました'

/** Engine name of a result typed in by hand. */
export const MANUAL = '手入力'

export type Stage = 'prepare' | 'send'

export const STAGE_LABEL: Record<Stage, string> = {
  prepare: '画像を準備中',
  send: 'サーバーに送信中',
}

export const isCancelled = (error: unknown): boolean => error === CANCELLED

/** `HH:MM` in local time, or '' for a broken time. */
export function formatAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The panel's meta line: engine and time, or a hint when nothing was read yet. */
export function metaLine(result: OcrResult | undefined): string {
  if (result === undefined) return 'まだ文字起こししていません'
  return `${result.engine}・${formatAt(result.at)}`
}

/** A result after hand editing: keep engine and time, or start a manual one. */
export function editResult(prev: OcrResult | undefined, text: string, now: string): OcrResult {
  return prev === undefined ? { text, engine: MANUAL, at: now } : { ...prev, text }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Engine choices: built-in engines first, then the configured server models. */
export function engineOptions(s: Settings): EngineOption[] {
  const options: EngineOption[] = [
    { id: SARASHINA_ID, label: SARASHINA_LABEL },
  ]
  for (const server of s.servers) {
    for (const model of server.models) {
      options.push({ id: model.id, label: `${model.label}（${server.name}）` })
    }
  }
  return options
}

/** Display name of an engine id; anything unknown is treated as Sarashina Vision. */
export function engineLabel(s: Settings, id: string): string {
  if (id === SARASHINA_ID) return SARASHINA_LABEL
  const found = findModel(s, id)
  return found === null ? SARASHINA_LABEL : found.model.label
}

/** Take the text out of a model reply; a blank reply counts as no text found. */
export function readReply(reply: string): { ok: true; text: string } | { ok: false; error: string } {
  const text = reply.trim()
  if (text === '') return { ok: false, error: NO_TEXT }
  return { ok: true, text }
}

/**
 * Validate saved OCR results against the surviving tab ids. Entries of
 * unknown tabs and entries that are not `{ text, engine, at }` of strings are
 * dropped; non-object input becomes an empty record.
 */
export function normalizeOcr(raw: unknown, tabIds: string[]): Record<string, OcrResult> {
  if (!isRecord(raw)) return {}

  const ids = new Set(tabIds)
  const kept: Record<string, OcrResult> = {}
  for (const [id, value] of Object.entries(raw)) {
    if (!ids.has(id) || !isRecord(value)) continue

    const { text, engine, at } = value
    if (typeof text !== 'string' || typeof engine !== 'string' || typeof at !== 'string') continue
    kept[id] = { text, engine, at }
  }
  return kept
}
