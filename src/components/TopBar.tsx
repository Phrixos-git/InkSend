import { useEffect, useRef, useState } from 'react'
import type { Tab } from '../lib/tabs'

export type TopBarProps = {
  tabs: Tab[]
  activeId: string
  ocrOn: boolean
  theme: 'light' | 'dark'
  onSelect: (id: string) => void
  onAdd: () => void
  onRename: (id: string, name: string) => void
  onClose: (id: string) => void
  onMove: (from: number, to: number) => void
  onToggleOcr: (on: boolean) => void
  onToggleTheme: () => void
  onOpenSettings: () => void
}

type RenameInputProps = {
  initialName: string
  onCommit: (name: string) => void
  onCancel: () => void
}

/** Inline editor for a tab name: Enter or blur commits, Escape cancels. */
function RenameInput({ initialName, onCommit, onCancel }: RenameInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const finishedRef = useRef(false)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const finish = (commit: boolean) => {
    if (finishedRef.current) return
    finishedRef.current = true
    const value = inputRef.current?.value ?? ''
    if (commit && value.trim() !== '') {
      onCommit(value)
    } else {
      onCancel()
    }
  }

  return (
    <input
      ref={inputRef}
      className="tab-rename"
      defaultValue={initialName}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') finish(true)
        else if (event.key === 'Escape') finish(false)
      }}
      onBlur={() => finish(true)}
      onClick={(event) => event.stopPropagation()}
    />
  )
}

export function TopBar({
  tabs,
  activeId,
  ocrOn,
  theme,
  onSelect,
  onAdd,
  onRename,
  onClose,
  onMove,
  onToggleOcr,
  onToggleTheme,
  onOpenSettings,
}: TopBarProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)

  const clearDrag = () => {
    setDragIndex(null)
    setDropIndex(null)
  }

  return (
    <header className="topbar">
      <div className="brand">
        Ink<span className="accent-word">Send</span>
      </div>

      <div className="tabs" role="tablist">
        {tabs.map((tab, index) => {
          const classes = ['tab']
          if (dragIndex === index) classes.push('dragging')
          if (dropIndex === index && dragIndex !== null && dragIndex !== index) {
            classes.push('drop-before')
          }
          return (
            <div
              key={tab.id}
              className={classes.join(' ')}
              role="tab"
              aria-selected={tab.id === activeId}
              tabIndex={tab.id === activeId ? 0 : -1}
              draggable={renamingId !== tab.id}
              onClick={() => onSelect(tab.id)}
              onDoubleClick={() => setRenamingId(tab.id)}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', tab.id)
                setDragIndex(index)
              }}
              onDragOver={(event) => {
                event.preventDefault()
                if (dragIndex === null || dragIndex === index) return
                event.dataTransfer.dropEffect = 'move'
                setDropIndex(index)
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (dragIndex !== null && dragIndex !== index) onMove(dragIndex, index)
                clearDrag()
              }}
              onDragEnd={clearDrag}
            >
              {renamingId === tab.id ? (
                <RenameInput
                  initialName={tab.name}
                  onCommit={(name) => {
                    onRename(tab.id, name)
                    setRenamingId(null)
                  }}
                  onCancel={() => setRenamingId(null)}
                />
              ) : (
                <span className="tab-name">{tab.name}</span>
              )}
              <button
                type="button"
                className="tab-close"
                aria-label={`${tab.name} を閉じる`}
                onClick={(event) => {
                  event.stopPropagation()
                  onClose(tab.id)
                }}
              >
                ×
              </button>
            </div>
          )
        })}
        <button type="button" className="tab-add" aria-label="タブを追加" onClick={onAdd}>
          +
        </button>
      </div>

      <div className="top-actions">
        <label className="switch">
          <input
            type="checkbox"
            checked={ocrOn}
            onChange={(event) => onToggleOcr(event.target.checked)}
          />
          文字起こし
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label="テーマを切り替え"
          onClick={onToggleTheme}
        >
          {theme === 'light' ? 'ダーク' : 'ライト'}
        </button>
        <button type="button" className="icon-btn" onClick={onOpenSettings}>
          設定
        </button>
      </div>
    </header>
  )
}
