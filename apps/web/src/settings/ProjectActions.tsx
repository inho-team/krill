import {
  ActionModel,
  ActionFields,
  isLaunchAction,
  projectActions,
  type ActionMenu,
  type ProjectActionQuery,
  type ProjectActionState,
  type LaunchState,
} from '@pitter/protocol'
import { useState, useRef } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

type Action = ProjectActionQuery['action']
const variables: Partial<Record<Action, string[]>> = {
  commitMessage: ['branch', 'stagedFiles', 'stagedPatch', 'linkedIssue'],
  pullRequest: [
    'branch',
    'baseBranch',
    'currentTitle',
    'currentBody',
    'commitSummary',
    'changedFiles',
    'patch',
    'linkedIssue',
  ],
  branchName: ['firstPrompt', 'assistantMessage'],
}

export function ProjectActions({
  client,
  host,
  id,
  busy,
  setBusy,
}: {
  client: PitterClient['settings']
  host: string
  id: string
  busy: boolean
  setBusy: (v: boolean) => void
}) {
  const { t } = useI18n()
  const [action, pick] = useState<Action>()
  const [state, loaded] = useState<ProjectActionState>()
  const [agents, list] = useState<LaunchState['agents']>([])
  const [fields, set] = useState<ActionFields>({})
  const [confirmed, confirm] = useState(false)
  const [show, reveal] = useState(false)
  const [error, fail] = useState('')
  const [saved, done] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const [catalog, setCatalog] = useState<ActionMenu>()
  const [refreshing, refresh] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [model, selectModel] = useState<ActionModel>()
  const menu = catalog ?? state?.menus?.find((m) => m.agent === fields.agentId)
  const chosen = model ? model.id : menu?.current
  const row = menu?.models.find((m) => m.id === chosen)
  const effort = model?.effort === undefined ? row?.effort : model.effort
  const device = menu?.origin === 'probe'
  const missing = !!(device && chosen && !row)
  const invalidEffort = !!effort && !row?.levels.some((l) => l.id === effort)
  async function fetchModels() {
    if (!state || !action || !menu || busy) return
    setBusy(true)
    refresh(true)
    setUnavailable(false)
    confirm(false)
    done(false)
    try {
      const result = await client.actionCatalog(host, { id, action, agent: menu.agent, revision: state.revision })
      setCatalog(result)
    } catch {
      setUnavailable(true)
    } finally {
      setBusy(false)
      refresh(false)
    }
  }
  function updateModel(value: ActionModel) {
    selectModel(
      value.id === menu?.current && (value.effort === undefined || value.effort === row?.effort) ? undefined : value,
    )
    confirm(false)
    done(false)
  }
  const dirty =
    state &&
    (!!model ||
      (['agentId', 'commandInputTemplate', 'agentArgs', 'surface'] as const).some((k) => fields[k] !== state.fields[k]))
  const valid =
    !(model && (missing || invalidEffort)) &&
    ActionFields.safeParse(fields).success &&
    (!model || ActionModel.safeParse(model).success)
  function change(patch: ActionFields) {
    if ('agentId' in patch) {
      setCatalog(undefined)
      selectModel(undefined)
      setUnavailable(false)
    }
    set({ ...fields, ...patch })
    confirm(false)
    done(false)
  }
  async function choose(next: Action | undefined) {
    selectModel(undefined)
    setUnavailable(false)
    pick(next)
    loaded(undefined)
    set({})
    fail('')
    reveal(false)
    confirm(false)
    done(false)
    if (!next) return
    setBusy(true)
    try {
      const [s, catalog] = await Promise.all([
        client.projectAction(host, { id, action: next }),
        client.launch(host).catch(() => undefined),
      ])
      list(catalog?.agents.filter((a) => a.enabled && (!s.menus || s.menus.some((m) => m.agent === a.id))) ?? [])
      setCatalog(undefined)
      loaded(s)
      set(s.fields)
    } catch (e) {
      fail(String(e))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (!state || !action || !dirty || !valid || busy || !confirmed) return
    setBusy(true)
    fail('')
    try {
      const result = await client.changeAction(host, {
        id,
        action,
        revision: state.revision,
        fields,
        confirmed,
        model,
        ...(device && model?.id ? { verifyCatalog: true as const } : {}),
      })
      selectModel(undefined)
      setCatalog(result.catalog)
      loaded(result)
      setUnavailable(false)
      set(result.fields)
      confirm(false)
      done(true)
      reveal(false)
    } catch (e) {
      fail(String(e))
    } finally {
      setBusy(false)
    }
  }
  function insert(token: string) {
    const el = area.current
    if (!el) return
    const start = el.selectionStart
    change({ commandInputTemplate: el.value.slice(0, start) + token + el.value.slice(el.selectionEnd) })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }
  return (
    <form
      className="quick-editor"
      data-setting="gitAction"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <fieldset disabled={busy}>
        <label>
          <span>{t('settings.gitAction')}</span>
          <select
            value={action ?? ''}
            disabled={!!dirty}
            onChange={(e) => void choose(projectActions.find((a) => a === e.target.value))}
          >
            <option value="">{t('settings.pickAction')}</option>
            {projectActions.map((a) => (
              <option key={a} value={a}>
                {t(`settings.${a}`)}
              </option>
            ))}
          </select>
          <small>{t('settings.actionHelp')}</small>
        </label>
        {action && state && (
          <>
            <label>
              <span>{t('settings.agentPicker')}</span>
              <select
                disabled={state.boundAgent}
                value={fields.agentId === null ? 'auto' : (fields.agentId ?? '')}
                onChange={(e) => change({ agentId: e.target.value === 'auto' ? null : e.target.value || undefined })}
              >
                <option value="">{t('settings.globalAction')}</option>
                <option value="auto">{t('settings.autoAction')}</option>
                {fields.agentId && !agents.some((a) => a.id === fields.agentId) && (
                  <option disabled value={fields.agentId}>
                    {fields.agentId}
                  </option>
                )}
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            {menu && (
              <>
                <label>
                  <span>{t('settings.gitModel')}</span>
                  <select
                    value={chosen === null ? '' : (row?.id ?? (missing ? '__missing' : '__custom'))}
                    onChange={(e) => updateModel({ id: e.target.value === '__custom' ? '' : e.target.value || null })}
                  >
                    <option value="">{t('settings.globalAction')}</option>
                    {menu.models.map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.label}
                        {m.preferred ? ` · ${t('settings.default')}` : ''}
                      </option>
                    ))}
                    {missing && (
                      <option disabled value="__missing">
                        {chosen}
                      </option>
                    )}
                    {menu.dynamic && !device && <option value="__custom">{t('settings.gitModelInput')}</option>}
                  </select>
                  <small>{t('settings.gitModelHint')}</small>
                </label>
                {menu.dynamic && (
                  <div>
                    <div className="cleanup-actions">
                      <button type="button" onClick={() => void fetchModels()}>
                        {t('settings.refreshModels')}
                      </button>
                      <small aria-live="polite">
                        {t(
                          refreshing
                            ? 'hostPrefs.loading'
                            : unavailable
                              ? 'settings.modelUnavailable'
                              : device
                                ? 'settings.deviceModels'
                                : menu.origin === 'spec'
                                  ? 'settings.gitModelsFallback'
                                  : 'settings.builtinModels',
                        )}
                      </small>
                      {device && (
                        <button
                          type="button"
                          onClick={() => {
                            setCatalog(undefined)
                            confirm(false)
                            setUnavailable(false)
                          }}
                        >
                          {t('settings.gitUseBuiltins')}
                        </button>
                      )}
                    </div>
                    {missing && <small role="alert">{t('settings.gitMissingModel')}</small>}
                    {invalidEffort && (
                      <div role="alert">
                        {t('settings.gitMissingEffort')}
                        <button type="button" onClick={() => updateModel({ id: chosen ?? null })}>
                          {t('settings.undoAction')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {menu.dynamic && !device && chosen !== null && !row && (
                  <label>
                    <span>{t('settings.gitModelInput')}</span>
                    <input
                      value={chosen ?? ''}
                      maxLength={128}
                      onChange={(e) => updateModel({ id: e.target.value })}
                      spellCheck={false}
                    />
                  </label>
                )}
                {row && row.levels.length > 0 && (
                  <label>
                    <span>{t('settings.agentEffort')}</span>
                    <select
                      value={effort ?? ''}
                      onChange={(e) => updateModel({ id: row.id, effort: e.target.value || null })}
                    >
                      <option value="">{t('settings.globalAction')}</option>
                      {row.levels.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {model && !ActionModel.safeParse(model).success && (
                  <div role="alert">{t('settings.invalidGitModel')}</div>
                )}
              </>
            )}
            {state.boundAgent && <small>{t('settings.boundAction')}</small>}
            {isLaunchAction(action) && (
              <label>
                <span>{t('settings.actionSurface')}</span>
                <select
                  value={fields.surface ?? ''}
                  onChange={(e) => {
                    const v = e.target.value
                    change({ surface: v === 'chat' || v === 'terminal' ? v : undefined })
                  }}
                >
                  <option value="">{t('projectValue.default')}</option>
                  <option value="chat">{t('settings.chat')}</option>
                  <option value="terminal">{t('settings.terminal')}</option>
                </select>
              </label>
            )}
            <label className="quick-check">
              <input
                type="checkbox"
                checked={fields.commandInputTemplate !== undefined}
                onChange={(e) =>
                  change({
                    commandInputTemplate: e.target.checked
                      ? (state.fields.commandInputTemplate ?? '{basePrompt}')
                      : undefined,
                  })
                }
              />
              {t('settings.useActionTemplate')}
            </label>
            {fields.commandInputTemplate !== undefined && (
              <div>
                <label>
                  <span>{t('settings.actionTemplate')}</span>
                  <textarea
                    ref={area}
                    rows={4}
                    maxLength={65536}
                    value={fields.commandInputTemplate}
                    onChange={(e) => change({ commandInputTemplate: e.target.value })}
                    spellCheck={false}
                  />
                  <small>{t('settings.variableHint')}</small>
                </label>
                <div className="cleanup-actions">
                  {['basePrompt', ...(variables[action] ?? [])].map((name) => (
                    <button type="button" key={name} onClick={() => insert('{' + name + '}')}>
                      {'{' + name + '}'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label>
              <span>{t('settings.actionArguments')}</span>
              <select
                disabled={state.boundArgs}
                value={fields.agentArgs === undefined ? 'inherit' : fields.agentArgs === null ? 'none' : 'custom'}
                onChange={(e) =>
                  change({
                    agentArgs:
                      e.target.value === 'inherit'
                        ? undefined
                        : e.target.value === 'none'
                          ? null
                          : (state.fields.agentArgs ?? ''),
                  })
                }
              >
                <option value="inherit">{t('settings.globalAction')}</option>
                <option value="none">{t('settings.noArguments')}</option>
                <option value="custom">{t('settings.customArguments')}</option>
              </select>
            </label>
            {typeof fields.agentArgs === 'string' && (
              <>
                {show && (
                  <textarea
                    aria-label={t('settings.customArguments')}
                    rows={2}
                    value={fields.agentArgs}
                    readOnly={state.boundArgs}
                    maxLength={8192}
                    spellCheck={false}
                    onChange={(e) => change({ agentArgs: e.target.value })}
                  />
                )}
                <label className="quick-check">
                  <input type="checkbox" checked={show} onChange={(e) => reveal(e.target.checked)} />
                  {t('settings.showArguments')}
                </label>
              </>
            )}
            {!ActionFields.safeParse(fields).success && <div role="alert">{t('settings.invalidAction')}</div>}
            {dirty && (
              <label className="quick-check">
                <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                {t('settings.confirmAction')}
              </label>
            )}
            <div className="cleanup-actions">
              <button disabled={!dirty || !valid || !confirmed} type="submit">
                {t('settings.saveAction')}
              </button>
              {dirty && (
                <button
                  type="button"
                  onClick={() => {
                    selectModel(undefined)
                    setCatalog(undefined)
                    set(state.fields)
                    confirm(false)
                    fail('')
                    reveal(false)
                  }}
                >
                  {t('settings.undoAction')}
                </button>
              )}
              {saved && <span role="status">{t('settings.savedAction')}</span>}
            </div>
          </>
        )}
        {error && (
          <div role="alert">
            {error}
            <div className="cleanup-actions">
              <button type="button" onClick={() => void choose(action)}>
                {t('settings.reloadAction')}
              </button>
            </div>
          </div>
        )}
      </fieldset>
    </form>
  )
}
