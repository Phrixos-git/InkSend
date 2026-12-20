import { describe, expect, it } from 'vitest'
import { defaultPad } from './pad'
import {
  chatBody,
  defaultSettings,
  DEFAULT_PROMPT,
  EFFORTS,
  findModel,
  MODEL_TEMPLATES,
  newModel,
  normalizeSettings,
  type Model,
  type Settings,
} from './settings'

const model = (over: Partial<Model> = {}): Model => ({
  id: 'm1',
  label: 'Qwen',
  model: 'qwen',
  prompt: 'read',
  effort: 'off',
  budget: null,
  ...over,
})

const valid = (): Settings => ({
  copyBg: 'transparent',
  ocrBg: 'transparent',
  engine: 'm1',
  servers: [{ id: 's1', name: 'PC', url: 'http://127.0.0.1:8080', models: [model()] }],
  pad: { ...defaultPad(), ek1: { act: 'redo', mode: 'tap' } },
  fitTablet: false,
})

describe('defaults', () => {
  it('starts white, Sarashina and no servers', () => {
    expect(defaultSettings()).toEqual({
      copyBg: 'white',
      ocrBg: 'white',
      engine: 'sarashina',
      servers: [],
      pad: defaultPad(),
      fitTablet: true,
    })
  })

  it('lists efforts with off first', () => {
    expect(EFFORTS).toEqual(['off', 'none', 'low', 'medium', 'high'])
  })

  it('has the three model templates and a custom one', () => {
    expect(MODEL_TEMPLATES.map((t) => t.label)).toEqual([
      'PaddleOCR-VL 0.9B',
      'Qwen3-VL 4B',
      'Qwen3-VL 8B',
      '自分で入力',
    ])
  })
})

describe('normalizeSettings', () => {
  it('returns defaults for garbage', () => {
    for (const x of [null, undefined, 1, 'x', [], {}]) expect(normalizeSettings(x)).toEqual(defaultSettings())
  })

  it('keeps valid settings', () => {
    expect(normalizeSettings(valid())).toEqual(valid())
  })

  it('normalizes the pad bindings', () => {
    expect(normalizeSettings({ pad: { ek1: { act: 'copy', mode: 'hold' } } }).pad.ek1).toEqual({ act: 'copy', mode: 'tap' })
  })

  it('keeps fitTablet only when it is a boolean', () => {
    expect(normalizeSettings({ fitTablet: false }).fitTablet).toBe(false)
    expect(normalizeSettings({ fitTablet: 'no' }).fitTablet).toBe(true)
  })

  it('replaces unknown enum values', () => {
    const s = normalizeSettings({ copyBg: 'red', ocrBg: 1, ndlMode: 'resident' })
    expect(s.copyBg).toBe('white')
    expect(s.ocrBg).toBe('white')
    expect(s).not.toHaveProperty('ndlMode')
  })

  it('treats non-array servers and models as empty', () => {
    expect(normalizeSettings({ servers: 'x' }).servers).toEqual([])
    expect(normalizeSettings({ servers: [{ id: 's', models: 3 }] }).servers[0].models).toEqual([])
  })

  it('drops servers with missing or duplicate ids', () => {
    const s = normalizeSettings({ servers: [{ id: '' }, { name: 'x' }, { id: 'a' }, { id: 'a' }] })
    expect(s.servers.map((x) => x.id)).toEqual(['a'])
  })

  it('drops models whose id is already used on any server', () => {
    const s = normalizeSettings({
      servers: [
        { id: 'a', models: [{ id: 'm' }] },
        { id: 'b', models: [{ id: 'm' }, { id: 'n' }] },
      ],
    })
    expect(s.servers[0].models.map((m) => m.id)).toEqual(['m'])
    expect(s.servers[1].models.map((m) => m.id)).toEqual(['n'])
  })

  it('fills in broken model fields', () => {
    const s = normalizeSettings({ servers: [{ id: 'a', models: [{ id: 'm', label: 1, effort: 'max' }] }] })
    expect(s.servers[0].models[0]).toEqual({
      id: 'm',
      label: '',
      model: '',
      prompt: DEFAULT_PROMPT,
      effort: 'off',
      budget: null,
    })
  })

  it('keeps every known effort', () => {
    for (const effort of EFFORTS) {
      const s = normalizeSettings({ servers: [{ id: 'a', models: [{ id: 'm', effort }] }] })
      expect(s.servers[0].models[0].effort).toBe(effort)
    }
  })

  it('accepts only non-negative integer budgets', () => {
    const budget = (b: unknown) =>
      normalizeSettings({ servers: [{ id: 'a', models: [{ id: 'm', budget: b }] }] }).servers[0].models[0].budget
    expect(budget(2048)).toBe(2048)
    expect(budget(0)).toBe(0)
    for (const b of [null, undefined, 1.5, -1, '1024', NaN, Infinity]) expect(budget(b)).toBeNull()
  })

  it('keeps an engine that exists and resets one that does not', () => {
    expect(normalizeSettings(valid()).engine).toBe('m1')
    expect(normalizeSettings({ ...valid(), engine: 'gone' }).engine).toBe('sarashina')
    expect(normalizeSettings({ engine: 'ndl' }).engine).toBe('sarashina')
  })

  it('keeps the Sarashina selection without a generic server and reserves its id', () => {
    expect(normalizeSettings({ engine: 'sarashina' }).engine).toBe('sarashina')
    const settings = normalizeSettings({ servers: [{ id: 's', models: [model({ id: 'sarashina' })] }] })
    expect(settings.servers[0].models).toEqual([])
  })
})

describe('newModel', () => {
  it('uses the template label and model name', () => {
    expect(newModel('x', 'qwen8b')).toEqual({
      id: 'x',
      label: 'Qwen3-VL 8B',
      model: 'Qwen3-VL-8B-Instruct',
      prompt: DEFAULT_PROMPT,
      effort: 'off',
      budget: null,
    })
  })

  it('starts custom and unknown keys blank', () => {
    for (const key of ['custom', 'nope']) {
      const m = newModel('x', key)
      expect(m.label).toBe('新しいモデル')
      expect(m.model).toBe('')
    }
  })
})

describe('findModel', () => {
  it('finds a model and its server', () => {
    const s = valid()
    expect(findModel(s, 'm1')).toEqual({ server: s.servers[0], model: s.servers[0].models[0] })
    expect(findModel(s, 'ndl')).toBeNull()
  })
})

describe('chatBody', () => {
  const img = 'data:image/png;base64,AAAA'

  it('sends nothing extra when effort is off', () => {
    expect(chatBody(model(), img)).toEqual({
      model: 'qwen',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'read' },
            { type: 'image_url', image_url: { url: img } },
          ],
        },
      ],
      temperature: 0,
    })
  })

  it('passes every other effort as reasoning_effort', () => {
    for (const effort of EFFORTS.filter((e) => e !== 'off')) {
      expect(chatBody(model({ effort }), img).reasoning_effort).toBe(effort)
    }
  })

  it('adds the budget when set, even with effort off', () => {
    const b = chatBody(model({ budget: 0 }), img)
    expect(b.reasoning_budget_tokens).toBe(0)
    expect(b).not.toHaveProperty('reasoning_effort')
    expect(chatBody(model({ effort: 'low', budget: 512 }), img)).toMatchObject({
      reasoning_effort: 'low',
      reasoning_budget_tokens: 512,
    })
  })
})
