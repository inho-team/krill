import { Select } from '../theme/pick.js'
import { QuickChange, type QuickCommand, type QuickLibrary, type ProjectPreferences } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

type Client = PitterClient['settings']
type Edit = { before: QuickCommand | null; draft: QuickCommand }
export function QuickCommands({ id, client }: { id: string; client: Client }) {
  const { t } = useI18n()
  const [library, setLibrary] = useState<QuickLibrary>()
  const [projects, setProjects] = useState<ProjectPreferences[]>([])
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<Edit>()
  const [removing, remove] = useState<QuickCommand>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [query, search] = useState('')
  const [filter, scope] = useState('*')
  useEffect(() => {
    let live = true
    Promise.all([client.quick(id), client.projects(id)]).then(
      ([lib, rows]) => {
        if (live) {
          setLibrary(lib)
          setProjects(rows)
        }
      },
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
    }
  }, [client, id, attempt])
  function reset() {
    fail('')
    remove(undefined)
    setEdit(undefined)
  }
  async function change(input: QuickChange) {
    if (busy) return
    const parsed = QuickChange.safeParse(input)
    if (!parsed.success) {
      fail(t('settings.quickInvalid'))
      return
    }
    setBusy(true)
    try {
      setLibrary(await client.changeQuick(id, parsed.data))
      reset()
      search('')
      scope('*')
    } catch (e) {
      fail(String(e))
    } finally {
      setBusy(false)
    }
  }
  const refresh = (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        reset()
        setLibrary(undefined)
        retry((n) => n + 1)
      }}
    >
      {t('settings.quickLoad')}
    </button>
  )
  const alert = error && (
    <div role="alert">
      {error} {refresh}
    </div>
  )
  if (!library) return alert || <p role="status">{t('hostPrefs.loading')}</p>
  const { items, agents } = library
  const name = (key: string | null) =>
    key === null
      ? t('settings.quickGlobal')
      : (projects.find((p) => p.id === key)?.values.displayName ?? t('settings.quickUnavailable'))
  const options = [
    { value: '', label: name(null) },
    ...projects.map((p) => ({ value: p.id, label: p.values.displayName })),
  ]
  const visible = items.filter(
    (c) =>
      (filter === '*' || filter === (c.projectId ?? '')) &&
      [c.label, c.text, c.kind === 'agent' ? c.agent : '', name(c.projectId)].some((s) =>
        s.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  if (edit) {
    const { draft, before } = edit
    const agent = draft.kind === 'agent'
    const missing = draft.projectId !== null && !projects.some((p) => p.id === draft.projectId)
    function update(value: QuickCommand) {
      setEdit({ before, draft: value })
      fail('')
    }
    return (
      <form
        className="quick-editor"
        onSubmit={(e) => {
          e.preventDefault()
          void change({ before, next: { ...draft, label: draft.label.trim(), text: draft.text.trimEnd() } })
        }}
      >
        <fieldset disabled={busy}>
          <label>
            {t('settings.quickName')}
            <input
              autoFocus
              required
              maxLength={80}
              value={draft.label}
              onChange={(e) => update({ ...draft, label: e.target.value })}
            />
          </label>
          <label>
            {t('settings.quickScope')}
            <Select
              compact
              aria-label={t('settings.quickScope')}
              value={draft.projectId ?? ''}
              onChange={(v) => update({ ...draft, projectId: v || null })}
              options={[
                ...options,
                ...(missing
                  ? [{ value: draft.projectId!, label: t('settings.quickUnavailable'), disabled: true }]
                  : []),
              ]}
            />
          </label>
          <label>
            {t('settings.quickMode')}
            <Select
              compact
              aria-label={t('settings.quickMode')}
              value={draft.kind}
              onChange={(v) => {
                const base = { id: draft.id, projectId: draft.projectId, label: draft.label, text: draft.text }
                update(
                  v === 'terminal'
                    ? { ...base, kind: 'terminal', enter: false }
                    : { ...base, kind: 'agent', agent: agents[0]!.id },
                )
              }}
              options={[
                { value: 'terminal', label: t('settings.quickShell') },
                { value: 'agent', label: t('settings.quickPrompt'), disabled: !agents.length },
              ]}
            />
          </label>
          {agent && (
            <label>
              {t('settings.agentPicker')}
              <Select
                compact
                aria-label={t('settings.agentPicker')}
                value={draft.agent}
                onChange={(v) => update({ ...draft, agent: v })}
                options={agents.map((a) => ({ value: a.id, label: a.name }))}
              />
            </label>
          )}
          <label>
            {t(agent ? 'settings.quickPrompt' : 'settings.quickShell')}
            <textarea
              required
              spellCheck={false}
              rows={6}
              maxLength={agent ? 262144 : 4000}
              value={draft.text}
              onChange={(e) => update({ ...draft, text: e.target.value })}
            />
          </label>
          {agent ? (
            <small>
              {t('settings.quickBytes', {
                n: new TextEncoder().encode(JSON.stringify([{ type: 'text', text: draft.text }])).length,
              })}{' '}
              / 262144
            </small>
          ) : (
            <label className="quick-check">
              <input
                type="checkbox"
                checked={draft.enter}
                onChange={(e) => update({ ...draft, enter: e.target.checked })}
              />
              {t('settings.quickEnter')}
            </label>
          )}
          <small>{t('settings.quickInfo')}</small>
          {alert}
          <div className="cleanup-actions">
            <button type="button" onClick={reset}>
              {t('settings.quickCancel')}
            </button>
            <button type="submit" disabled={missing}>
              {t('file.save')}
            </button>
          </div>
        </fieldset>
      </form>
    )
  }
  return (
    <section className="quick-editor">
      <div className="cleanup-actions">
        <input
          type="search"
          aria-label={t('settings.quickSearch')}
          placeholder={t('settings.quickSearch')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <Select
          compact
          aria-label={t('settings.quickScope')}
          value={filter}
          onChange={scope}
          options={[{ value: '*', label: t('settings.quickAll') }, ...options]}
        />
        <button
          disabled={busy}
          onClick={() => {
            reset()
            setEdit({
              before: null,
              draft: {
                kind: 'terminal',
                id: crypto.randomUUID(),
                label: '',
                projectId: filter === '*' ? null : filter || null,
                text: '',
                enter: false,
              },
            })
          }}
        >
          {t('settings.quickAdd')}
        </button>
      </div>
      {alert}
      {removing && (
        <div className="cleanup-actions" role="alert">
          <strong>{removing.label}</strong>
          {t('settings.quickConfirm')}
          <button disabled={busy} onClick={reset}>
            {t('settings.quickCancel')}
          </button>
          <button disabled={busy} onClick={() => void change({ before: removing, next: null })}>
            {t('settings.quickDelete')}
          </button>
        </div>
      )}
      {!visible.length ? (
        <p>{t(items.length ? 'settings.quickNone' : 'settings.quickEmpty')}</p>
      ) : (
        <div className="prefs-list">
          {visible.map((c) => (
            <div className="quick-row" key={c.id}>
              <div>
                <strong>{c.label || t(c.kind === 'agent' ? 'settings.quickPrompt' : 'settings.quickShell')}</strong>
                <small>
                  {name(c.projectId)} ·{' '}
                  {c.kind === 'agent'
                    ? (agents.find((a) => a.id === c.agent)?.name ?? c.agent)
                    : t('settings.quickShell')}
                </small>
              </div>
              <button
                disabled={busy}
                onClick={() => {
                  reset()
                  setEdit({ before: c, draft: c })
                }}
              >
                {t('settings.quickEdit')}
              </button>
              <button disabled={busy || !!removing} onClick={() => remove(c)}>
                {t('settings.quickDelete')}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
