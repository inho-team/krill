import type { PasswordOffer } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PasswordBridge } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { hostOf } from './PasswordsDialog.js'
import './browser.css'

/** Asks whether to save a login that worked on this page. The app remembers it, so it survives switching tabs. */
export function useSaveOffer(api: PasswordBridge | undefined, pageId: string): PasswordOffer | undefined {
  const [offers, setOffers] = useState<PasswordOffer[]>([])
  useEffect(() => {
    if (!api) return
    let told = false
    const off = api.onOffers((all) => {
      told = true
      setOffers(all)
    })
    void api.act({ do: 'offers' }).then((all) => !told && Array.isArray(all) && setOffers(all))
    return () => {
      told = true
      off()
    }
  }, [api])
  return offers.find((o) => o.pageId === pageId)
}

/** The row that asks whether to save. Does not take focus, so typing on the page is not interrupted. */
export function SaveLoginBar({
  api,
  offer,
  onFail,
}: {
  api: PasswordBridge
  offer: PasswordOffer
  onFail(text: string): void
}) {
  const { t } = useI18n()
  const [username, setUsername] = useState(offer.username)
  const answer = (to: 'save' | 'never' | 'dismiss') =>
    void api.act({ do: 'answer', id: offer.id, to, username }).then((r) => {
      const { failed } = r as { failed?: 'unavailable' }
      if (failed) onFail(t(`passwords.fail.${failed}`))
    })
  const update = offer.mode === 'update'
  const host = hostOf(offer.origin)
  return (
    <form
      role="group"
      aria-label={t(update ? 'passwords.ask.update' : 'passwords.ask.save', { host })}
      className="browser-strip browser-save"
      onSubmit={(e) => {
        e.preventDefault()
        answer('save')
      }}
    >
      <span className="browser-clip" title={offer.origin}>
        {t(update ? 'passwords.ask.update' : 'passwords.ask.save', { host })}
      </span>
      {update ? (
        <span className="browser-clip dim">{username}</span>
      ) : (
        <input
          aria-label={t('passwords.user')}
          placeholder={t('passwords.user')}
          autoComplete="off"
          spellCheck={false}
          maxLength={1000}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      )}
      <button type="submit" className="text">
        {t(update ? 'passwords.update' : 'passwords.save')}
      </button>
      <button type="button" className="text" onClick={() => answer('dismiss')}>
        {t('passwords.ask.later')}
      </button>
      {!update && (
        <button type="button" className="text" onClick={() => answer('never')}>
          {t('passwords.ask.never')}
        </button>
      )}
    </form>
  )
}
