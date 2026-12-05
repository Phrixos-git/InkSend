import { describe, it, expect } from 'vitest'

import {
  editResult,
  engineLabel,
  engineOptions,
  formatAt,
  isCancelled,
  metaLine,
  normalizeOcr,
  readReply,
  CANCELLED,
  MANUAL,
  NDL_ID,
  NDL_LABEL,
  NO_TEXT,
  STAGE_LABEL,
} from './ocr'
import { defaultSettings, type Model, type Server, type Settings } from './settings'

const model = (id: string, label: string): Model => ({
  id,
  label,
  model: 'm',
  prompt: 'p',
  effort: 'off',
  budget: null,
})

const server = (id: string, name: string, models: Model[]): Server => ({
  id,
  name,
  url: 'http://localhost:1234/v1',
  models,
})

const settings = (...servers: Server[]): Settings => ({ ...defaultSettings(), servers })

describe('engineOptions', () => {
  it('lists NDLOCR-Lite first and nothing else without servers', () => {
    expect(engineOptions(defaultSettings())).toEqual([{ id: NDL_ID, label: NDL_LABEL }])
    expect(engineOptions(settings())).toEqual([{ id: 'ndl', label: 'NDLOCR-Lite' }])
  })

  it('lists every model of every server after it, labelled with the server name', () => {
    const s = settings(
      server('s1', 'LM Studio', [model('m1', 'Qwen'), model('m2', 'Paddle')]),
      server('s2', 'Ollama', [model('m3', 'Gemma')]),
    )
    expect(engineOptions(s)).toEqual([
      { id: 'ndl', label: 'NDLOCR-Lite' },
      { id: 'm1', label: 'Qwen（LM Studio）' },
      { id: 'm2', label: 'Paddle（LM Studio）' },
      { id: 'm3', label: 'Gemma（Ollama）' },
    ])
  })
})

describe('engineLabel', () => {
  const s = settings(server('s1', 'LM Studio', [model('m1', 'Qwen')]))

  it('names the ndl engine', () => {
    expect(engineLabel(s, 'ndl')).toBe(NDL_LABEL)
    expect(engineLabel(s, NDL_ID)).toBe('NDLOCR-Lite')
  })

  it('names a known model without the server name', () => {
    expect(engineLabel(s, 'm1')).toBe('Qwen')
  })

  it('falls back to NDLOCR-Lite for unknown ids', () => {
    expect(engineLabel(s, 'gone')).toBe(NDL_LABEL)
    expect(engineLabel(settings(), 'm1')).toBe('NDLOCR-Lite')
  })
})

describe('readReply', () => {
  it('trims surrounding whitespace', () => {
    expect(readReply('  メモ\n')).toEqual({ ok: true, text: 'メモ' })
    expect(readReply('ok')).toEqual({ ok: true, text: 'ok' })
  })

  it('reports the no-text error for blank or whitespace-only replies', () => {
    expect(readReply('')).toEqual({ ok: false, error: NO_TEXT })
    expect(readReply('   ')).toEqual({ ok: false, error: NO_TEXT })
    expect(readReply('\n\t ')).toEqual({ ok: false, error: '文字を読み取れませんでした' })
  })
})

describe('normalizeOcr', () => {
  const hit = { text: 'abc', engine: 'NDLOCR-Lite', at: '2024-01-02T03:04:05.000Z' }

  it('keeps the results of the given tabs', () => {
    expect(normalizeOcr({ a: hit }, ['a', 'b'])).toEqual({ a: hit })
    expect(normalizeOcr({ a: { ...hit, extra: 1 } }, ['a'])).toEqual({ a: hit })
  })

  it('drops entries of tabs that no longer exist', () => {
    expect(normalizeOcr({ a: hit, gone: hit }, ['a'])).toEqual({ a: hit })
    expect(normalizeOcr({ a: hit }, [])).toEqual({})
  })

  it('drops entries that are not text/engine/at strings', () => {
    const broken = [
      null,
      'text',
      42,
      [],
      {},
      { ...hit, text: 1 },
      { ...hit, engine: null },
      { ...hit, at: 0 },
      { text: 'abc', engine: 'NDLOCR-Lite' },
      { text: 'abc' },
    ]
    for (const value of broken) expect(normalizeOcr({ a: value }, ['a'])).toEqual({})
  })

  it('treats missing or non-object input as an empty record', () => {
    for (const raw of [undefined, null, 'x', 42, [hit]]) expect(normalizeOcr(raw, ['a'])).toEqual({})
  })
})

describe('STAGE_LABEL', () => {
  it('names each stage of a job', () => {
    expect(STAGE_LABEL).toEqual({
      prepare: '画像を準備中',
      send: 'サーバーに送信中',
      ndl: 'NDLOCR-Lite で読み取り中',
    })
  })
})

describe('isCancelled', () => {
  it('recognizes the cancel error from Rust', () => {
    expect(isCancelled(CANCELLED)).toBe(true)
    expect(isCancelled(new Error(CANCELLED))).toBe(false)
    expect(isCancelled('サーバーにつながりません')).toBe(false)
    expect(isCancelled(undefined)).toBe(false)
  })
})

describe('formatAt', () => {
  it('shows hours and minutes in local time', () => {
    const at = new Date(2026, 11, 5, 9, 7).toISOString()
    expect(formatAt(at)).toBe('09:07')
  })

  it('returns an empty string for a broken time', () => {
    expect(formatAt('not a time')).toBe('')
  })
})

describe('metaLine', () => {
  it('joins the engine and the time', () => {
    const at = new Date(2026, 11, 5, 14, 30).toISOString()
    expect(metaLine({ text: 'x', engine: 'NDLOCR-Lite', at })).toBe('NDLOCR-Lite・14:30')
  })

  it('says nothing has been read yet without a result', () => {
    expect(metaLine(undefined)).toBe('まだ文字起こししていません')
  })
})

describe('editResult', () => {
  it('replaces only the text of an existing result', () => {
    const prev = { text: 'old', engine: 'Qwen3-VL 4B', at: '2026-12-05T00:00:00.000Z' }
    expect(editResult(prev, 'new', '2026-12-06T00:00:00.000Z')).toEqual({ ...prev, text: 'new' })
  })

  it('creates a manual result when there is none', () => {
    expect(editResult(undefined, 'メモ', '2026-12-06T00:00:00.000Z')).toEqual({
      text: 'メモ',
      engine: MANUAL,
      at: '2026-12-06T00:00:00.000Z',
    })
  })
})
