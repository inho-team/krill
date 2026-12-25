import type { TaskPage, TaskScope } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

type Props = { client: PitterClient['settings']; id: string }
type Draft = { all: boolean; ids: string[] }
type Item = TaskScope['items'][number]
const sourceIds = (item: Item) => (item.sources.length ? item.sources.map((s) => s.id) : [item.id])
export function TaskFilters({ client, id }: Props) {
  const { t } = useI18n()
  const [page, pick] = useState<TaskPage>('taskRepos')
  const [state, set] = useState<TaskScope>()
  const [draft, edit] = useState<Draft>()
  const [query, search] = useState('')
  const [attempt, retry] = useState(0)
  const [status, report] = useState<'saving' | 'saved' | 'error'>()
  const busy = status === 'saving'
  useEffect(() => {
    let live = true
    client.tools(id, page).then(
      (data) => {
        if (!live) return
        if (data.page === page) set(data)
        else report('error')
      },
      () => {
        if (live) report('error')
      },
    )
    return () => {
      live = false
    }
  }, [client, id, attempt, page])
  const all = draft?.all ?? state?.all ?? true
  const selected = new Set(draft?.ids ?? state?.selected)
  const dirty =
    state &&
    (state.all !== all ||
      (!all && (state.selected.length !== selected.size || state.selected.some((s) => !selected.has(s)))))
  function open(next: TaskPage) {
    if (dirty && !window.confirm(t('settings.taskDiscard'))) return
    report(undefined)
    set(undefined)
    edit(undefined)
    search('')
    pick(next)
    retry((n) => n + 1)
  }
  function update(ids: string[], includeFuture = false) {
    edit({ all: includeFuture, ids })
    report(undefined)
  }
  async function save() {
    if (!state || !dirty || busy || (!all && !selected.size)) return
    if (state.missing && !window.confirm(t('settings.taskMissing', { n: state.missing }))) return
    report('saving')
    try {
      const result = await client.changeTool(id, {
        kind: 'taskSelection',
        page,
        revision: state.revision,
        selection: all ? null : [...selected],
      })
      if (result.page !== page || result.state !== 'ready') throw new Error()
      set(result)
      edit(undefined)
      report('saved')
    } catch {
      report('error')
    }
  }
  const items = state?.items ?? []
  const visible = items.filter((i) =>
    [i.name, ...i.sources.map((s) => s.name)].some((n) => n.toLowerCase().includes(query.trim().toLowerCase())),
  )
  const source = (item: Item) => sourceIds(item).find((s) => selected.has(s))
  const first = (item: Item) => item.sources[0]?.id ?? item.id
  function replace(item: Item, value?: string) {
    const ids = sourceIds(item)
    update([...selected].filter((s) => !ids.includes(s)).concat(value ? [value] : []))
  }
  const selectionPanel = () => (
    <>
      {status === 'error' ? (
        <p role="alert">{t('settings.taskFailed')}</p>
      ) : !state ? (
        <p role="status">{t('hostPrefs.loading')}</p>
      ) : state.state !== 'ready' ? (
        <p role="status">
          {t(state.state === 'disconnected' ? 'settings.taskDisconnected' : 'settings.taskUnavailable')}
        </p>
      ) : !items.length ? (
        <p role="status">{t(page === 'taskTeams' ? 'settings.taskNoTeams' : 'settings.taskNoRepos')}</p>
      ) : (
        <>
          <div className="prefs-list">
            <label>
              <span>
                {t('settings.taskFuture')}
                <small>
                  {t(
                    !all ? 'settings.taskFixed' : page === 'taskTeams' ? 'settings.taskAutoTeams' : 'settings.taskAuto',
                  )}
                </small>
              </span>
              <input
                type="checkbox"
                aria-label={t('settings.taskFuture')}
                checked={all}
                disabled={busy}
                onChange={(e) => update(items.map(first), e.target.checked)}
              />
            </label>
          </div>
          {state.missing > 0 && <p role="alert">{t('settings.taskMissing', { n: state.missing })}</p>}
          <div className="cleanup-actions">
            <input
              type="search"
              aria-label={t('settings.taskFind')}
              placeholder={t('settings.taskFind')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {!all && (
              <>
                <button disabled={busy} onClick={() => update(items.map((i) => source(i) ?? first(i)))}>
                  {t('settings.taskAllNow')}
                </button>
                <button disabled={busy || !selected.size} onClick={() => update([])}>
                  {t('settings.taskClear')}
                </button>
              </>
            )}
          </div>
          <div className="prefs-list task-list">
            {!visible.length && <p>{t('settings.taskNoMatches')}</p>}
            {visible.map((item) => {
              const value = source(item)
              return (
                <div key={item.id} className="task-item">
                  <label>
                    <input
                      type="checkbox"
                      aria-label={item.name}
                      disabled={busy || all}
                      checked={!!value}
                      onChange={(e) => replace(item, e.target.checked ? first(item) : undefined)}
                    />
                    <span>{item.name}</span>
                  </label>
                  {item.sources.length > 1 && (
                    <select
                      aria-label={t('settings.taskCheckout', { name: item.name })}
                      value={value ?? first(item)}
                      disabled={busy || all || !value}
                      onChange={(e) => replace(item, e.target.value)}
                    >
                      {item.sources.map((s, i) => (
                        <option key={s.id} value={s.id}>
                          {i + 1}. {s.name} · {t(s.remote ? 'settings.taskRemote' : 'settings.taskLocal')}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )
            })}
          </div>
          <div className="cleanup-actions">
            <span>{t('settings.taskCount', { selected: selected.size, total: items.length })}</span>
            <button disabled={busy || !dirty || (!all && !selected.size)} onClick={() => void save()}>
              {t('settings.taskSave')}
            </button>
            {status && <span role="status">{t(busy ? 'hostPrefs.saving' : 'settings.taskSaved')}</span>}
          </div>
        </>
      )}
    </>
  )
  return (
    <div className="task-filters cleanup-form">
      <div className="cleanup-actions">
        {(['taskRepos', 'taskTeams'] as const).map((key) => (
          <button
            key={key}
            aria-pressed={key === page}
            disabled={busy}
            onClick={() => {
              if (page !== key) open(key)
            }}
          >
            {t(`settings.${key}`)}
          </button>
        ))}
        <button disabled={busy} onClick={() => open(page)}>
          {t('settings.quickLoad')}
        </button>
      </div>
      {selectionPanel()}
    </div>
  )
}
