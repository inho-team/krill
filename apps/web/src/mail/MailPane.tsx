import type { MailAccount } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { GearIcon, PlusIcon } from '../theme/icons.js'
import { AccountDialog } from './AccountDialog.js'
import { LinkDialog } from './LinkDialog.js'
import { MailList } from './MailList.js'
import { Message } from './Message.js'
import { needsPassword, reasonText, stateText } from './reason.js'
import { useMail } from './use-mail.js'
import './mail.css'

/** The mail tab: accounts, the joined list, and the opened message. Reading only. */
export function MailPane({ store, active }: { store: PitterStore; active: boolean }) {
  const { t } = useI18n()
  const { mail: client } = store.client
  const mail = useMail(
    client,
    usePitter(store, (s) => s.mailNews),
    active,
  )
  const [picked, setPicked] = useState<string>()
  const [dialog, setDialog] = useState<{ id?: string }>()
  const [link, setLink] = useState<string>()
  const root = useRef<HTMLElement>(null)
  useEffect(() => (active ? window.pitter?.mail?.onLink(setLink) : undefined), [active])

  const { accounts } = mail
  const back = useRef(false)
  const close = () => {
    back.current = true
    setPicked(undefined)
  }
  // In a narrow tab the list is hidden until the message is gone, so it takes the focus only after that.
  useEffect(() => {
    if (back.current && !picked) root.current?.querySelector<HTMLElement>('.mail-rows')?.focus()
    back.current = false
  }, [picked])
  const choose = (id?: string) => {
    mail.choose(id)
    setPicked(undefined)
  }
  if (mail.state === 'unavailable') return <Blank title={t('mail.unavailable')} text={t('mail.unavailableText')} />
  return (
    <section
      ref={root}
      className="mail-pane"
      aria-label={t('mail.title')}
      data-reading={picked !== undefined || undefined}
    >
      {mail.state === 'ready' && accounts.length === 0 ? (
        <Blank title={t('mail.none')} text={t('mail.noneText')}>
          <button className="mail-add" onClick={() => setDialog({})}>
            <PlusIcon size={14} stroke={2.2} />
            {t('mail.add')}
          </button>
        </Blank>
      ) : (
        <div className="mail-body">
          <Accounts
            accounts={accounts}
            chosen={mail.account}
            onChoose={choose}
            onEdit={(id) => setDialog(id ? { id } : {})}
          />
          <div className="mail-list">
            <Search text={mail.text} onFind={(text) => (setPicked(undefined), mail.find(text))} />
            <Problems mail={mail} onEdit={(id) => setDialog({ id })} />
            {mail.rows.length > 0 ? (
              <MailList
                // Another list starts at its top.
                key={`${mail.account ?? ''} ${mail.text}`}
                rows={mail.rows}
                accounts={accounts}
                picked={picked}
                label={t(mail.text ? 'mail.results' : 'mail.messages')}
                onPick={setPicked}
                onEnd={mail.more}
              />
            ) : (
              <p className="mail-empty" role="status">
                {t(emptyText(mail))}
              </p>
            )}
          </div>
          <div className="mail-main">
            {picked ? (
              <Message client={client} id={picked} accounts={accounts} onClose={close} />
            ) : (
              <p className="mail-empty">{t('mail.pick')}</p>
            )}
          </div>
        </div>
      )}
      {dialog && (
        <AccountDialog
          client={client}
          accounts={accounts}
          before={accounts.find((a) => a.id === dialog.id)}
          onClose={() => setDialog(undefined)}
          onDone={mail.retry}
        />
      )}
      {link && <LinkDialog url={link} onClose={() => setLink(undefined)} />}
    </section>
  )
}

type Mail = ReturnType<typeof useMail>

/** Never says there is no mail while an account has not been read. */
function emptyText({ search, state, accounts, account }: Mail) {
  if (search) return search.result ? 'mail.noResults' : search.failed ? 'mail.searchFailed' : 'mail.searching'
  if (state === 'loading') return 'mail.reading'
  const shown = accounts.filter((a) => !account || a.id === account)
  if (state === 'failed' || shown.some((a) => a.state === 'offline' || needsPassword(a))) return 'mail.notRead'
  return shown.some((a) => a.syncing || a.state === 'connecting') ? 'mail.reading' : 'mail.noMail'
}

function Accounts(p: {
  accounts: MailAccount[]
  chosen: string | undefined
  onChoose(id?: string): void
  onEdit(id?: string): void
}) {
  const { t, lang } = useI18n()
  return (
    <nav className="mail-accounts" aria-label={t('mail.accounts')}>
      <button className="mail-account" aria-current={!p.chosen || undefined} onClick={() => p.onChoose()}>
        {t('mail.all')}
      </button>
      {p.accounts.map((a) => {
        const state = stateText(t, lang, a)
        return (
          <div key={a.id} className="mail-account-line">
            <button
              className="mail-account"
              data-account={a.id}
              aria-current={p.chosen === a.id || undefined}
              title={a.address}
              onClick={() => p.onChoose(a.id)}
            >
              <span className="mail-swatch" style={{ background: a.color }} />
              <span className="mail-account-text">
                <span>{a.label}</span>
                {state && <small data-bad={a.state === 'offline' || needsPassword(a) || undefined}>{state}</small>}
              </span>
            </button>
            <button
              className="mail-gear"
              aria-label={t('mail.editOf', { name: a.label })}
              onClick={() => p.onEdit(a.id)}
            >
              <GearIcon size={14} />
            </button>
          </div>
        )
      })}
      <button className="mail-account" onClick={() => p.onEdit()}>
        <PlusIcon size={14} stroke={2.2} />
        {t('mail.add')}
      </button>
    </nav>
  )
}

function Search({ text, onFind }: { text: string; onFind(text: string): void }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(text)
  return (
    <form
      className="mail-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        onFind(draft.trim())
      }}
    >
      <input
        type="search"
        value={draft}
        maxLength={200}
        aria-label={t('mail.search')}
        placeholder={t('mail.search')}
        onChange={(e) => {
          setDraft(e.target.value)
          // Emptying the field goes back to the list.
          if (!e.target.value) onFind('')
        }}
      />
      <button type="submit" disabled={!draft.trim()}>
        {t('mail.find')}
      </button>
    </form>
  )
}

/** What could not be read, next to the mail that could. */
function Problems({ mail, onEdit }: { mail: Mail; onEdit(id: string): void }) {
  const { t, lang } = useI18n()
  const { search, accounts, account } = mail
  const name = (id: string) => accounts.find((a) => a.id === id)?.label ?? ''
  const lines: { id: string; text: string; password?: boolean }[] = []
  if (mail.state === 'failed') lines.push({ id: 'list', text: t('mail.listFailed') })
  if (search?.failed) lines.push({ id: 'search', text: reasonText(t, search.failed) })
  for (const f of search?.result?.failed ?? [])
    lines.push({ id: f.accountId, text: `${name(f.accountId)}: ${t(`mail.failure.${f.failure}`)}` })
  if (!search)
    for (const a of accounts)
      if ((!account || a.id === account) && (a.state === 'offline' || needsPassword(a)))
        lines.push({ id: a.id, text: `${a.label}: ${stateText(t, lang, a)}`, password: needsPassword(a) })
  const more = search?.result?.more ?? []
  return (
    <>
      {lines.map((l) => (
        <div key={l.id} role="status" className="mail-problem">
          <span>{l.text}</span>
          {l.password && <button onClick={() => onEdit(l.id)}>{t('mail.reconnect')}</button>}
          {(l.id === 'list' || l.id === 'search') && <button onClick={mail.retry}>{t('mail.retry')}</button>}
        </div>
      ))}
      {more.length > 0 && (
        <div className="mail-note">{t('mail.moreResults', { names: more.map(name).join(', ') })}</div>
      )}
    </>
  )
}

function Blank({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="mail-blank">
      <strong>{title}</strong>
      <p>{text}</p>
      {children}
    </div>
  )
}
