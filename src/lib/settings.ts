import { type Pad, defaultPad, normalizePad } from './pad'

export type Bg = 'white' | 'transparent'
export type NdlMode = 'oneshot' | 'resident'
export type Effort = 'off' | 'none' | 'low' | 'medium' | 'high'

export type Model = {
  id: string
  label: string
  model: string
  prompt: string
  effort: Effort
  budget: number | null
}

export type Server = {
  id: string
  name: string
  url: string
  models: Model[]
}

export type Settings = {
  copyBg: Bg
  ocrBg: Bg
  ndlMode: NdlMode
  engine: string
  servers: Server[]
  pad: Pad
  fitTablet: boolean
}

export const BGS: readonly Bg[] = ['white', 'transparent']
export const NDL_MODES: readonly NdlMode[] = ['oneshot', 'resident']
export const EFFORTS: readonly Effort[] = ['off', 'none', 'low', 'medium', 'high']

export const CUSTOM_KEY = 'custom'
export const CUSTOM_LABEL = '新しいモデル'
export const DEFAULT_PROMPT =
  '画像の手書き文字を、そのままテキストに書き起こしてください。説明や前置きは付けず、書かれている文字だけを返してください。'

export const MODEL_TEMPLATES: readonly { key: string; label: string; model: string }[] = [
  { key: 'paddle', label: 'PaddleOCR-VL 0.9B', model: 'PaddleOCR-VL-0.9B' },
  { key: 'qwen4b', label: 'Qwen3-VL 4B', model: 'Qwen3-VL-4B-Instruct' },
  { key: 'qwen8b', label: 'Qwen3-VL 8B', model: 'Qwen3-VL-8B-Instruct' },
  { key: CUSTOM_KEY, label: '自分で入力', model: '' },
]

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x)

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback)

const budgetTokens = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null

export function defaultSettings(): Settings {
  return { copyBg: 'white', ocrBg: 'white', ndlMode: 'oneshot', engine: 'ndl', servers: [], pad: defaultPad(), fitTablet: true }
}

export function newModel(id: string, key: string): Model {
  const t = MODEL_TEMPLATES.find((m) => m.key === key && m.key !== CUSTOM_KEY)
  return {
    id,
    label: t ? t.label : CUSTOM_LABEL,
    model: t ? t.model : '',
    prompt: DEFAULT_PROMPT,
    effort: 'off',
    budget: null,
  }
}

export function findModel(s: Settings, id: string): { server: Server; model: Model } | null {
  for (const server of s.servers) {
    const model = server.models.find((m) => m.id === id)
    if (model) return { server, model }
  }
  return null
}

/** Request body for an OpenAI-compatible chat completion with one image. */
export function chatBody(model: Model, imageDataUrl: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: model.model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: model.prompt },
          { type: 'image_url', image_url: { url: imageDataUrl } },
        ],
      },
    ],
    temperature: 0,
  }
  if (model.effort !== 'off') body.reasoning_effort = model.effort
  if (model.budget !== null) body.reasoning_budget_tokens = model.budget
  return body
}

function normalizeModel(raw: unknown, ids: Set<string>): Model | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id || ids.has(raw.id)) return null
  ids.add(raw.id)
  return {
    id: raw.id,
    label: text(raw.label, ''),
    model: text(raw.model, ''),
    prompt: text(raw.prompt, DEFAULT_PROMPT),
    effort: oneOf(raw.effort, EFFORTS, 'off'),
    budget: budgetTokens(raw.budget),
  }
}

function normalizeServer(raw: unknown, serverIds: Set<string>, modelIds: Set<string>): Server | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id || serverIds.has(raw.id)) return null
  serverIds.add(raw.id)
  const models = Array.isArray(raw.models) ? raw.models : []
  return {
    id: raw.id,
    name: text(raw.name, ''),
    url: text(raw.url, ''),
    models: models.map((m) => normalizeModel(m, modelIds)).filter((m): m is Model => m !== null),
  }
}

export function normalizeSettings(x: unknown): Settings {
  const d = defaultSettings()
  if (!isRecord(x)) return d
  const serverIds = new Set<string>()
  const modelIds = new Set<string>()
  const servers = (Array.isArray(x.servers) ? x.servers : [])
    .map((s) => normalizeServer(s, serverIds, modelIds))
    .filter((s): s is Server => s !== null)
  const engine = typeof x.engine === 'string' && modelIds.has(x.engine) ? x.engine : 'ndl'
  return {
    copyBg: oneOf(x.copyBg, BGS, d.copyBg),
    ocrBg: oneOf(x.ocrBg, BGS, d.ocrBg),
    ndlMode: oneOf(x.ndlMode, NDL_MODES, d.ndlMode),
    engine,
    servers,
    pad: normalizePad(x.pad),
    fitTablet: typeof x.fitTablet === 'boolean' ? x.fitTablet : d.fitTablet,
  }
}
