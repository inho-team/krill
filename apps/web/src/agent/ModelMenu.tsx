import type { AgentModel } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { EngineMark } from './EngineMark.js'
import { Popover } from './Popover.js'

type Props = {
  disabled?: boolean
  agent: string
  /** undefined while still loading. */
  models: AgentModel[] | undefined
  current: { model?: string; effort?: string }
  onPick(key: 'model' | 'effort', value: string): void
  terminal?: boolean
  onDismiss(): void
}

/** The model button menu: the model list, then the effort list of the chosen model. */
export function ModelMenu({ disabled = false, agent, models, current, onPick, onDismiss, terminal }: Props) {
  const { t } = useI18n()
  const selected =
    models?.find((m) => m.id === current.model) ?? (terminal ? undefined : models?.find((m) => m.isDefault))
  const effort = current.effort ?? (terminal ? undefined : selected?.defaultEffort)
  return (
    <Popover
      label={t('agent.model')}
      role="menu"
      width={terminal ? 'min(260px, 100%)' : 260}
      align="right"
      onDismiss={onDismiss}
    >
      <div className="lbl" style={{ padding: '8px 10px 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
        <EngineMark agent={agent} size={14} />
        {t('agent.model')}
      </div>
      {terminal && <Note>{t('term.pasteOption')}</Note>}
      {models === undefined && <Note>{t('agent.modelsLoading')}</Note>}
      {models?.length === 0 && <Note>{t('agent.modelsNone')}</Note>}
      {models?.map((m) => (
        <Choice
          disabled={disabled}
          key={m.id}
          label={m.label}
          on={m.id === selected?.id}
          onClick={() => onPick('model', m.id)}
        />
      ))}
      {selected && selected.efforts.length > 0 && (
        <>
          <div role="separator" style={{ height: 1, background: 'var(--line2)', margin: '6px 4px' }} />
          <div className="lbl" style={{ padding: '8px 10px 4px' }}>
            {t('agent.effort')}
          </div>
          {selected.efforts.map((e) => (
            <Choice
              disabled={disabled}
              key={e.value}
              label={e.label}
              on={e.value === effort}
              onClick={() => onPick('effort', e.value)}
            />
          ))}
        </>
      )}
    </Popover>
  )
}

function Note({ children }: { children: string }) {
  return <div style={{ padding: '8px 10px', fontSize: 12.5, color: 'var(--muted)' }}>{children}</div>
}

function Choice({ disabled, label, on, onClick }: { disabled: boolean; label: string; on: boolean; onClick(): void }) {
  return (
    <button
      disabled={disabled}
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
