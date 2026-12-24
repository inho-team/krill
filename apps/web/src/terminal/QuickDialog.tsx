import { useLayoutEffect, useRef, useState } from 'react'
import { quickPromptFits } from '@pitter/protocol'
import { X } from 'lucide-react'
import { usePitter, type Pane, type PitterStore } from '../api/store.js'
import { engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { MENU_AGENTS } from './NewTabMenu.js'
import { quickContext } from './quick.js'
import './quick-dialog.css'

export function QuickDialog({ store, pane, done }: { store: PitterStore; pane: Pane; done(): void }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [{ repo, worktreeId }] = useState(() => quickContext(store, pane))
  const available = usePitter(store, (s) => s.agentsAvailable[pane.hostId])
  const agents = MENU_AGENTS.filter((a) => available?.includes(a))
  const [agent, setAgent] = useState<string>(agents[0] ?? '')
  const [prompt, setPrompt] = useState('')
  const [shell, setShell] = useState('')
  const [label, setLabel] = useState('')
  const [ai, setAi] = useState(false)
  const [local, setLocal] = useState(!!repo)
  const [enter, setEnter] = useState(true)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  const tooLong = ai && !quickPromptFits(prompt.trim())
  const save = async () => {
    if (saving || tooLong || !label.trim() || !(ai ? prompt : shell).trim()) return
    const scope = local ? repo?.id : undefined
    setSaving(true)
    setFailed(false)
    try {
      if (scope && quickContext(store, pane).repo?.id !== scope) throw new Error()
      const base = { label: label.trim(), repoId: scope }
      await store.quickCommands(
        pane.hostId,
        ai
          ? { ...base, kind: 'agent', agent, text: prompt.trim() }
          : { ...base, kind: 'shell', text: shell.trim(), enter },
      )
      if (dialog.current) done()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="quick-dialog"
      aria-label={t('quick.add')}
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
          <h3>{t('quick.add')}</h3>
          <p>{t('quick.desc')}</p>
          <button type="button" disabled={saving} aria-label={t('add.cancel')} onClick={done}>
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
                  disabled={value && (!agents.length || !worktreeId)}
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
                {agents.map((a) => (
                  <option key={a} value={a}>
                    {engineOf(a).name}
                  </option>
                ))}
              </select>
            </label>
          )}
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
          <details>
            <summary>{t('quick.advanced')}</summary>
            <label>
              {t('quick.scope')}
              <select value={local ? 'repo' : 'global'} onChange={(e) => setLocal(e.target.value === 'repo')}>
                {repo && <option value="repo">{repo.name}</option>}
                <option value="global">{t('quick.global')}</option>
              </select>
            </label>
          </details>
          {tooLong && <p role="alert">{t('quick.limit')}</p>}
          {failed && <p role="alert">{t('quick.failed')}</p>}
        </fieldset>
        <footer>
          <button type="button" disabled={saving} onClick={done}>
            {t('add.cancel')}
          </button>
          <button type="submit" disabled={saving || tooLong || !label.trim() || !(ai ? prompt : shell).trim()}>
            {t('file.save')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
