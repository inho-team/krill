import { useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'

type Mode = 'source' | 'rich'
const modes = ['source', 'rich'] as const
export function MarkdownSwitch({
  mode,
  onChange,
  allowDefault,
}: {
  allowDefault: boolean
  mode: Mode
  onChange: (mode: Mode) => void
}) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const [open, setOpen] = useState(false)
  const group = useRef<HTMLDivElement>(null)
  const name = (m: Mode) => t(m === 'source' ? 'settings.mdSource' : 'settings.mdRich')
  const close = () => {
    setOpen(false)
    group.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus()
  }
  return (
    <div
      className="md-switch"
      role="group"
      aria-label={t('settings.mdSwitch')}
      ref={group}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onContextMenu={(e) => {
        if (!allowDefault) return
        e.preventDefault()
        setOpen(true)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          close()
        }
        if (open && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
          e.preventDefault()
          const other = Array.from(group.current!.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]')).find(
            (x) => x !== e.target,
          )
          other?.focus()
        }
      }}
    >
      {modes.map((m) => (
        <button
          key={m}
          aria-pressed={mode === m}
          onClick={() => {
            onChange(m)
            setOpen(false)
          }}
        >
          {name(m)}
        </button>
      ))}
      {open && (
        <div role="menu" aria-label={t('settings.markdownDefaultViewMode')}>
          <div>{t('settings.markdownDefaultViewMode')}</div>
          {modes.map((m) => (
            <button
              role="menuitemradio"
              key={m}
              autoFocus={settings.markdownDefaultViewMode === m}
              aria-checked={settings.markdownDefaultViewMode === m}
              onClick={() => {
                void patch({ markdownDefaultViewMode: m })
                onChange(m)
                close()
              }}
            >
              {name(m)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
