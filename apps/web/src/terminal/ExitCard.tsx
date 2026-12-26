import { useState } from 'react'
import type { Pane, PitterStore } from '../api/store.js'
import { isSshTerminal } from '../api/terminal-id.js'
import { useI18n } from '../i18n/index.js'
import './terminal-tools.css'

/** The card at the bottom when a terminal has ended. The last output stays visible. lost means it was cut off from the server. */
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
