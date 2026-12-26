import type { BrowserAct, BrowserPage } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import './browser.css'

/** A page waiting for a passkey. macOS passkeys cannot be used here, so it offers to cancel or continue in the default browser. */
export function PasskeyBar({ page, act }: { page: BrowserPage; act(a: BrowserAct): void }) {
  const { t } = useI18n()
  const [hidden, setHidden] = useState('')
  const asked = page.passkey
  // While choosing an account on a security key, answering that dialog is enough.
  if (!asked || asked.id === hidden || page.prompt?.kind === 'account') return null
  const host = /^https?:/.test(asked.from) ? URL.parse(asked.from)?.host : undefined
  return (
    <div role="status" className="browser-strip" style={{ paddingBlock: 6 }}>
      <span style={{ flex: 1, minWidth: 180 }}>
        <strong>{host ? t('browser.passkey.host', { host }) : t('browser.passkey')}</strong>
        <br />
        <span style={{ color: 'var(--muted)' }}>{t('browser.passkey.why')}</span>
      </span>
      <button type="button" className="text" onClick={() => act({ do: 'passkey', id: asked.id, to: 'cancel' })}>
        {t('browser.passkey.cancel')}
      </button>
      <button type="button" className="text" onClick={() => act({ do: 'passkey', id: asked.id, to: 'open' })}>
        {t('browser.passkey.open')}
      </button>
      <button type="button" className="text" onClick={() => setHidden(asked.id)}>
        {t('browser.popupDismiss')}
      </button>
    </div>
  )
}
