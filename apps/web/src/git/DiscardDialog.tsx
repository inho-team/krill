import type { DiscardableChange, GitChange } from '@pitter/protocol'
import { useCallback, useEffect, useState } from 'react'
import { ApiFailure, type PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Button, CloseButton, Frame } from '../worktree/Frame.js'
import { STATUS_COLOR } from './ChangeRow.js'

type At = Pick<GitChange, 'path' | 'area'>
const keyOf = (c: At) => `${c.area}:${c.path}`
/** Discarding removes the file itself from disk. */
const vanishes = (c: GitChange) => c.status === 'U' || c.status === 'A' || c.status === 'C'

/** Choose the changes to discard, check their names, then discard. If a file changed after the check, the server does not discard it. */
export function DiscardDialog(p: {
  client: PitterClient
  worktree: WorktreeRef
  /** The changes selected at first. */
  first?: At | undefined
  phone?: boolean | undefined
  /** Rereads the state after discarding. */
  onDone(): void
  notify(e: unknown): void
  onClose(): void
}) {
  const { t } = useI18n()
  const { client, phone = false } = p
  const { hostId, worktreeId } = p.worktree
  const [files, setFiles] = useState<DiscardableChange[]>()
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(p.first ? [keyOf(p.first)] : []))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const load = useCallback(
    () =>
      client.git.discardable(hostId, worktreeId).then(
        (r) => setFiles(r.files),
        (e: unknown) => setError((e as Error).message),
      ),
    [client, hostId, worktreeId],
  )
  useEffect(() => void load(), [load])

  const chosen = (files ?? []).filter((f) => picked.has(keyOf(f)))
  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(picked)
    for (const k of keys)
      if (on) next.add(k)
      else next.delete(k)
    setPicked(next)
  }
  const discard = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const r = await client.git.discard(hostId, {
        worktree: worktreeId,
        files: chosen.map(({ path, area, token }) => ({ path, area, token })),
      })
      p.onDone()
      if (r.state === 'changed') {
        // Keeps only unchanged files selected. Changed files must be reviewed and selected again.
        const before = new Map(chosen.map((f) => [keyOf(f), f.token]))
        setPicked(new Set(r.files.filter((f) => before.get(keyOf(f)) === f.token).map(keyOf)))
        setFiles(r.files)
        setError(t('discard.changed'))
        return
      }
      if (r.kept.length) p.notify(new Error(t('discard.kept', { files: r.kept.join(', ') })))
      p.onClose()
    } catch (e) {
      p.onDone()
      const known = e instanceof ApiFailure && e.error.code !== 'outcome_unknown'
      setError(known ? e.message : t('discard.unknown'))
      await load()
    } finally {
      setBusy(false)
    }
  }

  const group = (title: string, list: DiscardableChange[], danger: boolean) => {
    if (!list.length) return null
    const keys = list.map(keyOf)
    const all = keys.every((k) => picked.has(k))
    return (
      <fieldset disabled={busy} style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
        <legend style={{ padding: 0, fontSize: 12.5, color: danger ? 'var(--redtext)' : 'var(--text3)' }}>
          {title}
        </legend>
        {list.length > 1 && (
          <label style={{ ...row(phone), color: 'var(--muted)' }}>
            <input type="checkbox" checked={all} onChange={() => toggle(keys, !all)} style={box(phone)} />
            {t('discard.all', { n: list.length })}
          </label>
        )}
        {list.map((f) => (
          <label key={keyOf(f)} className="mono" style={row(phone)}>
            <input
              type="checkbox"
              checked={picked.has(keyOf(f))}
              onChange={(e) => toggle([keyOf(f)], e.target.checked)}
              style={box(phone)}
            />
            <span style={{ flex: 'none', width: 10, color: STATUS_COLOR[f.status] }}>
              {f.status === 'U' ? 'A' : f.status}
            </span>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              {f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
            </span>
            {f.area === 'staged' && (
              <span style={{ flex: 'none', fontSize: 11, color: 'var(--muted)' }}>{t('discard.staged')}</span>
            )}
          </label>
        ))}
      </fieldset>
    )
  }

  return (
    <Frame
      title={t('discard.title')}
      phone={phone}
      onClose={p.onClose}
      footer={
        <>
          <CloseButton phone={phone} autoFocus onClose={p.onClose} />
          <Button phone={phone} kind="danger" disabled={busy || !chosen.length} onClick={() => void discard()}>
            {busy ? t('discard.busy') : t('discard.do', { n: chosen.length })}
          </Button>
        </>
      }
    >
      {error && (
        <span role="alert" style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
      {!files ? (
        !error && <span style={{ fontSize: 13.5, color: 'var(--muted)' }}>{t('discard.checking')}</span>
      ) : files.length === 0 ? (
        <span style={{ fontSize: 13.5 }}>{t('discard.none')}</span>
      ) : (
        <>
          <span style={{ fontSize: 13.5, lineHeight: 1.5 }}>{t('discard.lead')}</span>
          {group(
            t('discard.restore'),
            files.filter((f) => !vanishes(f)),
            false,
          )}
          {group(t('discard.delete'), files.filter(vanishes), true)}
        </>
      )}
    </Frame>
  )
}

const row = (phone: boolean) =>
  ({ display: 'flex', alignItems: 'center', gap: 10, minHeight: phone ? 44 : 28, fontSize: 12.5 }) as const
const box = (phone: boolean) =>
  ({ flex: 'none', width: phone ? 20 : 15, height: phone ? 20 : 15, accentColor: 'var(--accent)' }) as const
