import { TAB_COLORS, type MailAccount, type MailProvider } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import type { MailClient } from '../api/mail.js'
import '../connections/connections.css'
import { useReturnFocus } from '../connections/use-return-focus.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame, input } from '../team/DialogFrame.js'
import { Button, CloseButton } from '../worktree/Frame.js'
import { needsPassword, reasonOf, reasonText } from './reason.js'

/** Where each service makes app passwords. */
const HELP: Record<MailProvider, string> = {
  gmail: 'https://myaccount.google.com/apppasswords',
  naver: 'https://nid.naver.com/user2/help/myInfoV2?m=viewSecurity',
}
const PROVIDERS = Object.keys(HELP) as MailProvider[]

type Props = {
  client: MailClient
  accounts: MailAccount[]
  /** The account to change. Absent for a new one. */
  before?: MailAccount | undefined
  onClose(): void
  onDone(): void
}

/** Connects an account, or changes its label, color and app password. Saved only after the service accepted it. */
export function AccountDialog({ client, accounts, before, onClose, onDone }: Props) {
  const { t } = useI18n()
  const [first] = useState(() => before ?? blank(accounts))
  const [provider, setProvider] = useState(first.provider)
  const [address, setAddress] = useState(first.address)
  const [password, setPassword] = useState('')
  const [label, setLabel] = useState(first.label)
  const [color, setColor] = useState(first.color)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string>()
  useReturnFocus()
  const secret = password.trim()
  const mail = address.trim()
  const mayKeep = !!before && !needsPassword(before)
  const ok = !busy && (!!secret || mayKeep) && !!(before ? label.trim() : mail)
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
      onDone()
      onClose()
    } catch (e) {
      setError(reasonText(t, reasonOf(e)))
      // Everything but the password stays, so only that is typed again.
      setPassword('')
      setBusy(false)
    }
  }
  const save = () => {
    if (!ok) return
    const look = { label: label.trim() || mail.slice(0, 40), color }
    void run(() =>
      before
        ? client.update(before.id, { ...look, ...(secret ? { password: secret } : {}) })
        : client.create({ provider, address: mail, password: secret, ...look }),
    )
  }
  if (before && removing)
    return (
      <RemoveDialog
        before={before}
        busy={busy}
        error={error}
        onBack={() => setRemoving(false)}
        onRemove={() => void run(() => client.remove(before.id))}
      />
    )
  return (
    <DialogFrame
      title={t(before ? 'mail.edit' : 'mail.add')}
      maxWidth={520}
      zIndex={40}
      onClose={onClose}
      footer={
        <>
          {before && (
            <span style={{ marginRight: 'auto' }}>
              <Button phone={false} disabled={busy} onClick={() => setRemoving(true)}>
                {t('mail.remove')}
              </Button>
            </span>
          )}
          <CloseButton phone={false} onClose={onClose} />
          <Button phone={false} kind="primary" disabled={!ok} onClick={save}>
            {t(busy ? 'mail.checking' : before ? 'mail.saveAccount' : 'mail.connect')}
          </Button>
        </>
      }
    >
      <form
        className="cn-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {!before && (
          <div role="radiogroup" aria-label={t('mail.service')} className="cn-choice">
            {PROVIDERS.map((p) => (
              <label key={p}>
                <input type="radio" name="provider" checked={provider === p} onChange={() => setProvider(p)} />
                {t(`mail.provider.${p}`)}
              </label>
            ))}
          </div>
        )}
        <div className="mail-prepare">
          <span>{t(`mail.prepare.${provider}`)}</span>
          <Help provider={provider}>{t('mail.prepare.open')}</Help>
        </div>
        {before ? (
          <p className="cn-hint">{before.address}</p>
        ) : (
          <Field label={t('mail.address')}>
            <input
              type="email"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={254}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="me@example.com"
              style={input}
            />
          </Field>
        )}
        <Field label={t('mail.password')} hint={t(mayKeep ? 'mail.keepPassword' : 'mail.passwordHint')}>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={256}
            // Keeps the browser from offering to save it.
            autoComplete="new-password"
            style={input}
          />
        </Field>
        <Field label={t('mail.label')} hint={t('mail.labelHint')}>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={40}
            autoComplete="off"
            placeholder={mail.slice(0, 40)}
            style={input}
          />
        </Field>
        <div role="radiogroup" aria-label={t('mail.color')} className="cn-colors">
          {TAB_COLORS.map(([name, value]) => (
            <input
              key={value}
              type="radio"
              name="color"
              className="mail-color"
              aria-label={t(`mail.color.${name}`)}
              checked={color === value}
              onChange={() => setColor(value)}
              style={{ background: value }}
            />
          ))}
        </div>
        <Notes before={before} />
        {error && <Failed>{error}</Failed>}
        <button type="submit" hidden />
      </form>
    </DialogFrame>
  )
}

function blank(accounts: MailAccount[]): Pick<MailAccount, 'provider' | 'address' | 'label' | 'color'> {
  const unused = TAB_COLORS.find(([, c]) => accounts.every((a) => a.color !== c)) ?? TAB_COLORS[0]!
  return { provider: 'gmail', address: '', label: '', color: unused[1] }
}

function Notes({ before }: { before: MailAccount | undefined }) {
  const { t } = useI18n()
  if (!before) return <p className="cn-hint">{t('mail.readOnly')}</p>
  return before.temporary ? <p className="cn-hint">{t('mail.temporary')}</p> : null
}

function RemoveDialog(p: {
  before: MailAccount
  busy: boolean
  error: string | undefined
  onBack(): void
  onRemove(): void
}) {
  const { t } = useI18n()
  return (
    <DialogFrame
      title={t('mail.remove.title', { name: p.before.label })}
      maxWidth={460}
      zIndex={41}
      onClose={p.onBack}
      footer={
        <>
          <CloseButton phone={false} autoFocus onClose={p.onBack} />
          <Button phone={false} kind="danger" disabled={p.busy} onClick={p.onRemove}>
            {t('mail.remove')}
          </Button>
        </>
      }
    >
      <div className="cn-form">
        <p>{t('mail.remove.text')}</p>
        <Help provider={p.before.provider}>{t('mail.remove.revoke')}</Help>
        {p.error && <Failed>{p.error}</Failed>}
      </div>
    </DialogFrame>
  )
}

function Field(p: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="cn-field">
      <span className="cn-label">{p.label}</span>
      {p.children}
      {p.hint && <span className="cn-hint">{p.hint}</span>}
    </label>
  )
}
const Failed = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="cn-error">
    {children}
  </div>
)
const Help = ({ provider, children }: { provider: MailProvider; children: ReactNode }) => (
  <a href={HELP[provider]} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
)
