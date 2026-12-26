import { useLayoutEffect, useRef } from 'react'
import { trapTab, useReturnFocus } from '../knowledge/use-focus.js'
import { useEscape } from '../theme/useEscape.js'
import { AdminGate } from '../admin/AdminGate.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { CloseIcon } from '../theme/icons.js'
import { RemotePanel, type RemotePanelProps } from './RemotePanel.js'

type Props = RemotePanelProps & { client: Pick<PitterClient, 'unlock'>; onClose(): void }

/** 폰 접속 대화 상자. */
export function RemoteDialog({ onClose, ...panel }: Props) {
  const { t } = useI18n()
  const touch = useCoarsePointer()
  const root = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useEscape(onClose)
  useReturnFocus(root)
  useLayoutEffect(() => {
    close.current?.focus()
  }, [])
  return (
    <div
      ref={root}
      onKeyDown={trapTab}
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        background: 'rgba(0,0,0,.5)',
        padding: 24,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        data-touch={touch || undefined}
        aria-modal="true"
        aria-label={t('remote.title')}
        style={{
          width: 'min(520px, 100%)',
          maxHeight: '100%',
          overflowY: 'auto',
          borderRadius: 14,
          background: 'var(--menu)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--line)' }}
        >
          <span style={{ fontSize: 16, fontWeight: 600 }}>{t('remote.title')}</span>
          <button
            ref={close}
            aria-label={t('add.close')}
            onClick={onClose}
            style={{
              marginLeft: 'auto',
              width: touch ? 44 : 32,
              height: 32,
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        <div style={{ padding: 20 }}>
          <AdminGate unlock={panel.client.unlock} local={panel.local}>
            <RemotePanel {...panel} />
          </AdminGate>
        </div>
      </div>
    </div>
  )
}
