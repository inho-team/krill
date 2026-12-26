import type { PermissionMode } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { popButton, Popover } from './Popover.js'

export const isMode = (v: string | undefined): v is PermissionMode =>
  v === 'ask' || v === 'accept-edits' || v === 'auto' || v === 'full-access'

type Props = {
  /** undefined while still loading; empty when this chat offers no choice. */
  modes: PermissionMode[] | undefined
  /** The current value reported by the device. Absent in a new chat before a choice is made. */
  current: string | undefined
  onPick(mode: PermissionMode): void
  onDismiss(): void
}

/** The permission menu. Full access asks once more. */
export function PermissionMenu({ modes, current, onPick, onDismiss }: Props) {
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const note = { padding: '8px 10px', fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)' } as const
  if (confirming)
    return (
      <Popover label={t('perm.confirm')} width={300} align="left" onDismiss={onDismiss}>
        <div style={{ padding: '8px 10px 0', fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
          {t('perm.confirm')}
        </div>
        <div style={note}>{t('perm.confirmBody')}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, padding: 6 }}>
          <button autoFocus onClick={() => setConfirming(false)} style={popButton}>
            {t('perm.cancel')}
          </button>
          <button onClick={() => onPick('full-access')} style={{ ...popButton, color: 'var(--redtext)' }}>
            {t('perm.allow')}
          </button>
        </div>
      </Popover>
    )
  return (
    <Popover label={t('agent.permissions')} role="menu" width={300} align="left" onDismiss={onDismiss}>
      <div className="lbl" style={{ padding: '8px 10px 4px' }}>
        {t('agent.permissions')}
      </div>
      {modes === undefined && <div style={note}>{t('perm.loading')}</div>}
      {modes?.length === 0 && <div style={note}>{t('perm.none')}</div>}
      {!!modes?.length && !isMode(current) && (
        <div style={note}>{t(current ? 'perm.ownNote' : 'perm.defaultNote')}</div>
      )}
      {modes?.map((m) => (
        <button
          key={m}
          role="menuitemradio"
          aria-checked={m === current}
          className="row"
          onClick={() => (m === 'full-access' && current !== m ? setConfirming(true) : onPick(m))}
          style={{
            width: '100%',
            height: 'auto',
            padding: '7px 10px',
            display: 'flex',
            gap: 8,
            textAlign: 'left',
            whiteSpace: 'normal',
          }}
        >
          <span style={{ width: 12, color: 'var(--accent)', fontSize: 13 }}>{m === current ? '✓' : ''}</span>
          <span style={{ flex: 1 }}>
            <span
              style={{ display: 'block', fontSize: 13, fontWeight: m === current ? 600 : 400, color: 'var(--text)' }}
            >
              {t(`perm.${m}`)}
            </span>
            <span style={{ display: 'block', fontSize: 12, lineHeight: 1.45, color: 'var(--muted)' }}>
              {t(`perm.${m}.body`)}
            </span>
          </span>
        </button>
      ))}
    </Popover>
  )
}
