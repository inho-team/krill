import { forgetWorkspace } from '../git/kept.js'
import { needsForce, type RemovalCheck } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure } from '../api/client.js'
import { refusedText } from '../api/daemon-failure.js'
import { unsaved } from '../api/drafts.js'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n, type Translate, serverText } from '../i18n/index.js'
import { Button, CloseButton, fieldOf, Frame } from './Frame.js'

/** The worktree to remove. */
export type WorktreeAt = WorktreeRef & { name: string }

/** What will be lost, one line each. A few files are shown by name. */
function losses(c: RemovalCheck, deleteBranch: boolean, t: Translate): { text: string; files?: string[] }[] {
  const out: { text: string; files?: string[] }[] = []
  if (c.changes > 0) out.push({ text: t('wt.lost.changes', { n: c.changes }) })
  if (c.localOnly && c.localOnly.count > 0)
    out.push({ text: t('wt.lost.localOnly', { n: c.localOnly.count }), files: c.localOnly.samples.slice(0, 5) })
  if (!c.complete || !c.localOnly?.complete) out.push({ text: t('wt.lost.unknown') })
  if (c.branch === null) {
    if (c.unpushed !== 0) out.push({ text: t('wt.lost.detached') })
  } else if (deleteBranch) {
    if (c.unpushed === null) out.push({ text: t('wt.lost.noUpstream') })
    else if (c.unpushed > 0) out.push({ text: t('wt.lost.unpushed', { n: c.unpushed }) })
  }
  return out
}

/** Shows what will be lost and removes the worktree. If it changed after the check, the server does not remove it and returns the new state. */
export function RemoveWorktreeDialog(p: { store: PitterStore; at: WorktreeAt; phone?: boolean; onClose(): void }) {
  const { t } = useI18n()
  const { store, phone = false, onClose } = p
  const { hostId, worktreeId, name } = p.at
  const [check, setCheck] = useState<RemovalCheck>()
  const [deleteBranch, setDeleteBranch] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])

  const load = useCallback(
    () =>
      store.client.worktrees.checkRemoval(hostId, worktreeId).then(
        (c) => {
          setCheck(c)
          setTyped('')
        },
        (e: unknown) => setError((e as Error).message),
      ),
    [store, hostId, worktreeId],
  )
  useEffect(() => void load(), [load])

  const lost = check ? losses(check, deleteBranch, t) : []
  const { drafts } = store.get()
  const unwritten = store.worktreeTabs({ hostId, worktreeId }).filter((id) => unsaved(drafts[id])).length
  if (check && unwritten) lost.push({ text: t('wt.lost.unsaved', { n: unwritten }) })
  const force = !!check && needsForce(check, deleteBranch)
  const ready = !!check && !busy && (!force || typed.trim() === check.name)

  const remove = async () => {
    if (!check) return
    const ref = { hostId, worktreeId }
    const tabs = store.worktreeTabs(ref)
    const closeTabs = () => {
      forgetWorkspace(store.client, { hostId, worktreeId })
      tabs.forEach(store.closeTab)
    }
    const reselect = store.unselectWorktree(ref)
    /** If it fails after the dialog closed, reports it with a notice. */
    const fail = (message: string) => (open.current ? setError(message) : store.notify(new Error(message)))
    const tell = (message: string) => store.notify(new Error(message))
    setBusy(true)
    setError(undefined)
    try {
      const r = await store.client.worktrees.remove(hostId, {
        worktree: worktreeId,
        token: check.token,
        deleteBranch,
        force,
      })
      if (r.state === 'changed') {
        reselect()
        setCheck(r.check)
        setTyped('')
        return fail(t('wt.changed'))
      }
      closeTabs()
      if (r.state === 'removing') tell(t('wt.removing', { name }))
      else if (deleteBranch && r.branch !== 'deleted') tell(t('wt.branchLeft', { branch: check.branch ?? name }))
      if (r.scriptSkipped) tell(t('wt.archiveSkipped'))
      if (r.warning) tell(serverText(r.warning))
      void store.refreshTree(hostId)
      onClose()
    } catch (e) {
      if (isDeclined(e)) return reselect()
      if (e instanceof ApiFailure && e.error.code !== 'outcome_unknown') {
        reselect()
        return fail(refusedText(e.error, t))
      }
      // The answer was lost. If it is gone from the list, it was removed.
      await store.refreshTree(hostId)
      if (!store.hasWorktree(ref)) {
        closeTabs()
        return onClose()
      }
      reselect()
      fail(t('wt.removeUnknown'))
      if (open.current) await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame
      title={t('wt.remove')}
      phone={phone}
      onClose={onClose}
      footer={
        <>
          <CloseButton phone={phone} autoFocus onClose={onClose} />
          {check || !error ? (
            <Button phone={phone} kind="danger" disabled={!ready} onClick={() => void remove()}>
              {busy ? t('wt.deleting') : t('wt.delete')}
            </Button>
          ) : (
            <Button
              phone={phone}
              onClick={() => {
                setError(undefined)
                void load()
              }}
            >
              {t('wt.recheck')}
            </Button>
          )}
        </>
      }
    >
      <span className="mono" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
        {name}
      </span>
      {error && (
        <span role="alert" style={{ ...line, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
      {!check && !error && <span style={{ ...line, color: 'var(--muted)' }}>{t('wt.checking')}</span>}
      {check && (
        <>
          {lost.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {lost.map((l) => (
                <li key={l.text} style={{ ...line, color: 'var(--redtext)' }}>
                  {l.text}
                  {l.files && (
                    <div className="mono" style={{ fontSize: 12, color: 'var(--muted)', overflowWrap: 'anywhere' }}>
                      {l.files.join(', ')}
                      {check.localOnly && check.localOnly.count > l.files.length && ' …'}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <span style={line}>{t('wt.nothingLost')}</span>
          )}
          {check.sessions + check.terminals > 0 && (
            <span style={line}>{t('wt.closes', { sessions: check.sessions, terminals: check.terminals })}</span>
          )}
          {check.branch !== null && (
            <div>
              <label style={{ ...line, display: 'flex', alignItems: 'center', gap: 8, minHeight: phone ? 44 : 24 }}>
                <input
                  type="checkbox"
                  checked={deleteBranch}
                  disabled={busy}
                  onChange={(e) => setDeleteBranch(e.target.checked)}
                  style={{
                    width: phone ? 20 : 15,
                    height: phone ? 20 : 15,
                    flex: 'none',
                    accentColor: 'var(--accent)',
                  }}
                />
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  {t('wt.deleteBranch', { branch: check.branch })}
                </span>
              </label>
              {!deleteBranch && (
                <span style={{ ...line, fontSize: 12, color: 'var(--muted)', overflowWrap: 'anywhere' }}>
                  {t('wt.branchKept', { branch: check.branch })}
                </span>
              )}
            </div>
          )}
          {force && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ ...line, overflowWrap: 'anywhere' }}>{t('wt.typeName', { name: check.name })}</span>
              <input
                value={typed}
                disabled={busy}
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setTyped(e.target.value)}
                style={fieldOf(phone)}
              />
            </label>
          )}
        </>
      )}
    </Frame>
  )
}

const line = { fontSize: 13.5, lineHeight: 1.5 } as const
