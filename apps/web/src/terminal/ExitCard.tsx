import { useState } from 'react'
import type { Pane, PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import './terminal-tools.css'

/** 터미널이 끝났을 때 아래에 뜨는 카드. 마지막 출력은 그대로 볼 수 있다. */
export function ExitCard({ store, pane }: { store: PitterStore; pane: Pane }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  return (
    <div className="exit-card" role="status">
      <strong>{t('term.exited')}</strong>
      <span>{t('term.exitedDetail')}</span>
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
          {t('term.restart')}
        </button>
      </div>
    </div>
  )
}
