import { useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

/** An admin section. The Mac window shows it right away; phones and tablets must unlock first. The server does the blocking. */
export function AdminGate({
  unlock,
  local,
  children,
}: {
  unlock: PitterClient['unlock']
  local: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(() => local || !!unlock.gate.token())
  return open ? children : <UnlockButton unlock={unlock} onOpen={() => setOpen(true)} />
}

export function UnlockButton({ unlock, onOpen }: { unlock: PitterClient['unlock']; onOpen(): void }) {
  const { t } = useI18n()
  return (
    <button
      onClick={() => void unlock.gate.ask('unlock').then((ok) => ok && onOpen())}
      style={{
        minHeight: 44,
        padding: '0 16px',
        borderRadius: 8,
        border: '1px solid var(--line2)',
        color: 'var(--text)',
        fontWeight: 600,
      }}
    >
      {t('lock.open')}
    </button>
  )
}
