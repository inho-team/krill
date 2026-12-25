import {
  canSaveConnection,
  connectionCreateOf,
  connectionDraftOf,
  connectionUpdateOf,
  TAB_COLORS,
  type Connection,
  type ConnectionAuth,
  type ConnectionDraft,
} from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { fieldOf, Button, CloseButton } from '../worktree/Frame.js'
import './connections.css'
import { useReturnFocus } from './use-return-focus.js'

const AUTHS: ConnectionAuth[] = ['password', 'key', 'agent', 'keyboard']

function Field(p: { label: string; hint?: string | undefined; children: ReactNode }) {
  return (
    <label className="cn-field">
      <span className="cn-label">{p.label}</span>
      {p.children}
      {p.hint && <span className="cn-hint">{p.hint}</span>}
    </label>
  )
}

/** 연결 만들기와 고치기. 저장한 비밀값은 다시 보이지 않는다. */
export function ConnectionDialog({ store, id }: { store: PitterStore; id?: string | undefined }) {
  const { t } = useI18n()
  const touch = useCoarsePointer()
  const field = fieldOf(touch)
  const all = usePitter(store, (s) => s.ssh.connections)
  // 창을 연 때의 값에서 고친다. 그사이 목록이 바뀌어도 적던 것을 잃지 않는다.
  const [before] = useState(() => all.find((c) => c.id === id))
  const [d, setDraft] = useState<ConnectionDraft>(() => connectionDraftOf(before))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useReturnFocus()
  const put = (patch: Partial<ConnectionDraft>) => setDraft((x) => ({ ...x, ...patch }))
  const text = (name: 'name' | 'host' | 'port' | 'user' | 'group' | 'keyPath') => ({
    value: d[name],
    onChange: (e: { target: { value: string } }) => put({ [name]: e.target.value }),
    autoCapitalize: 'off',
    autoCorrect: 'off',
    autoComplete: 'off',
    spellCheck: false,
    style: field,
  })
  const close = () => store.editConnection(undefined)
  const ok = canSaveConnection(d, before) && !busy
  const save = async () => {
    if (!ok) return
    setBusy(true)
    setError(undefined)
    try {
      const { connections } = store.client
      await (before
        ? connections.update(before.id, connectionUpdateOf(d, before))
        : connections.create(connectionCreateOf(d)))
      void store.loadConnections()
      close()
    } catch (e) {
      if (!isDeclined(e)) setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const groups = [...new Set(all.flatMap((c) => (c.group ? [c.group] : [])))]
  return (
    <DialogFrame
      title={t(before ? 'ssh.edit' : 'ssh.new')}
      maxWidth={520}
      zIndex={40}
      onClose={close}
      footer={
        <>
          <CloseButton phone={false} onClose={close} />
          <Button phone={false} kind="primary" disabled={!ok} onClick={() => void save()}>
            {t('ssh.save')}
          </Button>
        </>
      }
    >
      <form
        className="cn-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label={t('ssh.name')}>
          <input {...text('name')} maxLength={80} autoFocus placeholder={t('ssh.namePlaceholder')} />
        </Field>
        <div className="cn-pair">
          <Field label={t('ssh.host')}>
            <input {...text('host')} maxLength={253} inputMode="url" placeholder="server.example.com" />
          </Field>
          <Field label={t('ssh.port')}>
            <input {...text('port')} maxLength={5} inputMode="numeric" />
          </Field>
        </div>
        <Field label={t('ssh.user')}>
          <input {...text('user')} maxLength={64} />
        </Field>
        <Field label={t('ssh.auth')} hint={t(`ssh.auth.${d.auth}.hint`)}>
          <select value={d.auth} style={field} onChange={(e) => put({ auth: e.target.value as ConnectionAuth })}>
            {AUTHS.map((x) => (
              <option key={x} value={x}>
                {t(`ssh.auth.${x}`)}
              </option>
            ))}
          </select>
        </Field>
        {d.auth === 'key' && <KeyFields d={d} put={put} before={before} field={field} path={text('keyPath')} />}
        {(d.auth === 'password' || d.auth === 'key') && <SecretField d={d} put={put} before={before} field={field} />}
        <Field label={t('ssh.via')} hint={d.via ? t('ssh.viaHint') : undefined}>
          <select value={d.via} style={field} onChange={(e) => put({ via: e.target.value })}>
            <option value="">{t('ssh.viaNone')}</option>
            {all
              .filter((c) => c.id !== before?.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label={t('ssh.group')}>
          <input {...text('group')} maxLength={80} list="cn-groups" placeholder={t('ssh.groupPlaceholder')} />
          <datalist id="cn-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </Field>
        <Colors value={d.color} pick={(color) => put({ color })} />
        <label className="cn-check">
          <input
            type="checkbox"
            checked={d.production}
            onChange={(e) => put({ production: e.currentTarget.checked })}
          />
          <span>
            {t('ssh.production')}
            <span className="cn-hint">{t('ssh.productionHint')}</span>
          </span>
        </label>
        {error && (
          <div role="alert" className="cn-error">
            {error}
          </div>
        )}
        {/* Enter로도 저장되게 한다. 보이는 단추는 창의 바닥에 있다. */}
        <button type="submit" hidden />
      </form>
    </DialogFrame>
  )
}

type Part = {
  d: ConnectionDraft
  put(patch: Partial<ConnectionDraft>): void
  before: Connection | undefined
  field: React.CSSProperties
}

function KeyFields({ d, put, before, field, path }: Part & { path: React.InputHTMLAttributes<HTMLInputElement> }) {
  const { t } = useI18n()
  const saved = before?.saved.privateKey === true
  return (
    <>
      <div role="radiogroup" aria-label={t('ssh.keyFrom')} className="cn-choice">
        {(['file', 'text'] as const).map((from) => (
          <label key={from}>
            <input type="radio" name="keyFrom" checked={d.keyFrom === from} onChange={() => put({ keyFrom: from })} />
            {t(from === 'file' ? 'ssh.keyFile' : 'ssh.keyText')}
          </label>
        ))}
      </div>
      {d.keyFrom === 'file' ? (
        <Field label={t('ssh.keyPath')} hint={t('ssh.keyPathHint')}>
          <input {...path} maxLength={1024} placeholder="~/.ssh/id_ed25519" />
        </Field>
      ) : (
        <Field label={t('ssh.privateKey')} hint={saved ? t('ssh.savedHint') : undefined}>
          <textarea
            value={d.privateKey}
            onChange={(e) => put({ privateKey: e.target.value })}
            maxLength={32 * 1024}
            rows={4}
            spellCheck={false}
            autoComplete="off"
            placeholder={saved ? t('ssh.savedPlaceholder') : '-----BEGIN OPENSSH PRIVATE KEY-----'}
            className="mono"
            style={{ ...field, height: 'auto', padding: '8px 12px', resize: 'vertical' }}
          />
        </Field>
      )}
    </>
  )
}

/** 비밀번호나 개인 키의 암호. 비워 두면 붙을 때마다 묻는다. */
function SecretField({ d, put, before, field }: Part) {
  const { t } = useI18n()
  const name = d.auth === 'key' ? 'passphrase' : 'password'
  const saved = before?.saved[name] === true
  return (
    <>
      <Field label={t(`ssh.${name}`)} hint={t(saved ? 'ssh.savedHint' : `ssh.${name}Hint`)}>
        <input
          type="password"
          value={d[name]}
          disabled={saved && d.forget}
          onChange={(e) => put({ [name]: e.target.value })}
          maxLength={1024}
          // 이 앱의 비밀번호로 저장하자고 묻지 않게 한다.
          autoComplete="new-password"
          placeholder={saved ? t('ssh.savedPlaceholder') : ''}
          style={field}
        />
      </Field>
      {saved && (
        <label className="cn-check">
          <input
            type="checkbox"
            checked={d.forget}
            onChange={(e) => put({ forget: e.currentTarget.checked, [name]: '' })}
          />
          {t('ssh.forget')}
        </label>
      )}
    </>
  )
}

function Colors({ value, pick }: { value: string | undefined; pick(color: string | undefined): void }) {
  const { t } = useI18n()
  const one = (name: 'none' | (typeof TAB_COLORS)[number][0], color?: string) => (
    <button
      key={name}
      type="button"
      role="radio"
      aria-checked={value === color}
      aria-label={t(`tabs.color.${name}`)}
      title={t(`tabs.color.${name}`)}
      className={color ? 'cn-color' : 'cn-color none'}
      style={color ? { background: color } : undefined}
      onClick={() => pick(color)}
    />
  )
  return (
    <div className="cn-field">
      <span className="cn-label">{t('ssh.color')}</span>
      <div role="radiogroup" aria-label={t('ssh.color')} className="cn-colors">
        {one('none')}
        {TAB_COLORS.map(([name, color]) => one(name, color))}
      </div>
    </div>
  )
}
