import { useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

/** 관리 칸. 맥 창에서는 바로 보이고, 폰과 태블릿에서는 잠금을 풀어야 보인다. 막는 일은 서버가 한다. */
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
