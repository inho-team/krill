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
import { useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { TextArea, TextInput } from '../theme/field.js'
import { FieldGroup } from '../theme/form.js'
import { Select, Suggest } from '../theme/pick.js'
import './connections.css'
import { useReturnFocus } from './use-return-focus.js'

const AUTHS: ConnectionAuth[] = ['password', 'key', 'agent', 'keyboard']

/** 연결 만들기와 고치기. 저장한 비밀값은 다시 보이지 않는다. */
export function ConnectionDialog({ store, id }: { store: PitterStore; id?: string | undefined }) {
  const { t } = useI18n()
  const all = usePitter(store, (s) => s.ssh.connections)
  // 창을 연 때의 값에서 고친다. 그사이 목록이 바뀌어도 적던 것을 잃지 않는다.
  const [before] = useState(() => all.find((c) => c.id === id))
  const [d, setDraft] = useState<ConnectionDraft>(() => connectionDraftOf(before))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useReturnFocus()
  const put = (patch: Partial<ConnectionDraft>) => setDraft((x) => ({ ...x, ...patch }))
  const text = (name: 'name' | 'host' | 'port' | 'user' | 'keyPath') => ({
    value: d[name],
    onChange: (value: string) => put({ [name]: value }),
    raw: true,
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
      {...(error ? { alert: error } : {})}
      footer={
        <>
          <button className="ui-btn" onClick={close}>
            {t('member.cancel')}
          </button>
          <button className="ui-btn primary" disabled={!ok} onClick={() => void save()}>
            {t('ssh.save')}
          </button>
        </>
      }
    >
      <form
        className="ui-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <TextInput
          {...text('name')}
          label={t('ssh.name')}
          maxLength={80}
          autoFocus
          placeholder={t('ssh.namePlaceholder')}
        />
        <div className="cn-pair">
          <TextInput
            {...text('host')}
            label={t('ssh.host')}
            maxLength={253}
            inputMode="url"
            placeholder="server.example.com"
          />
          <TextInput {...text('port')} label={t('ssh.port')} maxLength={5} inputMode="numeric" />
        </div>
        <TextInput {...text('user')} label={t('ssh.user')} maxLength={64} />
        <Select<ConnectionAuth>
          label={t('ssh.auth')}
          hint={t(`ssh.auth.${d.auth}.hint`)}
          value={d.auth}
          onChange={(auth) => put({ auth })}
          options={AUTHS.map((x) => ({ value: x, label: t(`ssh.auth.${x}`) }))}
        />
        {d.auth === 'key' && <KeyFields d={d} put={put} before={before} path={text('keyPath')} />}
        {(d.auth === 'password' || d.auth === 'key') && <SecretField d={d} put={put} before={before} />}
        <Select
          label={t('ssh.via')}
          hint={d.via && t('ssh.viaHint')}
          value={d.via}
          onChange={(via) => put({ via })}
          options={[
            { value: '', label: t('ssh.viaNone') },
            ...all.filter((c) => c.id !== before?.id).map((c) => ({ value: c.id, label: c.name, sub: c.host })),
          ]}
        />
        <Suggest
          label={t('ssh.group')}
          value={d.group}
          onChange={(group) => put({ group })}
          options={groups}
          maxLength={80}
          placeholder={t('ssh.groupPlaceholder')}
        />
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
}

function KeyFields({
  d,
  put,
  before,
  path,
}: Part & { path: { value: string; onChange(v: string): void; raw: boolean } }) {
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
        <TextInput
          {...path}
          label={t('ssh.keyPath')}
          hint={t('ssh.keyPathHint')}
          maxLength={1024}
          placeholder="~/.ssh/id_ed25519"
        />
      ) : (
        <TextArea
          raw
          label={t('ssh.privateKey')}
          hint={saved && t('ssh.savedHint')}
          value={d.privateKey}
          onChange={(privateKey) => put({ privateKey })}
          maxLength={32 * 1024}
          rows={4}
          placeholder={saved ? t('ssh.savedPlaceholder') : '-----BEGIN OPENSSH PRIVATE KEY-----'}
        />
      )}
    </>
  )
}

/** 비밀번호나 개인 키의 암호. 비워 두면 붙을 때마다 묻는다. */
function SecretField({ d, put, before }: Part) {
  const { t } = useI18n()
  const name = d.auth === 'key' ? 'passphrase' : 'password'
  const saved = before?.saved[name] === true
  return (
    <>
      <TextInput
        type="password"
        label={t(`ssh.${name}`)}
        hint={t(saved ? 'ssh.savedHint' : `ssh.${name}Hint`)}
        value={d[name]}
        disabled={saved && d.forget}
        onChange={(value) => put({ [name]: value })}
        maxLength={1024}
        placeholder={saved ? t('ssh.savedPlaceholder') : ''}
      />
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
    <FieldGroup single label={t('ssh.color')}>
      <div role="radiogroup" aria-label={t('ssh.color')} className="cn-colors">
        {one('none')}
        {TAB_COLORS.map(([name, color]) => one(name, color))}
      </div>
    </FieldGroup>
  )
}
