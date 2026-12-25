import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { chatEnter } from './send-shortcut.js'

export type Edit = { id: string; version: string; was: string; text: string; saving: boolean }

/** 대기 중인 글을 그 자리에서 고친다. */
export function Editor(p: {
  edit: Edit
  mobile: boolean
  canSave: boolean
  onChange(text: string): void
  onSave(): void
  onCancel(): void
}) {
  const { t } = useI18n()
  const { settings } = usePitterSettings()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea
        autoFocus
        rows={2}
        aria-label={t('queue.edit')}
        className="question-text"
        value={p.edit.text}
        readOnly={p.edit.saving}
        // iOS는 16px보다 작은 칸을 누르면 화면을 키운다.
        style={{ fontSize: p.mobile ? 16 : 13 }}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape' && !p.edit.saving) p.onCancel()
          const action = chatEnter(e, settings.chatSendShortcut)
          if (!action || action === 'newline') return
          e.preventDefault()
          if (action !== 'head' && !e.repeat && p.canSave) p.onSave()
        }}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
        <Action mobile={p.mobile} disabled={p.edit.saving} onClick={p.onCancel}>
          {t('queue.cancel')}
        </Action>
        <Action mobile={p.mobile} primary disabled={!p.canSave} onClick={p.onSave}>
          {t('queue.save')}
        </Action>
      </div>
    </div>
  )
}

/** 대기열 행과 편집칸이 함께 쓰는 단추. */
export function Action(p: {
  mobile: boolean
  /** 데스크톱에서 단추 이름을 툴팁으로 쓰고, 필요하면 짧은 문구도 보인다. */
  icon?: ReactNode
  caption?: string
  primary?: boolean
  disabled?: boolean
  onClick(): void
  children: ReactNode
}) {
  const caption = !p.mobile ? p.caption : undefined
  const bare = !p.mobile && p.icon && typeof p.children === 'string' ? p.children : undefined
  return (
    <button
      disabled={p.disabled}
      onClick={p.onClick}
      aria-label={bare}
      title={bare}
      style={{
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        height: p.mobile ? 44 : 24,
        width: bare && !caption ? 24 : undefined,
        fontWeight: caption ? 500 : undefined,
        padding: caption ? '0 6px' : bare ? 0 : p.mobile ? '0 12px' : '0 8px',
        borderRadius: 8,
        fontSize: p.mobile ? 13.5 : 12,
        whiteSpace: 'nowrap',
        color: p.primary ? 'var(--chat-primary-text)' : 'var(--chat-muted)',
        background: p.primary ? 'var(--chat-primary)' : undefined,
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.icon}
      {caption ?? (!bare && p.children)}
    </button>
  )
}
