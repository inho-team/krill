import { Select } from '../theme/pick.js'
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
  function modelSelection() {
    const menu = catalog ?? state?.menus?.find((m) => m.agent === fields.agentId)
    const chosen = model ? model.id : menu?.current
    const row = menu?.models.find((m) => m.id === chosen)
    const effort = model?.effort === undefined ? row?.effort : model.effort
    const device = menu?.origin === 'probe'
    const missing = !!(device && chosen && !row)
    const invalidEffort = !!effort && !row?.levels.some((l) => l.id === effort)
    return { menu, chosen, row, effort, device, missing, invalidEffort }
  }
  const { menu, chosen, row, effort, device, missing, invalidEffort } = modelSelection()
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
  const agentField = (state: ProjectActionState) => (
    <>
      <label>
        <span>{t('settings.agentPicker')}</span>
        <Select
          compact
          aria-label={t('settings.agentPicker')}
          disabled={state.boundAgent}
          value={fields.agentId === null ? 'auto' : (fields.agentId ?? '')}
          onChange={(v) => change({ agentId: v === 'auto' ? null : v || undefined })}
          options={[
            { value: '', label: t('settings.globalAction') },
            { value: 'auto', label: t('settings.autoAction') },
            ...(fields.agentId && !agents.some((a) => a.id === fields.agentId)
              ? [{ value: fields.agentId, label: fields.agentId, disabled: true }]
              : []),
            ...agents.map((a) => ({ value: a.id, label: a.name })),
          ]}
        />
      </label>
    </>
  )
  const modelStatus = (menu: ActionMenu) => (
    <>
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
    </>
  )
  const modelFields = () => (
    <>
      {menu && (
        <>
          <label>
            <span>{t('settings.gitModel')}</span>
            <Select
              compact
              aria-label={t('settings.gitModel')}
              value={chosen === null ? '' : (row?.id ?? (missing ? '__missing' : '__custom'))}
              onChange={(v) => updateModel({ id: v === '__custom' ? '' : v || null })}
              options={[
                { value: '', label: t('settings.globalAction') },
                ...menu.models.map((m) => ({
                  value: m.id,
                  label: `${m.label}${m.preferred ? ` · ${t('settings.default')}` : ''}`,
                })),
                ...(missing ? [{ value: '__missing', label: String(chosen), disabled: true }] : []),
                ...(menu.dynamic && !device ? [{ value: '__custom', label: t('settings.gitModelInput') }] : []),
              ]}
            />
            <small>{t('settings.gitModelHint')}</small>
          </label>
          {menu.dynamic && <div>{modelStatus(menu)}</div>}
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
              <Select
                compact
                aria-label={t('settings.agentEffort')}
                value={effort ?? ''}
                onChange={(v) => updateModel({ id: row.id, effort: v || null })}
                options={[
                  { value: '', label: t('settings.globalAction') },
                  ...row.levels.map((l) => ({ value: l.id, label: l.label })),
                ]}
              />
            </label>
          )}
          {model && !ActionModel.safeParse(model).success && <div role="alert">{t('settings.invalidGitModel')}</div>}
        </>
      )}
    </>
  )
  const commandFields = (action: Action, state: ProjectActionState) => (
    <>
      {isLaunchAction(action) && (
        <label>
          <span>{t('settings.actionSurface')}</span>
          <Select
            compact
            aria-label={t('settings.actionSurface')}
            value={fields.surface ?? ''}
            onChange={(to) => {
              const v = to
              change({ surface: v === 'chat' || v === 'terminal' ? v : undefined })
            }}
            options={[
              { value: '', label: t('projectValue.default') },
              { value: 'chat', label: t('settings.chat') },
              { value: 'terminal', label: t('settings.terminal') },
            ]}
          />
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
    </>
  )
  const argumentFields = (state: ProjectActionState) => (
    <>
      <label>
        <span>{t('settings.actionArguments')}</span>
        <Select
          compact
          aria-label={t('settings.actionArguments')}
          disabled={state.boundArgs}
          value={fields.agentArgs === undefined ? 'inherit' : fields.agentArgs === null ? 'none' : 'custom'}
          onChange={(v) =>
            change({
              agentArgs: v === 'inherit' ? undefined : v === 'none' ? null : (state.fields.agentArgs ?? ''),
            })
          }
          options={[
            { value: 'inherit', label: t('settings.globalAction') },
            { value: 'none', label: t('settings.noArguments') },
            { value: 'custom', label: t('settings.customArguments') },
          ]}
        />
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
    </>
  )
  const saveControls = (state: ProjectActionState) => (
    <>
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
  )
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
          <Select
            compact
            aria-label={t('settings.gitAction')}
            disabled={!!dirty}
            value={action ?? ''}
            onChange={(v) => void choose(projectActions.find((a) => a === v))}
            options={[
              { value: '', label: t('settings.pickAction') },
              ...projectActions.map((a) => ({ value: a, label: t(`settings.${a}`) })),
            ]}
          />
          <small>{t('settings.actionHelp')}</small>
        </label>
        {action && state && (
          <>
            {agentField(state)}
            {modelFields()}
            {state.boundAgent && <small>{t('settings.boundAction')}</small>}
            {commandFields(action, state)}
            {argumentFields(state)}
            {saveControls(state)}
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
