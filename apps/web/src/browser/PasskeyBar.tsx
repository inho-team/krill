import type { BrowserAct, BrowserPage } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import './browser.css'

/** 패스키를 기다리는 페이지. macOS의 패스키를 쓸 수 없으므로 취소하거나 기본 브라우저에서 잇게 한다. */
export function PasskeyBar({ page, act }: { page: BrowserPage; act(a: BrowserAct): void }) {
  const { t } = useI18n()
  const [hidden, setHidden] = useState('')
  const asked = page.passkey
  // 보안 키의 계정을 고르는 중이면 그 창에 답하면 된다.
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
