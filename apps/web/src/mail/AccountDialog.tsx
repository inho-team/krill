import { TAB_COLORS, type MailAccount, type MailProvider } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import type { MailClient } from '../api/mail.js'
import '../connections/connections.css'
import { useReturnFocus } from '../connections/use-return-focus.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { TextInput } from '../theme/field.js'
import { FieldGroup } from '../theme/form.js'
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
      {...(error ? { alert: error } : {})}
      footer={
        <>
          {before && (
            <button
              className="ui-btn danger"
              style={{ marginRight: 'auto' }}
              disabled={busy}
              onClick={() => setRemoving(true)}
            >
              {t('mail.remove')}
            </button>
          )}
          <button className="ui-btn" onClick={onClose}>
            {t('add.cancel')}
          </button>
          <button className="ui-btn primary" disabled={!ok} onClick={save}>
            {t(busy ? 'mail.checking' : before ? 'mail.saveAccount' : 'mail.connect')}
          </button>
        </>
      }
    >
      <form
        className="ui-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {before ? <p className="ui-hint">{before.address}</p> : <Service value={provider} pick={setProvider} />}
        <div className="mail-prepare">
          <span>{t(`mail.prepare.${provider}`)}</span>
          <Help provider={provider}>{t('mail.prepare.open')}</Help>
        </div>
        {!before && (
          <TextInput
            raw
            inputMode="email"
            label={t('mail.address')}
            value={address}
            onChange={setAddress}
            maxLength={254}
            autoFocus
            placeholder="me@example.com"
          />
        )}
        <TextInput
          type="password"
          label={t('mail.password')}
          hint={t(mayKeep ? 'mail.keepPassword' : 'mail.passwordHint')}
          value={password}
          onChange={setPassword}
          maxLength={256}
        />
        <TextInput
          label={t('mail.label')}
          hint={t('mail.labelHint')}
          value={label}
          onChange={setLabel}
          maxLength={40}
          placeholder={mail.slice(0, 40)}
        />
        <Colors value={color} pick={setColor} />
        <Notes before={before} />
        <button type="submit" hidden />
      </form>
    </DialogFrame>
  )
}

function blank(accounts: MailAccount[]): Pick<MailAccount, 'provider' | 'address' | 'label' | 'color'> {
  const unused = TAB_COLORS.find(([, c]) => accounts.every((a) => a.color !== c)) ?? TAB_COLORS[0]!
  return { provider: 'gmail', address: '', label: '', color: unused[1] }
}

function Service({ value, pick }: { value: MailProvider; pick(provider: MailProvider): void }) {
  const { t } = useI18n()
  return (
    <FieldGroup single label={t('mail.service')}>
      <div role="radiogroup" aria-label={t('mail.service')} className="cn-choice">
        {PROVIDERS.map((p) => (
          <label key={p}>
            <input type="radio" name="provider" checked={value === p} onChange={() => pick(p)} />
            {t(`mail.provider.${p}`)}
          </label>
        ))}
      </div>
    </FieldGroup>
  )
}

function Colors({ value, pick }: { value: string; pick(color: string): void }) {
  const { t } = useI18n()
  return (
    <FieldGroup single label={t('mail.color')}>
      <div role="radiogroup" aria-label={t('mail.color')} className="cn-colors">
        {TAB_COLORS.map(([name, color]) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={value === color}
            aria-label={t(`tabs.color.${name}`)}
            title={t(`tabs.color.${name}`)}
            className="cn-color"
            style={{ background: color }}
            onClick={() => pick(color)}
          />
        ))}
      </div>
    </FieldGroup>
  )
}

function Notes({ before }: { before: MailAccount | undefined }) {
  const { t } = useI18n()
  if (!before) return <p className="ui-hint">{t('mail.readOnly')}</p>
  return before.temporary ? <p className="ui-hint">{t('mail.temporary')}</p> : null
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
      {...(p.error ? { alert: p.error } : {})}
      footer={
        <>
          <button className="ui-btn" autoFocus onClick={p.onBack}>
            {t('add.cancel')}
          </button>
          <button className="ui-btn danger" disabled={p.busy} onClick={p.onRemove}>
            {t('mail.remove')}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <p style={{ margin: 0 }}>{t('mail.remove.text')}</p>
        <Help provider={p.before.provider}>{t('mail.remove.revoke')}</Help>
      </div>
    </DialogFrame>
  )
}

const Help = ({ provider, children }: { provider: MailProvider; children: ReactNode }) => (
  <a className="mail-help" href={HELP[provider]} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
)
