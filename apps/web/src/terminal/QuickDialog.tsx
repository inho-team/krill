import { useLayoutEffect, useRef, useState } from 'react'
import { quickPromptFits, type SavedQuickCommand, type TerminalQuickCommand } from '@pitter/protocol'
import { X } from 'lucide-react'
import { usePitter, type Pane, type PitterStore } from '../api/store.js'
import { engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { MENU_AGENTS } from './NewTabMenu.js'
import { quickContext } from './quick.js'
import './quick-dialog.css'

function useQuickScope(
  store: PitterStore,
  pane: Pane | undefined,
  hostId: string,
  initial: SavedQuickCommand | undefined,
) {
  const [context] = useState(() => (pane ? quickContext(store, pane) : undefined))
  const tree = usePitter(store, (s) => s.trees[hostId])
  // Repositories on different devices do not share a scope if their IDs differ, even with the same name.
  const [currentRepo] = useState(() =>
    pane?.hostId === hostId ? context?.repo : tree?.find((r) => r.kind !== 'krill' && r.id === context?.repo?.id),
  )
  const repos = context ? (currentRepo ? [currentRepo] : []) : (tree?.filter((r) => r.kind !== 'krill') ?? [])
  const [scope, setScope] = useState(initial?.repoId ?? currentRepo?.id ?? '')
  return { context, repos, scope, setScope }
}

function useQuickDraft(store: PitterStore, hostId: string, initial: SavedQuickCommand | undefined) {
  const available = usePitter(store, (s) => s.agentsAvailable[hostId])
  const agents = MENU_AGENTS.filter((a) => available?.includes(a))
  const [agent, setAgent] = useState<string>(initial?.kind === 'agent' ? initial.agent : (agents[0] ?? ''))
  const [prompt, setPrompt] = useState(initial?.kind === 'agent' ? initial.text : '')
  const [shell, setShell] = useState(initial?.kind === 'shell' ? initial.text : '')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [ai, setAi] = useState(initial?.kind === 'agent')
  const [enter, setEnter] = useState(initial?.kind === 'shell' ? initial.enter : true)
  return { agents, agent, setAgent, prompt, setPrompt, shell, setShell, label, setLabel, ai, setAi, enter, setEnter }
}

function CommandText({
  ai,
  prompt,
  shell,
  setPrompt,
  setShell,
  enter,
  setEnter,
}: Pick<
  ReturnType<typeof useQuickDraft>,
  'ai' | 'prompt' | 'shell' | 'setPrompt' | 'setShell' | 'enter' | 'setEnter'
>) {
  const { t } = useI18n()
  return (
    <section>
      <label>
        {t(ai ? 'quick.prompt' : 'quick.command')}
        <textarea
          required
          rows={14}
          placeholder={ai ? '' : 'npm run dev'}
          spellCheck={ai}
          maxLength={ai ? 256 * 1024 : 4000}
          value={ai ? prompt : shell}
          onChange={(e) => (ai ? setPrompt : setShell)(e.target.value)}
        />
      </label>
      {!ai && (
        <>
          <label className="quick-enter">
            <input type="checkbox" role="switch" checked={enter} onChange={(e) => setEnter(e.target.checked)} />
            {t('quick.enter')}
          </label>
          <p>{t(enter ? 'quick.lines' : 'quick.insertHint')}</p>
        </>
      )}
    </section>
  )
}

export function QuickDialog({
  store,
  pane,
  hostId,
  initial,
  done,
}: {
  store: PitterStore
  done(items?: SavedQuickCommand[]): void
  hostId: string
  pane?: Pane
  initial?: SavedQuickCommand | undefined
}) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const { context, repos, scope, setScope } = useQuickScope(store, pane, hostId, initial)
  const title = t(initial ? 'quick.editTitle' : 'quick.add')
  const draft = useQuickDraft(store, pane?.hostId ?? hostId, initial)
  const { agents, agent, setAgent, prompt, shell, label, setLabel, ai, setAi, enter } = draft
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  const tooLong = ai && !quickPromptFits(prompt.trim())
  const disabled = saving || tooLong || !label.trim() || !(ai ? prompt : shell).trim()
  const save = async () => {
    if (disabled) return
    if (ai && !agent) return
    setSaving(true)
    setFailed(false)
    try {
      if (scope && pane && quickContext(store, pane).repo?.id !== scope) throw new Error()
      const base = { label: label.trim(), ...(scope ? { repoId: scope } : {}) }
      const next: TerminalQuickCommand = ai
        ? { ...base, kind: 'agent', agent, text: prompt.trim() }
        : { ...base, kind: 'shell', text: shell.trim(), enter }
      const items = initial
        ? await store.quickCommands(hostId, undefined, { id: initial.id, before: initial, after: next })
        : await store.quickCommands(hostId, next)
      if (dialog.current) done(items)
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="quick-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) done()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.repeat) {
          e.preventDefault()
          void save()
        }
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <header>
          <h3>{title}</h3>
          <p>{t('quick.desc')}</p>
          <button type="button" disabled={saving} aria-label={t('add.cancel')} onClick={() => done()}>
            <X size={16} />
          </button>
        </header>
        <fieldset disabled={saving}>
          <div className="quick-top">
            <label>
              {t('quick.label')}
              <input required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <div className="quick-options">
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  aria-label={t(value ? 'quick.agent' : 'quick.shell')}
                  aria-pressed={ai === value}
                  disabled={value && ((!agents.length && !agent) || (pane && !context?.worktreeId))}
                  onClick={() => setAi(value)}
                >
                  {t(value ? 'quick.engine' : 'menu.terminal')}
                </button>
              ))}
            </div>
          </div>
          {ai && (
            <label>
              {t('quick.engine')}
              <select value={agent} onChange={(e) => setAgent(e.target.value)}>
                {agent && !agents.some((a) => a === agent) && <option value={agent}>{engineOf(agent).name}</option>}
                {agents.map((a) => (
                  <option key={a} value={a}>
                    {engineOf(a).name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <CommandText {...draft} />
          <details>
            <summary>{t('quick.advanced')}</summary>
            <label>
              {t('quick.scope')}
              <select
                value={scope ? 'repo:' + scope : 'global'}
                onChange={(e) => setScope(e.target.value === 'global' ? '' : e.target.value.slice(5))}
              >
                {scope && !repos.some((r) => r.id === scope) && (
                  <option value={'repo:' + scope}>{t('quick.missing')}</option>
                )}
                {repos.map((repo) => (
                  <option key={repo.id} value={'repo:' + repo.id}>
                    {repo.name}
                  </option>
                ))}
                <option value="global">{t('quick.global')}</option>
              </select>
            </label>
          </details>
          {tooLong && <p role="alert">{t('quick.limit')}</p>}
          {failed && <p role="alert">{t('quick.failed')}</p>}
        </fieldset>
        <footer>
          <button type="button" disabled={saving} onClick={() => done()}>
            {t('add.cancel')}
          </button>
          <button type="submit" disabled={disabled}>
            {t('file.save')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
