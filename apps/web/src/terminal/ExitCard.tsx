import { useState } from 'react'
import type { Pane, PitterStore } from '../api/store.js'
import { isSshTerminal } from '../api/terminal-id.js'
import { useI18n } from '../i18n/index.js'
import './terminal-tools.css'

/** 터미널이 끝났을 때 아래에 뜨는 카드. 마지막 출력은 그대로 볼 수 있다. lost는 서버와 끊긴 것이다. */
export function ExitCard({ store, pane, lost = false }: { store: PitterStore; pane: Pane; lost?: boolean }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  return (
    <div className="exit-card" role="status">
      <strong>{t(lost ? 'ssh.lost' : 'term.exited')}</strong>
      <span>{t(lost ? 'ssh.lostDetail' : 'term.exitedDetail')}</span>
      <div>
        <button onClick={() => store.closeTerminal(pane)}>{t('term.dismiss')}</button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            store
              .restartPane(pane)
              .catch(store.notify)
              .finally(() => setBusy(false))
          }}
        >
          {t(isSshTerminal(pane.terminalId) ? 'ssh.again' : 'term.restart')}
        </button>
      </div>
    </div>
  )
}
