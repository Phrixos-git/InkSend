import type { CSSProperties, ReactElement } from 'react'

export type Tool = 'pen' | 'eraser' | 'select'
export type Size = 's' | 'm' | 'l' | 'xl'

export type DockProps = {
  tool: Tool
  size: Size
  ocrOn: boolean
  onTool: (t: Tool) => void
  onSize: (s: Size) => void
  onUndo: () => void
  onClear: () => void
  onOcr: () => void
  onCopy: () => void
}

const ICON_PROPS = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

const TOOLS: { id: Tool; label: string; shortcut: string; icon: ReactElement }[] = [
  {
    id: 'pen',
    label: 'ペン',
    shortcut: 'P',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M4 20l4-1 11-11-3-3L5 16z" />
        <path d="M14 7l3 3" />
      </svg>
    ),
  },
  {
    id: 'eraser',
    label: '消しゴム',
    shortcut: 'E',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M8 20h12" />
        <path d="M4.5 15.5l9-9a2 2 0 013 0l2 2a2 2 0 010 3L12 18H7z" />
      </svg>
    ),
  },
  {
    id: 'select',
    label: '選択',
    shortcut: 'S',
    icon: (
      <svg {...ICON_PROPS} strokeDasharray="3 2.5">
        <rect x="4" y="5" width="16" height="14" rx="2" />
      </svg>
    ),
  },
]

const SIZES: { id: Size; label: string; dot: string }[] = [
  { id: 's', label: '細', dot: '4px' },
  { id: 'm', label: '中', dot: '6px' },
  { id: 'l', label: '太', dot: '9px' },
  { id: 'xl', label: '極太', dot: '13px' },
]

export function Dock({ tool, size, ocrOn, onTool, onSize, onUndo, onClear, onOcr, onCopy }: DockProps) {
  return (
    <div className="dock" role="toolbar" aria-label="描画ツール">
      <div className="dock-group">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="tool-btn"
            aria-pressed={tool === t.id}
            aria-label={t.label}
            title={`${t.label} (${t.shortcut})`}
            onClick={() => onTool(t.id)}
          >
            {t.icon}
          </button>
        ))}
      </div>

      <span className="dock-sep" />

      <div className="dock-group">
        {SIZES.map((s) => (
          <button
            key={s.id}
            type="button"
            className="width-btn"
            aria-pressed={size === s.id}
            aria-label={s.label}
            title={s.label}
            onClick={() => onSize(s.id)}
          >
            <span className="dot" style={{ '--dot': s.dot } as CSSProperties} />
          </button>
        ))}
      </div>

      <span className="dock-sep" />

      <div className="dock-group">
        <button type="button" className="btn btn-secondary btn-small" title="元に戻す (Ctrl+Z)" onClick={onUndo}>
          元に戻す
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={onClear}>
          クリア
        </button>
      </div>

      <span className="dock-sep" />

      <div className="dock-group">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!ocrOn}
          title="文字起こし (Ctrl+Shift+T)"
          onClick={onOcr}
        >
          文字起こし
        </button>
        <button type="button" className="btn btn-primary" title="画像をコピー (Ctrl+Shift+C)" onClick={onCopy}>
          画像をコピー →
        </button>
      </div>
    </div>
  )
}
