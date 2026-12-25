import { ProjectAppearance } from './ProjectAppearance.js'
import { VisibilityEditor } from './VisibilityEditor.js'
import { ProjectIntegrations } from './ProjectIntegrations.js'
import { ProjectHooks } from './ProjectHooks.js'
import { ProjectDictionary } from './ProjectDictionary.js'
import { ProjectWorktrees } from './ProjectWorktrees.js'
import { ProjectActions } from './ProjectActions.js'
import { projectReviewKeys, ProjectChange } from '@pitter/protocol'
import type { ToolData, ProjectPreferences, ProjectValues } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const visibility = ['default', 'show', 'hide'] as const
const options = {
  setupAgentStartupPolicy: ['start-immediately', 'wait-for-setup'],
  issueSourcePreference: ['auto', 'upstream', 'origin'],
  forkSyncMode: ['ask', 'safe-auto', 'off'],
  externalWorktreeVisibility: visibility,
  agentWorktreeVisibility: visibility,
} as const
export function Projects({
  client,
  id,
  worktrees,
}: {
  worktrees: PitterClient['worktrees']
  client: PitterClient['settings']
  id: string
}) {
  const { t } = useI18n()
  const [rows, setRows] = useState<ProjectPreferences[]>()
  const [profiles, setProfiles] = useState<Extract<ToolData, { page: 'profiles' }>['items']>()
  const [selected, select] = useState('')
  const [busy, save] = useState(false)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client.tools(id, 'profiles').then(
      (data) => {
        if (live) setProfiles(data.page === 'profiles' ? data.items : [])
      },
      () => {
        if (live) setProfiles([])
      },
    )
    client.projects(id).then(
      (r) => live && setRows(r),
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
    }
  }, [client, id, attempt])
  const project = rows?.find((r) => r.id === selected)
  const picked = project?.values.browserProfileId
  const choices = profiles?.filter((p) => !p.managed || p.id === picked)
  const loaded = choices?.some((p) => p.id === 'default')
  async function change(updates: Partial<ProjectValues>) {
    if (!project || busy) return
    save(true)
    try {
      const updated = await client.changeProject(id, {
        id: project.id,
        updates,
        ...(updates.dictationTerms ? { previousTerms: project.values.dictationTerms } : {}),
        ...(updates.symlinkPaths ? { previousLinks: project.values.symlinkPaths } : {}),
      })
      setRows((prev) =>
        prev?.map((r) =>
          r.id === updated.id
            ? { ...updated, ...(r.groupName && updated.groupId === r.groupId ? { groupName: r.groupName } : {}) }
            : r,
        ),
      )
    } catch (e) {
      fail(String(e))
    } finally {
      save(false)
    }
  }
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button
          onClick={() => {
            setRows(undefined)
            fail('')
            retry((a) => a + 1)
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!rows) return <div role="status">{t('hostPrefs.loading')}</div>
  const groups = new Map<string, ProjectPreferences[]>()
  for (const row of rows) {
    const key = row.groupName ? (row.groupId ?? '') : ''
    const bucket = groups.get(key) ?? []
    bucket.push(row)
    groups.set(key, bucket)
  }
  if (!rows.length) return <p>{t('settings.noProjects')}</p>
  const identityFields = () => (
    <>
      {project && (
        <div key={project.id} className="prefs-list">
          {(['displayName', 'badgeColor'] as const).map((key) => (
            <form
              className="project-field"
              key={key + project.values[key]}
              onSubmit={(e) => {
                e.preventDefault()
                const value = String(new FormData(e.currentTarget).get(key)).trim()
                if (value) void change({ [key]: value })
              }}
            >
              <label>
                <span>{t(`settings.${key}`)}</span>
                <input
                  type={key === 'badgeColor' ? 'color' : 'text'}
                  name={key}
                  disabled={busy}
                  required
                  maxLength={256}
                  defaultValue={project.values[key]}
                />
              </label>
              <button disabled={busy} type="submit">
                {t('file.save')}
              </button>
            </form>
          ))}
          <label>
            <span>
              {t('settings.browserProfileId')}
              <small>{t(profiles && !loaded ? 'settings.profileUnavailable' : 'settings.profileScope')}</small>
            </span>
            <select
              aria-label={t('settings.browserProfileId')}
              value={picked ?? ''}
              disabled={busy || !loaded}
              onChange={(e) => void change({ browserProfileId: e.target.value || null })}
            >
              <option value="">{t('projectValue.default')}</option>
              {picked && !choices?.some((p) => p.id === picked) && (
                <option disabled value={picked}>
                  {t('settings.profileUnavailable')}
                </option>
              )}
              {choices?.map((p) => (
                <option key={p.id} disabled={p.managed} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {project.git &&
            projectReviewKeys.map((k) => {
              const value = project.values[k]
              if (value === undefined) return null
              return (
                <label key={k}>
                  <span>{t(`settings.${k}`)}</span>
                  <select
                    disabled={busy}
                    value={value === null ? 'inherit' : value ? 'on' : 'off'}
                    onChange={(e) =>
                      void change({ [k]: e.target.value === 'inherit' ? null : e.target.value === 'on' })
                    }
                  >
                    <option value="inherit">{t('projectValue.default')}</option>
                    <option value="on">{t('settings.reviewOn')}</option>
                    <option value="off">{t('settings.reviewOff')}</option>
                  </select>
                </label>
              )
            })}
          {(Object.keys(options) as (keyof typeof options)[]).map(
            (key) =>
              (project.git || key === 'setupAgentStartupPolicy') && (
                <label key={key}>
                  <span>{t(`settings.${key}`)}</span>
                  <select
                    disabled={busy}
                    value={project.values[key] ?? 'default'}
                    onChange={(e) => void change({ [key]: e.target.value === 'default' ? null : e.target.value })}
                  >
                    {options[key].map((v) => (
                      <option key={v} value={v}>
                        {t(`projectValue.${v}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ),
          )}
        </div>
      )}
    </>
  )
  const projectPolicies = () => (
    <>
      {project && (
        <ProjectAppearance
          key={JSON.stringify(['icon', id, project.id])}
          busy={busy}
          change={change}
          values={project.values}
        />
      )}
      <VisibilityEditor
        key={JSON.stringify(['visibility', id, project?.id, project?.values.agentWorktreeVisibility])}
        host={id}
        project={project?.git && project.values.symlinkPaths !== undefined ? project.id : undefined}
        client={client}
        busy={busy}
      />
      {project?.git && (
        <ProjectIntegrations
          key={JSON.stringify(['services', id, project.id, project.values.issueSourcePreference])}
          host={id}
          project={project}
          client={client}
          busy={busy}
        />
      )}
      {project && (
        <ProjectHooks
          key={JSON.stringify(['hooks', id, project.id])}
          host={id}
          project={project}
          client={client}
          busy={busy}
        />
      )}
      {project?.git && (
        <ProjectWorktrees
          key={'worktree-' + project.id}
          host={id}
          project={project}
          worktrees={worktrees}
          busy={busy}
          change={change}
        />
      )}
      {project?.values.dictationTerms && (
        <ProjectDictionary
          key={'terms-' + project.id}
          terms={project.values.dictationTerms}
          busy={busy}
          change={change}
        />
      )}
      {project?.git && (
        <ProjectActions
          key={JSON.stringify([id, project.id])}
          client={client}
          id={project.id}
          host={id}
          busy={busy}
          setBusy={save}
        />
      )}
      {project &&
        (project.formatterAvailable ? (
          <FormatterForm
            key={JSON.stringify([project.id, project.values.editorFormatter])}
            project={project}
            busy={busy}
            change={change}
          />
        ) : (
          <p>{t('settings.formatterUnavailable')}</p>
        ))}
    </>
  )
  return (
    <>
      <div className="prefs-list">
        <label>
          <span>{t('settings.projectPicker')}</span>
          <select disabled={busy} value={selected} onChange={(e) => select(e.target.value)}>
            <option disabled value="">
              {t('settings.projectPrompt')}
            </option>
            {Array.from(groups, ([id, members]) => {
              const options = members
                .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.values.displayName}
                    {rows.some((x) => x.id !== r.id && x.values.displayName === r.values.displayName)
                      ? ' · ' + (rows.indexOf(r) + 1)
                      : ''}
                  </option>
                ))
              return id ? (
                <optgroup key={id} label={members[0]!.groupName!}>
                  {options}
                </optgroup>
              ) : (
                options
              )
            })}
          </select>
        </label>
      </div>
      {busy && <span role="status">{t('hostPrefs.saving')}</span>}
      {identityFields()}
      {projectPolicies()}
    </>
  )
}

const defaults = '**/*.{ts,tsx,js,jsx,json,css,scss,html,md,yaml,yml}'
function FormatterForm({
  project,
  busy,
  change,
}: {
  project: ProjectPreferences
  busy: boolean
  change: (updates: Partial<ProjectValues>) => Promise<void>
}) {
  const { t } = useI18n()
  const current = project.values.editorFormatter
  const [command, setCommand] = useState(current?.command ?? '')
  const [show, setShow] = useState(false)
  const [patterns, setPatterns] = useState(current?.include.join('\n') ?? defaults)
  const updates = {
    editorFormatter: {
      command: command.trim(),
      include: patterns
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean),
    },
  }
  const valid = ProjectChange.safeParse({ id: project.id, updates }).success
  const dirty =
    updates.editorFormatter.command !== (current?.command ?? '') ||
    updates.editorFormatter.include.join('\n') !== (current?.include.join('\n') ?? defaults)
  return (
    <form
      className="quick-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && dirty && !busy) void change(updates)
      }}
    >
      <fieldset disabled={busy}>
        <label>
          <span>{t('settings.editorFormatter')}</span>
          <input
            type={show ? 'text' : 'password'}
            className="mono"
            autoComplete="off"
            aria-label={t('settings.editorFormatter')}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            maxLength={4096}
            spellCheck={false}
            placeholder={'prettier --stdin-filepath "${file}"'}
          />
          <small>{t('settings.formatterHelp')}</small>
        </label>
        <label className="quick-check">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          {t('settings.showFormatter')}
        </label>
        <label>
          <span>{t('settings.formatterPatterns')}</span>
          <textarea
            aria-label={t('settings.formatterPatterns')}
            rows={3}
            value={patterns}
            onChange={(e) => setPatterns(e.target.value)}
            spellCheck={false}
          />
          <small>{t('settings.patternHelp')}</small>
        </label>
        {!valid && <div role="alert">{t('settings.formatterInvalid')}</div>}
        <div className="cleanup-actions">
          <button disabled={!dirty || !valid} type="submit">
            {t('settings.saveFormatter')}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
