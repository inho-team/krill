import { Copy, GitFork, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { ApiFailure } from '../api/client.js'
import type { Pane, PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { forkSource, forkRequest, type Fork } from './session-fork.js'
import './fork-dialog.css'

type Props = { store: PitterStore; pane: Pane; source: Fork; done(): void }

function sourceChanged(store: PitterStore, pane: Pane, source: Fork) {
  const { hostId, target } = source
  if (!target) return true
  const current = forkSource(store, pane)
  return (
    current.hostId !== hostId ||
    current.terminalId !== source.terminalId ||
    current.worktreeId !== source.worktreeId ||
    current.target?.repoId !== target.repoId ||
    current.target.baseBranch !== target.baseBranch
  )
}

export function ForkDialog({ store, pane, source, done }: Props) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const busy = useRef(false)
  const [sending, setSending] = useState(false)
  const [created, setCreated] = useState(false)
  const [error, setError] = useState('')
  const [requestId, setRequestId] = useState('')
  const { hostId, target, prompt, agent } = source
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt)
      store.notify(t('fork.copied'), 'info')
      if (dialog.current) done()
    } catch {
      setError(t('notes.copyFailed'))
    }
  }
  const create = async () => {
    if (!target || created) return
    const replay = !!requestId
    if (!replay && sourceChanged(store, pane, source)) {
      setError(t('fork.changed'))
      return
    }
    const id = requestId || crypto.randomUUID()
    const made = await store.client.worktrees.create(hostId, forkRequest(source, id, replay)).catch((e: unknown) => {
      const code = e instanceof ApiFailure ? e.error.code : 'outcome_unknown'
      setRequestId(code === 'request_gone' || (!replay && code !== 'outcome_unknown') ? '' : id)
      if (code === 'request_gone') setError(t('wt.createGone'))
      else if (code === 'outcome_unknown') setError(t('wt.createUnknown'))
      else setError(String(e instanceof Error ? e.message : e))
    })
    if (!made) return
    setCreated(true)
    await store.refreshTree(hostId)
    if (made.setupSkipped) store.notify(t('wt.setupSkipped'))
    if (made.baseChanged) store.notify(t('wt.baseChanged', { base: target.baseBranch }))
    if (!dialog.current) {
      store.notify(t('fork.created'), 'info')
      return
    }
    const ref = { hostId, worktreeId: made.worktreeId }
    store.selectWorktree(ref)
    const state = store.get()
    if (
      agent &&
      !state.disconnected &&
      state.agentsAvailable[hostId]?.includes(agent) &&
      state.hosts.some((h) => h.id === hostId && h.state === 'connected')
    ) {
      done()
      store.startAgent(ref, agent, prompt)
    } else if (!agent) await copy()
  }
  const run = async (action: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    setSending(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      busy.current = false
      setSending(false)
    }
  }
  return (
    <dialog
      className="fork-dialog"
      ref={dialog}
      aria-label={t('fork.title')}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy.current) done()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <h3>{t('fork.title')}</h3>
        <button type="button" disabled={sending} aria-label={t('add.cancel')} onClick={done}>
          <X size={16} />
        </button>
      </header>
      <p>{t(agent ? 'fork.desc' : 'fork.shell')}</p>
      <section>
        <GitFork size={16} aria-hidden />
        <div>
          <strong>{t('fork.top')}</strong>
          <p>
            {t(created ? 'fork.created' : !target ? 'fork.unavailable' : agent ? 'fork.detail' : 'fork.shellDetail')}
          </p>
        </div>
      </section>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={sending} onClick={() => void run(copy)}>
          <Copy size={16} aria-hidden />
          {t('fork.copyDraft')}
        </button>
        {!created && (
          <button type="button" disabled={sending || !target} onClick={() => void run(create)}>
            <GitFork size={16} aria-hidden />
            {t(sending ? 'fork.creating' : requestId ? 'wt.check' : 'fork.create')}
          </button>
        )}
      </footer>
    </dialog>
  )
}
