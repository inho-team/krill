import type { AgentModel } from '@krill/protocol'
import { useEffect } from 'react'
import { useI18n } from '../i18n/index.js'

type Props = {
  /** undefined면 아직 읽는 중. */
  models: AgentModel[] | undefined
  current: { model?: string; effort?: string }
  onPick(key: 'model' | 'effort', value: string): void
  onDismiss(): void
}

/** 모델 버튼 메뉴: 모델 목록, 그 아래 고른 모델의 effort 목록. */
export function ModelMenu({ models, current, onPick, onDismiss }: Props) {
  const { t } = useI18n()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onDismiss()
    window.addEventListener('mousedown', onDismiss)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDismiss)
      window.removeEventListener('keydown', onKey)
    }
  }, [onDismiss])
  const selected = models?.find((m) => m.id === current.model) ?? models?.find((m) => m.isDefault)
  const effort = current.effort ?? selected?.defaultEffort
  return (
    <div
      role="menu"
      aria-label={t('agent.model')}
      style={{
        position: 'absolute',
        bottom: 42,
        right: 0,
        zIndex: 20,
        width: 260,
        maxHeight: 360,
        overflowY: 'auto',
        padding: 6,
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: '0 12px 32px rgba(0,0,0,.35)',
      }}
    >
      <div className="lbl" style={{ padding: '8px 10px 4px' }}>
        {t('agent.model')}
      </div>
      {models === undefined && <Note>{t('agent.modelsLoading')}</Note>}
      {models?.length === 0 && <Note>{t('agent.modelsNone')}</Note>}
      {models?.map((m) => (
        <Choice key={m.id} label={m.label} on={m.id === selected?.id} onClick={() => onPick('model', m.id)} />
      ))}
      {selected && selected.efforts.length > 0 && (
        <>
          <div role="separator" style={{ height: 1, background: 'var(--line2)', margin: '6px 4px' }} />
          <div className="lbl" style={{ padding: '8px 10px 4px' }}>
            {t('agent.effort')}
          </div>
          {selected.efforts.map((e) => (
            <Choice key={e.value} label={e.label} on={e.value === effort} onClick={() => onPick('effort', e.value)} />
          ))}
        </>
      )}
    </div>
  )
}

function Note({ children }: { children: string }) {
  return <div style={{ padding: '8px 10px', fontSize: 12.5, color: 'var(--muted)' }}>{children}</div>
}

function Choice({ label, on, onClick }: { label: string; on: boolean; onClick(): void }) {
  return (
    <button
      role="menuitemradio"
      aria-checked={on}
      className="row"
      onClick={onClick}
      style={{
        width: '100%',
        height: 30,
        padding: '0 10px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 13,
        color: on ? 'var(--text)' : 'var(--text3)',
        fontWeight: on ? 600 : 400,
      }}
    >
      <span style={{ width: 12, color: 'var(--accent)' }}>{on ? '✓' : ''}</span>
      <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {label}
      </span>
    </button>
  )
}
