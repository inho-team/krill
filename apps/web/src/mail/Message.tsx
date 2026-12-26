import type { MailAccount, MailAttachment } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { MailClient } from '../api/mail.js'
import { useI18n } from '../i18n/index.js'
import { MailFrame } from './MailFrame.js'
import { fileSize, fullTime, reasonOf, reasonText } from './reason.js'
import { useMessage } from './use-mail.js'

const NOTE = 'pitter.mail.unreadNote'
const noteSeen = () => {
  try {
    return localStorage.getItem(NOTE) === '1'
  } catch {
    return false
  }
}

type Props = { client: MailClient; id: string; accounts: MailAccount[]; onClose(): void }

export function Message({ client, id, accounts, onClose }: Props) {
  const { t, lang } = useI18n()
  const m = useMessage(client, id)
  const [note, setNote] = useState(() => !noteSeen())
  const heading = useRef<HTMLHeadingElement>(null)
  const { body } = m
  const ready = !!body
  useEffect(() => {
    if (ready) heading.current?.focus({ preventScroll: true })
  }, [ready, id])
  const account = accounts.find((a) => a.id === body?.row.accountId)
  const gotIt = () => {
    setNote(false)
    try {
      localStorage.setItem(NOTE, '1')
    } catch {
      // Storage is blocked. The note comes back next time.
    }
  }
  return (
    <article className="mail-message" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <button className="mail-back" onClick={onClose}>
        ← {t('mail.back')}
      </button>
      {m.failed && (
        <div role="alert" className="mail-problem">
          <span>{reasonText(t, m.failed)}</span>
          <button onClick={m.retry}>{t('mail.retry')}</button>
        </div>
      )}
      {!body && !m.failed && <p className="mail-empty">{t('mail.opening')}</p>}
      {body && (
        <>
          <header className="mail-head">
            <h2 ref={heading} tabIndex={-1}>
              {body.row.subject || t('mail.noSubject')}
            </h2>
            <p>
              <strong>{body.row.from.name || body.row.from.address || t('mail.noSender')}</strong>
              {body.row.from.name && <span className="mail-address"> {body.row.from.address}</span>}
            </p>
            <p className="mail-meta">
              {fullTime(lang, body.row.at)}
              {body.to.length > 0 && ` · ${t('mail.to', { names: names(body.to) })}`}
              {account && ` · ${account.label}`}
            </p>
          </header>
          {body.attachments.length > 0 && <Attachments client={client} id={id} files={body.attachments} />}
          {note && (
            <div className="mail-note">
              <span>{t('mail.unreadNote')}</span>
              <button onClick={gotIt}>{t('mail.gotIt')}</button>
            </div>
          )}
          {body.blockedImages > 0 && !m.images && (
            <div className="mail-note">
              <span>{t('mail.imagesBlocked', { count: body.blockedImages })}</span>
              <button onClick={m.showImages}>{t('mail.showImages')}</button>
            </div>
          )}
          {body.truncated && <div className="mail-note">{t('mail.truncated')}</div>}
          <MailFrame key={id} html={body.html} images={m.images} title={t('mail.content')} />
        </>
      )}
    </article>
  )
}

function names(to: { name: string; address: string }[]): string {
  const all = to.map((p) => p.name || p.address)
  return all.length > 3 ? `${all.slice(0, 3).join(', ')} +${all.length - 3}` : all.join(', ')
}

function Attachments({ client, id, files }: { client: MailClient; id: string; files: MailAttachment[] }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  const save = async (part: string) => {
    setBusy(part)
    setError(undefined)
    try {
      const { name, content } = await client.attachment(id, part)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(content)
      a.download = name
      a.click()
      // The browser reads it after the click returns.
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    } catch (e) {
      setError(reasonText(t, reasonOf(e)))
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <div className="mail-files">
      <ul aria-label={t('mail.attachments')}>
        {files.map((f) => (
          <li key={f.part}>
            <button
              disabled={busy !== undefined}
              onClick={() => void save(f.part)}
              aria-label={t('mail.save', { name: f.name || t('mail.unnamed') })}
            >
              <span className="mail-file-name">{f.name || t('mail.unnamed')}</span>
              <span className="mail-meta">{busy === f.part ? t('mail.saving') : fileSize(f.size)}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <div role="alert" className="mail-problem">
          {error}
        </div>
      )}
    </div>
  )
}
