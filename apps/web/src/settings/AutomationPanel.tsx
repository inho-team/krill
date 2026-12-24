import {
  AutomationTiming,
  AutomationDraft,
  type AutomationOptions,
  type AutomationItem,
  type AutomationPage,
  type ToolChange,
  isWorktreeName,
} from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { scheduleTime, parseRepeat, dayCodes, presets, repeatRule, localStart, type Repeat } from './automation-time.js'

type Change = Extract<ToolChange, { kind: `schedule${string}` }>
type Submit = (edit: Change) => Promise<AutomationPage>
export function AutomationShortcut() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  return (
    <section className="quick-editor" data-setting="showAutomationsButton">
      <label className="quick-check">
        <input
          type="checkbox"
          checked={settings.showAutomationsButton}
          onChange={(e) => void patch({ showAutomationsButton: e.target.checked })}
        />
        {t('settings.showAutomationsButton')}
      </label>
      <p>{t('settings.autoInfo')}</p>
    </section>
  )
}
type Screen =
  { edit: AutomationItem } | { options: AutomationOptions } | { history: NonNullable<AutomationPage['history']> }
export function AutomationPanel({
  page,
  submit,
  busy,
  refresh,
}: {
  page: AutomationPage
  submit: Submit
  busy: boolean
  refresh: ReactNode
}) {
  const { t, lang } = useI18n()
  const [screen, open] = useState<Screen>()
  const [pending, ask] = useState<{ edit: Change; name: string }>()
  const [query, search] = useState('')
  const [error, fail] = useState('')
  function back() {
    open(undefined)
    ask(undefined)
    fail('')
  }
  async function send(edit: Change) {
    fail('')
    try {
      const next = await submit(edit)
      if (next.invalidRule) {
        fail(t('settings.autoBad'))
        return
      }
      if (next.options) open({ options: next.options })
      else if (next.history) open({ history: next.history })
      else {
        back()
        search('')
      }
    } catch {
      fail(t('settings.autoFail'))
    }
  }
  const rows = page.items.filter((i) => (i.name + ' ' + i.agentId).toLowerCase().includes(query.trim().toLowerCase()))
  const history = screen && 'history' in screen ? screen.history : undefined
  const job = page.items.find((i) => i.id === history?.id)
  return (
    <section className="quick-editor automation-panel">
      {error && (
        <div
          role="alert"
          tabIndex={-1}
          ref={(el) => {
            el?.focus()
          }}
        >
          {error}
        </div>
      )}
      {screen && !('history' in screen) ? (
        <AutomationForm
          options={'options' in screen ? screen.options : undefined}
          item={'edit' in screen ? screen.edit : undefined}
          busy={busy}
          back={back}
          save={send}
        />
      ) : history && job ? (
        <fieldset disabled={busy}>
          <div className="cleanup-actions">
            <button onClick={back}>{t('settings.quickBack')}</button>
            <strong>
              {job.name} · {t('settings.autoHistory')}
            </strong>
          </div>
          {!history.runs.length && <p>{t('settings.autoEmpty')}</p>}
          <div className="prefs-list">
            {history.runs.map((run) => (
              <div key={run.id} className="quick-row tool-row">
                <div>
                  <strong>{t(`settings.autoRun.${run.status}`)}</strong> · {t(`settings.autoRun.${run.trigger}`)}
                  {run.waiting && ' · ' + t(`settings.autoRun.${run.waiting.on}`)}
                  <small>
                    {scheduleTime(run.scheduledFor, job.timezone, lang)} {run.workspaceDisplayName}
                  </small>
                </div>
              </div>
            ))}
          </div>
          {history.nextCursor && (
            <div className="cleanup-actions">
              <button
                onClick={() =>
                  void send({ kind: 'scheduleRuns', id: job.id, updatedAt: job.updatedAt, cursor: history.nextCursor! })
                }
              >
                {t('settings.autoMore')}
              </button>
            </div>
          )}
        </fieldset>
      ) : (
        <fieldset disabled={busy}>
          <div className="cleanup-actions">
            <input
              type="search"
              value={query}
              aria-label={t('settings.toolSearch')}
              placeholder={t('settings.toolSearch')}
              disabled={!!pending}
              onChange={(e) => search(e.target.value)}
            />
            {refresh}
            <button disabled={!!pending} onClick={() => void send({ kind: 'scheduleNew' })}>
              {t('settings.autoCreate')}
            </button>
          </div>
          {!rows.length && <p>{t(page.items.length ? 'settings.autoNoMatch' : 'settings.toolEmpty')}</p>}
          <div className="prefs-list">
            {rows.map((i) => {
              const ref = { id: i.id, updatedAt: i.updatedAt }
              const action = t(i.enabled ? 'settings.toolPause' : 'settings.toolResume')
              return (
                <div className="quick-row tool-row" key={i.id}>
                  <div>
                    <strong>{i.name}</strong>
                    <small>
                      {i.agentId} · {t(i.enabled ? 'settings.toolActive' : 'settings.toolInactive')}
                      {i.enabled &&
                        i.nextRunAt != null &&
                        ' · ' + t('settings.toolNext') + ' ' + scheduleTime(i.nextRunAt, i.timezone, lang)}
                    </small>
                    {!i.timing && !i.locked && <small>{t('settings.autoOther')}</small>}
                  </div>
                  {i.locked ? (
                    <small>{t('settings.toolLocked')}</small>
                  ) : pending && 'id' in pending.edit && pending.edit.id === i.id ? (
                    <div className="cleanup-actions" role="alert">
                      <strong>{pending.name}</strong>
                      {t(
                        pending.edit.kind === 'scheduleDelete'
                          ? 'settings.autoDeleteWarn'
                          : i.enabled
                            ? 'settings.toolConfirm'
                            : 'settings.autoWarn',
                      )}
                      <button autoFocus onClick={() => ask(undefined)}>
                        {t('settings.quickCancel')}
                      </button>
                      <button onClick={() => void send(pending.edit)}>{t('settings.toolApply')}</button>
                    </div>
                  ) : (
                    <div className="cleanup-actions">
                      <button disabled={!!pending} onClick={() => void send({ kind: 'scheduleRuns', ...ref })}>
                        {t('settings.autoHistory')}
                      </button>
                      {i.timing && (
                        <button disabled={!!pending} onClick={() => open({ edit: i })}>
                          {t('settings.quickEdit')}
                        </button>
                      )}
                      <button
                        disabled={!!pending}
                        onClick={() => ask({ name: action, edit: { kind: 'schedule', ...ref, enabled: !i.enabled } })}
                      >
                        {action}
                      </button>
                      {i.timing && !i.enabled && (
                        <button
                          disabled={!!pending}
                          onClick={() =>
                            ask({ name: t('settings.autoDelete'), edit: { kind: 'scheduleDelete', ...ref } })
                          }
                        >
                          {t('settings.autoDelete')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </fieldset>
      )}
    </section>
  )
}

function AutomationForm({
  options,
  item,
  back,
  save,
  busy,
}: {
  options: AutomationOptions | undefined
  item: AutomationItem | undefined
  back: () => void
  save: (edit: Change) => Promise<void>
  busy: boolean
}) {
  const { t, lang } = useI18n()
  const existing = item?.timing
  const [key] = useState(() => crypto.randomUUID())
  const [name, setName] = useState(existing?.name ?? '')
  const [prompt, setPrompt] = useState('')
  const [agentId, agent] = useState(options?.agents.find((a) => a.id === 'codex')?.id ?? options?.agents[0]?.id ?? '')
  const [repoId, repo] = useState(options?.projects[0]?.id ?? '')
  const project = options?.projects.find((p) => p.id === repoId)
  const [mode, changeMode] = useState(project?.folder ? 'existing' : 'new_per_run')
  const [workspaceId, workspace] = useState(project?.workspaces[0]?.id ?? '')
  const [baseBranch, branch] = useState('')
  const [skip, skipSetup] = useState(false)
  const [reuseSession, reuse] = useState(false)
  const [enabled, enable] = useState(false)
  const [timezone, zone] = useState(existing?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [start, setStart] = useState(() => localStart())
  const [missedRunGraceMinutes, grace] = useState(existing?.missedRunGraceMinutes ?? 720)
  const [repeat, change] = useState(() => parseRepeat(existing?.rrule ?? 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0'))
  const [changed, touch] = useState(false)
  const [review, confirm] = useState(false)
  function patch(p: Partial<Repeat>) {
    change((prev) => ({ ...prev, ...p }))
    touch(true)
  }
  const rrule = existing && !changed ? existing.rrule : repeatRule(repeat)
  const timing = AutomationTiming.safeParse({ name, timezone, rrule, missedRunGraceMinutes })
  const draft = AutomationDraft.safeParse({
    name,
    timezone,
    rrule,
    missedRunGraceMinutes,
    prompt,
    agentId,
    repoId,
    enabled,
    dtstart: new Date(start).getTime(),
    workspace:
      mode === 'existing'
        ? { mode, id: workspaceId, reuseSession }
        : { mode, baseBranch: baseBranch.trim() || undefined, setupDecision: skip ? 'skip' : 'inherit' },
  })
  const edit: Change | undefined =
    item && timing.success
      ? {
          kind: 'scheduleUpdate',
          id: item.id,
          updatedAt: item.updatedAt,
          timing: timing.data,
          ...(prompt.trim() ? { prompt } : {}),
        }
      : !item && draft.success
        ? { kind: 'scheduleCreate', creationKey: key, draft: draft.data }
        : undefined
  const unchanged =
    existing &&
    !prompt.trim() &&
    name.trim() === existing.name &&
    timezone === existing.timezone &&
    rrule === existing.rrule &&
    missedRunGraceMinutes === existing.missedRunGraceMinutes
  const invalid =
    !edit || (!item && mode === 'new_per_run' && !!baseBranch.trim() && !isWorktreeName(baseBranch.trim()))
  if (options && !project)
    return (
      <div className="cleanup-actions">
        {t('settings.autoNoProject')}
        <button onClick={back}>{t('settings.quickBack')}</button>
      </div>
    )
  if (review && edit)
    return (
      <fieldset disabled={busy}>
        <strong>{name}</strong>
        <div>
          {project?.name} {item?.agentId ?? agentId} · {timezone}
          <small>{rrule}</small>
        </div>
        {draft.success && (
          <div>
            {t('settings.autoWorkspace')} ·{' '}
            {mode === 'existing'
              ? project?.workspaces.find((w) => w.id === workspaceId)?.name
              : t('settings.autoNewTree')}
            {mode === 'existing' && reuseSession && <small>{t('settings.autoReuse')}</small>}
            {mode === 'new_per_run' && (
              <small>
                {baseBranch} {t(skip ? 'settings.autoSkip' : 'settings.autoInherit')}
              </small>
            )}
            <small>
              {t('settings.autoStart')} · {new Date(draft.data.dtstart).toLocaleString(lang)}
            </small>
          </div>
        )}
        <small>
          {t('settings.autoGrace')} · {missedRunGraceMinutes}
        </small>
        {prompt.trim() && (
          <div className="auto-prompt" data-private-input="">
            {prompt}
          </div>
        )}
        <p>{t((item?.enabled ?? enabled) ? 'settings.autoWarn' : 'settings.autoPaused')}</p>
        <div className="cleanup-actions">
          <button autoFocus onClick={() => confirm(false)}>
            {t('settings.quickCancel')}
          </button>
          <button onClick={() => void save(edit)}>{t('settings.autoSave')}</button>
        </div>
      </fieldset>
    )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!invalid && !unchanged) confirm(true)
      }}
    >
      <fieldset disabled={busy}>
        <label>
          {t('settings.autoName')}
          <input autoFocus required maxLength={256} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {options && project && (
          <>
            <small>{t('settings.autoProjectHint')}</small>
            <div className="auto-grid">
              <label>
                {t('settings.autoProject')}
                <select
                  aria-label={t('settings.autoProject')}
                  value={repoId}
                  onChange={(e) => {
                    const p = options.projects.find((v) => v.id === e.target.value)!
                    repo(p.id)
                    workspace(p.workspaces[0]?.id ?? '')
                    changeMode(p.folder ? 'existing' : 'new_per_run')
                    branch('')
                    reuse(false)
                    skipSetup(false)
                  }}
                >
                  {options.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('settings.autoAgent')}
                <select aria-label={t('settings.autoAgent')} value={agentId} onChange={(e) => agent(e.target.value)}>
                  {options.agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('settings.autoWorkspace')}
                <select
                  aria-label={t('settings.autoWorkspace')}
                  value={mode}
                  onChange={(e) => changeMode(e.target.value)}
                >
                  <option value="new_per_run" disabled={project.folder}>
                    {t('settings.autoNewTree')}
                  </option>
                  <option value="existing" disabled={!project.workspaces.length}>
                    {t('settings.autoExisting')}
                  </option>
                </select>
              </label>
              {mode === 'existing' ? (
                <label>
                  {t('settings.autoWorkspaceName')}
                  <select
                    aria-label={t('settings.autoWorkspaceName')}
                    value={workspaceId}
                    onChange={(e) => workspace(e.target.value)}
                  >
                    {project.workspaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  {t('settings.autoBase')}
                  <input value={baseBranch} onChange={(e) => branch(e.target.value)} />
                </label>
              )}
            </div>
            {options.truncated && <small>{t('settings.autoTruncated')}</small>}
            {mode === 'existing' ? (
              <label className="quick-check">
                <input type="checkbox" checked={reuseSession} onChange={(e) => reuse(e.target.checked)} />
                {t('settings.autoReuse')}
              </label>
            ) : (
              <label>
                {t('settings.autoSetup')}
                <select
                  aria-label={t('settings.autoSetup')}
                  value={skip ? 'skip' : 'inherit'}
                  onChange={(e) => skipSetup(e.target.value === 'skip')}
                >
                  <option value="inherit">{t('settings.autoInherit')}</option>
                  <option value="skip">{t('settings.autoSkip')}</option>
                </select>
              </label>
            )}
          </>
        )}
        <label>
          {t('settings.autoPrompt')}
          <textarea
            data-private-input=""
            required={!item}
            maxLength={64000}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        {item && <small>{t('settings.autoReplace')}</small>}
        <div className="auto-grid">
          <label>
            {t('settings.autoRepeat')}
            <select
              aria-label={t('settings.autoRepeat')}
              value={repeat.preset}
              onChange={(e) => patch({ preset: e.target.value as Repeat['preset'], raw: rrule })}
            >
              {presets.map((p) => (
                <option key={p} value={p}>
                  {t(`settings.${p}`)}
                </option>
              ))}
            </select>
          </label>
          {repeat.preset === 'autoCustom' ? (
            <label>
              {t('settings.autoRule')}
              <input required value={repeat.raw} onChange={(e) => patch({ raw: e.target.value })} />
            </label>
          ) : repeat.preset === 'autoHourly' ? (
            <label>
              {t('settings.autoMinute')}
              <input
                type="number"
                required
                min={0}
                max={59}
                value={repeat.time ? Number(repeat.time.slice(3)) : ''}
                onChange={(e) => patch({ time: e.target.value === '' ? '' : '09:' + e.target.value.padStart(2, '0') })}
              />
            </label>
          ) : (
            <label>
              {t('settings.autoTime')}
              <input type="time" required value={repeat.time} onChange={(e) => patch({ time: e.target.value })} />
            </label>
          )}
        </div>
        {repeat.preset === 'autoWeekly' && (
          <div className="auto-days">
            {dayCodes.map((code, i) => (
              <label key={code} className="quick-check">
                <input
                  type="checkbox"
                  checked={repeat.days.includes(code)}
                  onChange={(e) =>
                    patch({ days: dayCodes.filter((d) => (d === code ? e.target.checked : repeat.days.includes(d))) })
                  }
                />
                {new Date(2026, 0, 5 + i).toLocaleDateString(lang, { weekday: 'short' })}
              </label>
            ))}
          </div>
        )}
        <div className="auto-grid">
          <label>
            {t('settings.autoZone')}
            <input list="schedule-zones" required value={timezone} onChange={(e) => zone(e.target.value)} />
          </label>
          <datalist id="schedule-zones">
            {['UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          {!item && (
            <label>
              {t('settings.autoStart')}
              <input type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
          )}
          <label>
            {t('settings.autoGrace')}
            <input
              type="number"
              required
              min={1}
              value={missedRunGraceMinutes || ''}
              onChange={(e) => grace(e.target.valueAsNumber)}
            />
          </label>
        </div>
        <small>{t('settings.autoGraceHint')}</small>
        {!item && (
          <label className="quick-check">
            <input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
            {t('settings.autoEnable')}
          </label>
        )}
        {invalid && name.trim() && (item || prompt.trim()) && <small role="alert">{t('settings.autoBad')}</small>}
        <div className="cleanup-actions">
          <button type="button" onClick={back}>
            {t('settings.quickCancel')}
          </button>
          <button type="submit" disabled={invalid || !!unchanged}>
            {t('settings.autoReview')}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
