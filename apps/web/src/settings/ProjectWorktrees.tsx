import { Select } from '../theme/pick.js'
import {
  ProjectChange,
  WorkspacePath,
  isWorktreeName,
  type BaseRefs,
  type ProjectPreferences,
  type ProjectValues,
} from '@pitter/protocol'
import { useState, useEffect } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  host: string
  project: ProjectPreferences
  worktrees: PitterClient['worktrees']
  busy: boolean
  change: (updates: Partial<ProjectValues>) => Promise<void>
}
export function ProjectWorktrees({ host, project, worktrees, busy, change }: Props) {
  const { t } = useI18n()
  const { worktreeBaseRef: current, worktreeBasePath: directory, symlinkPaths: links } = project.values
  const [query, search] = useState('')
  const [result, receive] = useState<BaseRefs | null>()
  const [ref, pick] = useState(current ?? '')
  const [path, edit] = useState(directory ?? '')
  const [text, write] = useState(links?.join('\n') ?? '')
  const [confirmed, confirm] = useState(false)
  useEffect(() => {
    if (current === undefined) return
    let live = true
    const timer = setTimeout(() => {
      worktrees.refs(host, project.id, query.trim()).then(
        (r) => live && receive(r),
        () => live && receive(null),
      )
    }, 200)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [host, project.id, worktrees, current, query])
  const choices = [
    ...new Set([result?.defaultRef, ...(result?.refs ?? [])].filter((r): r is string => !!r && isWorktreeName(r))),
  ]
  const next = text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const valid = ProjectChange.safeParse({
    id: project.id,
    updates: { symlinkPaths: next },
    previousLinks: links,
  }).success
  const baseBranchFields = () => (
    <>
      {current !== undefined && (
        <>
          <label data-setting="worktreeBaseRef">
            <span>{t('settings.searchBase')}</span>
            <input
              type="search"
              value={query}
              onChange={(e) => {
                receive(undefined)
                search(e.target.value)
              }}
            />
          </label>
          <label>
            <span>{t('settings.worktreeBaseRef')}</span>
            <Select
              compact
              aria-label={t('settings.worktreeBaseRef')}
              value={ref}
              onChange={(v) => pick(v)}
              options={[
                ...(!choices.includes(ref)
                  ? [{ value: ref, label: ref || t('settings.default'), disabled: true }]
                  : []),
                ...choices.map((c) => ({ value: c, label: c })),
              ]}
            />
            {result === null && <small role="alert">{t('settings.baseFailed')}</small>}
          </label>
          <div className="cleanup-actions">
            <button
              disabled={!choices.includes(ref) || ref === current}
              onClick={() => void change({ worktreeBaseRef: ref })}
            >
              {t('settings.saveBase')}
            </button>
            {result?.defaultRef && choices.includes(result.defaultRef) && (
              <button
                disabled={current === result.defaultRef}
                onClick={() => {
                  pick(result.defaultRef!)
                  void change({ worktreeBaseRef: result.defaultRef! })
                }}
              >
                {t('settings.setDetected')} · {result.defaultRef}
              </button>
            )}
          </div>
        </>
      )}
    </>
  )
  return (
    <section className="quick-editor">
      <fieldset disabled={busy}>
        {baseBranchFields()}
        {directory !== undefined && (
          <>
            <label data-setting="worktreeBasePath">
              <span>{t('settings.worktreeBasePath')}</span>
              <input
                className="mono"
                value={path}
                onChange={(e) => edit(e.target.value)}
                maxLength={4096}
                placeholder={t('settings.default')}
              />
              <small>
                {t('settings.workspaceHint')} {t('settings.inheritPath')}
              </small>
            </label>
            <div className="cleanup-actions">
              <button
                disabled={directory === path.trim() || !WorkspacePath.safeParse(path.trim()).success}
                onClick={() => {
                  edit(path.trim())
                  void change({ worktreeBasePath: path.trim() })
                }}
              >
                {t('settings.savePath')}
              </button>
              <button
                disabled={!directory}
                onClick={() => {
                  edit('')
                  void change({ worktreeBasePath: '' })
                }}
              >
                {t('settings.useDevicePath')}
              </button>
            </div>
          </>
        )}
        {links && (
          <>
            <label data-setting="symlinkPaths">
              <span>{t('settings.symlinkPaths')}</span>
              <textarea
                className="mono"
                rows={3}
                value={text}
                spellCheck={false}
                onChange={(e) => {
                  write(e.target.value)
                  confirm(false)
                }}
              />
              <small>{t('settings.linksHint')}</small>
            </label>
            {!valid && <small role="alert">{t('settings.linksInvalid')}</small>}
            <label className="quick-check">
              <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
              {t('settings.confirmLinks')}
            </label>
            <div className="cleanup-actions">
              <button
                disabled={!valid || !confirmed || next.join('\n') === links.join('\n')}
                onClick={() => {
                  confirm(false)
                  write(next.join('\n'))
                  void change({ symlinkPaths: next })
                }}
              >
                {t('settings.saveLinks')}
              </button>
            </div>
          </>
        )}
      </fieldset>
    </section>
  )
}
