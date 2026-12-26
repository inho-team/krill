import type { OnConflict, RemoveCount, TransferCreate, TransferDirection, TransferPlan } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { useReturnFocus } from '../connections/use-return-focus.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { Button, CloseButton, fieldOf } from '../worktree/Frame.js'
import { useFailureText } from './failure.js'
import { modeText, sizeText } from './listing.js'

/** A dialog that confirms and sends once. On failure, shows the reason and stays open. */
function Ask(p: {
  title: string
  action: string
  danger?: boolean
  ready: boolean
  /** For irreversible actions such as deleting, cancel is the default. */
  cancelFirst?: boolean
  onClose(): void
  onDo(): Promise<void>
  children: ReactNode
}) {
  const failure = useFailureText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useReturnFocus()
  const run = async () => {
    if (busy || !p.ready) return
    setBusy(true)
    setError(undefined)
    try {
      await p.onDo()
      p.onClose()
    } catch (e) {
      if (!isDeclined(e)) setError(failure(e))
      setBusy(false)
    }
  }
  return (
    <DialogFrame
      title={p.title}
      maxWidth={480}
      zIndex={40}
      onClose={p.onClose}
      footer={
        <>
          <CloseButton phone={false} autoFocus={p.cancelFirst === true} onClose={p.onClose} />
          <Button
            phone={false}
            kind={p.danger ? 'danger' : 'primary'}
            disabled={busy || !p.ready}
            onClick={() => void run()}
          >
            {p.action}
          </Button>
        </>
      }
    >
      <form
        className="cn-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        {p.children}
        {error && (
          <div role="alert" className="cn-error">
            {error}
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </DialogFrame>
  )
}

const plain = { autoCapitalize: 'off', autoCorrect: 'off', autoComplete: 'off', spellCheck: false } as const

export function NameDialog(p: {
  title: string
  action: string
  name: string
  folder?: boolean
  onClose(): void
  onSave(name: string): Promise<void>
}) {
  const { t } = useI18n()
  const [name, setName] = useState(p.name)
  const bad = name.includes('/') || name === '.' || name === '..'
  return (
    <Ask
      title={p.title}
      action={p.action}
      ready={!!name.trim() && !bad && name !== p.name}
      onClose={p.onClose}
      onDo={() => p.onSave(name)}
    >
      <label className="cn-field">
        <span className="cn-label">{t('rf.name')}</span>
        <input
          autoFocus
          value={name}
          maxLength={255}
          {...plain}
          onFocus={(e) => {
            // Selects only the name, leaving out the extension.
            const dot = p.folder ? -1 : p.name.lastIndexOf('.')
            e.target.setSelectionRange(0, dot > 0 ? dot : p.name.length)
          }}
          onChange={(e) => setName(e.target.value)}
          style={fieldOf(false)}
        />
        {bad && <span className="cn-hint">{t('rf.badName')}</span>}
      </label>
    </Ask>
  )
}

const WHO = ['rf.mode.owner', 'rf.mode.group', 'rf.mode.others'] as const
const WHAT = ['rf.mode.read', 'rf.mode.write', 'rf.mode.run'] as const

export function ModeDialog(p: { name: string; mode: number; onClose(): void; onSave(mode: number): Promise<void> }) {
  const { t } = useI18n()
  const [mode, setMode] = useState(p.mode)
  return (
    <Ask
      title={t('rf.mode')}
      action={t('rf.mode.save')}
      ready={mode !== p.mode}
      onClose={p.onClose}
      onDo={() => p.onSave(mode)}
    >
      <strong className="cn-name">{p.name}</strong>
      <table className="rf-modes">
        <thead>
          <tr>
            <td />
            {WHAT.map((x) => (
              <th key={x} scope="col">
                {t(x)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WHO.map((who, row) => (
            <tr key={who}>
              <th scope="row">{t(who)}</th>
              {WHAT.map((what, col) => {
                const bit = 1 << (8 - row * 3 - col)
                return (
                  <td key={what}>
                    <input
                      type="checkbox"
                      aria-label={`${t(who)} · ${t(what)}`}
                      checked={(mode & bit) !== 0}
                      onChange={() => setMode(mode ^ bit)}
                    />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <span className="mono cn-hint">
        {modeText(mode)} · {mode.toString(8).padStart(3, '0')}
      </span>
    </Ask>
  )
}

export function RemoveDialog(p: {
  server: string
  production: boolean
  paths: string[]
  count: RemoveCount
  onClose(): void
  onRemove(confirm?: string): Promise<void>
}) {
  const { t } = useI18n()
  const [typed, setTyped] = useState('')
  const { count } = p
  const need = count.confirm
  const parts = [
    count.folders && t('rf.count.folders', { n: count.folders }),
    count.files && t('rf.count.files', { n: count.files }),
    count.links && t('rf.count.links', { n: count.links }),
  ].filter(Boolean)
  const total = `${parts.join(', ')} · ${sizeText(count.bytes)}`
  return (
    <Ask
      title={t('rf.remove')}
      action={t('rf.remove')}
      danger
      cancelFirst={need === undefined}
      ready={need === undefined || typed.normalize('NFC') === need.normalize('NFC')}
      onClose={p.onClose}
      onDo={() => p.onRemove(need)}
    >
      <div className="rf-target">
        <strong className="cn-name">{p.server}</strong>
        {p.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
      </div>
      <ul className="rf-paths mono">
        {p.paths.slice(0, 20).map((x) => (
          <li key={x}>{x}</li>
        ))}
        {p.paths.length > 20 && <li>{t('rf.more', { n: p.paths.length - 20 })}</li>}
      </ul>
      <span>
        {count.more ? t('rf.count.atLeast', { total }) : total}
        <br />
        {t('rf.removeBody')}
      </span>
      {need !== undefined && (
        <label className="cn-field">
          <span className="cn-label">{t('rf.removeType', { name: need })}</span>
          <input
            autoFocus
            className="mono"
            value={typed}
            {...plain}
            onChange={(e) => setTyped(e.target.value)}
            style={fieldOf(false)}
          />
        </label>
      )}
    </Ask>
  )
}

type Choice = Pick<TransferCreate, 'onConflict' | 'each'>
const HOW: OnConflict[] = ['skip', 'rename', 'overwrite']

/** Asks about all clashing names at once before starting. Skip is the default, so pressing Enter does not overwrite. */
export function ConflictDialog(p: {
  plan: TransferPlan
  direction: TransferDirection
  production: boolean
  onClose(): void
  onStart(choice: Choice): Promise<void>
}) {
  const { t } = useI18n()
  const { plan } = p
  const [all, setAll] = useState<OnConflict>('skip')
  const [each, setEach] = useState<Record<string, OnConflict>>({})
  const howOf = (x: TransferPlan['names'][number]) => each[x.path] ?? (x.blocked && all === 'overwrite' ? 'skip' : all)
  const start = () =>
    p.onStart({ onConflict: all, each: Object.fromEntries(plan.names.map((x) => [x.path, howOf(x)])) })
  return (
    <Ask
      title={t('rf.conflict', { n: plan.conflicts })}
      action={t(p.direction === 'up' ? 'rf.upload' : 'rf.download')}
      danger={all === 'overwrite' && p.production && p.direction === 'up'}
      ready
      onClose={p.onClose}
      onDo={start}
    >
      <span>{t('rf.conflictBody', { files: plan.files, size: sizeText(plan.bytes) })}</span>
      <fieldset className="rf-how">
        <legend className="cn-label">{t('rf.conflictAll')}</legend>
        {HOW.map((how) => (
          <label key={how}>
            <input
              type="radio"
              name="rf-how"
              autoFocus={how === 'skip'}
              checked={all === how}
              onChange={() => {
                setAll(how)
                setEach({})
              }}
            />
            {t(`rf.how.${how}`)}
          </label>
        ))}
      </fieldset>
      <ul className="rf-conflicts" aria-label={t('rf.conflictEach')}>
        {plan.names.map((x) => (
          <li key={x.path}>
            <span className="mono">
              {x.path}
              {x.blocked && <small>{t('rf.blocked')}</small>}
            </span>
            <select
              aria-label={x.path}
              value={howOf(x)}
              onChange={(e) => setEach({ ...each, [x.path]: e.target.value as OnConflict })}
            >
              {HOW.filter((how) => !x.blocked || how !== 'overwrite').map((how) => (
                <option key={how} value={how}>
                  {t(`rf.how.${how}`)}
                </option>
              ))}
            </select>
          </li>
        ))}
        {plan.conflicts > plan.names.length && (
          <li>{t('rf.conflictMore', { n: plan.conflicts - plan.names.length })}</li>
        )}
      </ul>
    </Ask>
  )
}
