import { HandoffPicker, type Destination } from './HandoffPicker.js'
import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { TerminalConversation } from '@pitter/protocol'
import { usePitter, type Pane, type PitterStore } from '../api/store.js'
import { engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { MENU_AGENTS } from './NewTabMenu.js'
import { quickContext } from './quick.js'
import { sameTerminal } from './terminal-history.js'
import { canHandOffFull, handoffPrompt } from './handoff.js'
import './fork-dialog.css'

type Props = { store: PitterStore; pane: Pane; target: TerminalConversation; done(): void }
function useDestination(store: PitterStore, hostId: string, target: TerminalConversation) {
  const available = usePitter(store, (s) => s.agentsAvailable[hostId])
  const agents = MENU_AGENTS.filter((a) => available?.includes(a))
  const [pick, setPick] = useState<Destination>()
  const agent = pick?.agent ?? agents.find((a) => a === target.agent) ?? agents[0]
  const support = usePitter(store, (s) => s.hosts.find((h) => h.id === hostId)?.terminalLaunch)
  const canLaunch = (a: string) => !!support && (a !== 'claude' || support === 'draft-and-submit')
  const selected = pick ?? { agent: agent ?? '' }
  return { pick, setPick, agents, agent, canLaunch, selected }
}

export function HandoffDialog({ store, pane, target, done }: Props) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const { hostId, terminalId } = pane
  const [{ worktreeId }] = useState(() => quickContext(store, pane))
  const { pick, setPick, agents, agent, canLaunch, selected } = useDestination(store, hostId, target)
  const [terminal, setTerminal] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [recovery, setRecovery] = useState<{ prompt: string; handle?: string }>()
  const [initial, setInitial] = useState<TerminalConversation>()
  const [full, setFull] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [slow, setSlow] = useState(false)
  const binding = { sessionId: target.sessionId, incarnation: target.incarnation }
  useLayoutEffect(() => {
    let live = true
    const el = dialog.current!
    el.showModal()
    el.querySelector<HTMLButtonElement>('.handoff-trigger')?.focus()
    void store
      .terminalChat(
        { hostId, terminalId },
        { kind: 'read', binding: { sessionId: target.sessionId, incarnation: target.incarnation } },
      )
      .then((page) => {
        if (!live) return
        if (!page || !sameTerminal(page, target)) setError(t('handoff.changed'))
        else if (!page.items?.length) setError(t('fork.empty'))
        else setInitial(page)
      })
      .catch(() => {
        if (live) setError(t('handoff.changed'))
      })
    return () => {
      live = false
      el.close()
    }
  }, [store, hostId, terminalId, target, t])
  const launch = async (agent: string, worktreeId: string, prompt: string) => {
    const destination = agents.find((a) => a === agent)
    if (!destination || !canLaunch(destination)) throw new Error('changed')
    setLaunching(true)
    try {
      const result = await store.launchTerminalAgent(
        { hostId, worktreeId },
        destination,
        prompt,
        pick?.model,
        pick?.effort,
      )
      if (!dialog.current) {
        store.notify(t('handoff.check'))
        return
      }
      if (!result.delivered) {
        setRecovery({ prompt, handle: result.terminalId })
        return
      }
      done()
      store.attachTerminal(hostId, result.terminalId, agent, worktreeId)
    } catch {
      if (dialog.current) setRecovery({ prompt })
      else store.notify(t('handoff.check'))
    } finally {
      setLaunching(false)
    }
  }
  const start = async () => {
    if (!initial || !agent || !worktreeId || pending) return
    setPending(true)
    setError('')
    const timer = setTimeout(() => setSlow(true), 200)
    try {
      const prompt = await handoffPrompt(
        initial,
        full,
        (cursor) => store.terminalChat(pane, { kind: 'read', binding, cursor, requireNative: full }),
        () => !!dialog.current,
      )
      const state = store.get()
      if (
        !dialog.current ||
        state.disconnected ||
        !state.agentsAvailable[hostId]?.includes(agent) ||
        quickContext(store, pane).worktreeId !== worktreeId ||
        !state.hosts.some((h) => h.id === hostId && h.state === 'connected')
      )
        throw new Error('changed')
      if (terminal) {
        await launch(agent, worktreeId, prompt)
        return
      }
      done()
      const id = store.startAgent({ hostId, worktreeId }, agent)
      if (pick?.model) store.setAgentOption(id, 'model', pick.model)
      if (pick?.effort) store.setAgentOption(id, 'effort', pick.effort)
      if (!store.sendAgent(id, prompt)) store.notify(t('handoff.changed'))
    } catch (e) {
      setError(t(e instanceof Error && e.message === 'incomplete' ? 'handoff.incomplete' : 'handoff.changed'))
    } finally {
      clearTimeout(timer)
      setSlow(false)
      setPending(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="fork-dialog handoff-dialog"
      aria-label={t('handoff.title')}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        if (!launching) done()
      }}
    >
      <header>
        <h3>{t('handoff.title')}</h3>
        <button type="button" disabled={launching} aria-label={t('add.cancel')} onClick={done}>
          <X size={16} />
        </button>
      </header>
      <p>{t('handoff.meta', { agent: engineOf(target.agent).name })}</p>
      {recovery ? (
        <>
          <p role="alert">{t('handoff.check')}</p>
          <footer>
            <button
              type="button"
              onClick={() =>
                void Promise.resolve()
                  .then(() => navigator.clipboard.writeText(recovery.prompt))
                  .then(() => store.notify(t('fork.copied'), 'info'))
                  .catch(() => store.notify(t('notes.copyFailed')))
              }
            >
              {t('fork.copyDraft')}
            </button>
            {recovery.handle && (
              <button
                type="button"
                onClick={() => {
                  done()
                  store.attachTerminal(hostId, recovery.handle!, agent!, worktreeId)
                }}
              >
                {t('handoff.open')}
              </button>
            )}
          </footer>
        </>
      ) : (
        <>
          <HandoffPicker
            terminal={terminal}
            canLaunch={canLaunch}
            onTerminal={setTerminal}
            agents={agents}
            value={selected}
            onPick={setPick}
            disabled={pending}
            store={store}
            hostId={hostId}
            worktreeId={worktreeId}
          />
          {terminal && <p>{t(agent === 'claude' ? 'handoff.draft' : 'handoff.submit')}</p>}
          <label>
            {t('handoff.context')}
            <select
              disabled={pending || !initial}
              value={full ? 'full' : 'latest'}
              onChange={(e) => {
                setFull(e.target.value === 'full')
                setError('')
              }}
            >
              <option value="latest">{t('handoff.latest')}</option>
              <option value="full" disabled={!initial || !canHandOffFull(initial)}>
                {t('handoff.full')}
              </option>
            </select>
          </label>
          {full && <p>{t('handoff.cost')}</p>}
          {(!agents.length || error) && <p role="alert">{error || t('handoff.none')}</p>}
          <footer>
            <button type="button" disabled={launching} onClick={done}>
              {t('add.cancel')}
            </button>
            <button
              type="button"
              disabled={
                !worktreeId ||
                !initial ||
                pending ||
                !agent ||
                (terminal && !canLaunch(agent)) ||
                !agents.some((a) => a === agent)
              }
              onClick={() => void start()}
            >
              {t(slow ? 'handoff.pending' : 'handoff.start')}
            </button>
          </footer>
        </>
      )}
    </dialog>
  )
}
