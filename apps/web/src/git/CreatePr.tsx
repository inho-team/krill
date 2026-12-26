import type { CreatedReview, GitBranch, GitHubRepo } from '@pitter/protocol'
import { useEffect, useId, useState } from 'react'
import { ApiFailure } from '../api/client.js'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { fieldLabel } from '../team/DialogFrame.js'
import { Button, CloseButton, fieldOf, Frame } from '../worktree/Frame.js'

function failure(t: Translate, r: Extract<CreatedReview, { state: 'failed' }>): string {
  switch (r.reason) {
    case 'changed':
      return t('pr.changed')
    case 'push_failed':
      return t('pr.pushFailed', { message: r.message })
    case 'validation':
    case 'unknown':
      return t('pr.createFailed', { message: r.message })
    default:
      return t('pr.createFailed', { message: t(`pr.block.${r.reason}`) })
  }
}

/** Shows the target repository and base branch, and creates the PR. If it is unknown whether it was created, does not create it again. */
export function CreatePr(p: {
  store: PitterStore
  worktree: WorktreeRef
  target: { repo: GitHubRepo; branch: string; base: string | null }
  push: boolean
  branches: GitBranch[]
  phone: boolean
  /** When it was created, or it is unknown whether it was. Rereads the state. */
  onDone(): void
  onClose(): void
}) {
  const { t } = useI18n()
  const { hostId, worktreeId } = p.worktree
  const { client } = p.store
  const { repo, branch } = p.target
  const [base, setBase] = useState(p.target.base ?? '')
  const [read, setRead] = useState<{ base: string; commits: number | null }>()
  /** The commit count for the current base. undefined while reading, null if unknown. */
  const commits = read?.base === base ? read.commits : undefined
  // Fields edited by the user are not overwritten when the base changes.
  const [auto, setAuto] = useState({ title: '', body: '' })
  const [title, setTitle] = useState<string>()
  const [body, setBody] = useState<string>()
  const [draft, setDraft] = useState(false)
  const [state, setState] = useState<'edit' | 'busy' | 'unknown'>('edit')
  const [error, setError] = useState<string>()
  const id = useId()

  useEffect(() => {
    if (!base) return
    let live = true
    client.review.draft(hostId, worktreeId, base).then(
      (d) => {
        if (!live) return
        setAuto(d)
        setRead({ base, commits: d.commits })
      },
      // Even if it cannot be filled in, the user can write it and create the PR.
      () => live && setRead({ base, commits: null }),
    )
    return () => {
      live = false
    }
  }, [client, hostId, worktreeId, base])

  const text = { title: title ?? auto.title, body: body ?? auto.body }
  const ready = state === 'edit' && !!base && commits !== undefined && commits !== 0 && !!text.title.trim()
  const create = async () => {
    setState('busy')
    setError(undefined)
    let r: CreatedReview
    try {
      r = await client.review.create(hostId, {
        worktree: worktreeId,
        branch,
        repo,
        base,
        title: text.title.trim(),
        body: text.body,
        draft,
        push: p.push,
      })
    } catch (e) {
      // Only when the server refused the request is it certain that nothing was created.
      const refused = e instanceof ApiFailure && e.error.code === 'bad_request'
      r = refused ? { state: 'failed', reason: 'validation', message: e.message } : { state: 'unknown' }
    }
    if (r.state === 'created' || r.state === 'exists') {
      p.onDone()
      p.onClose()
      return
    }
    if (r.state === 'failed') {
      setError(failure(t, r))
      setState('edit')
      return
    }
    p.onDone()
    setError(t('pr.unknown'))
    setState('unknown')
  }

  const bases = [
    ...new Set([
      ...(p.target.base ? [p.target.base] : []),
      ...p.branches.flatMap((b) =>
        b.kind === 'remote' && b.name.startsWith('origin/') && b.name !== 'origin/HEAD' ? [b.name.slice(7)] : [],
      ),
    ]),
  ].filter((b) => b !== branch)
  const field = fieldOf(p.phone)
  const label = { display: 'flex', flexDirection: 'column', gap: 6 } as const
  const fact = { fontSize: 13.5, overflowWrap: 'anywhere' } as const
  return (
    <Frame
      title={t('pr.title')}
      phone={p.phone}
      onClose={p.onClose}
      footer={
        <>
          <CloseButton phone={p.phone} onClose={p.onClose} />
          <Button phone={p.phone} kind="primary" disabled={!ready} onClick={() => void create()}>
            {t(state === 'busy' ? 'pr.busy' : p.push ? 'pr.push' : 'pr.title')}
          </Button>
        </>
      }
    >
      <span style={{ fontSize: 13.5, lineHeight: 1.5 }}>{t(p.push ? 'pr.leadPush' : 'pr.lead')}</span>
      <div style={label}>
        <span style={fieldLabel}>{t('pr.repo')}</span>
        <span className="mono" style={fact}>
          {repo.host && repo.host !== 'github.com' ? `${repo.host}/` : ''}
          {repo.owner}/{repo.repo}
        </span>
      </div>
      <div style={label}>
        <span style={fieldLabel}>{t('pr.branch')}</span>
        <span className="mono" style={fact}>
          {branch}
        </span>
      </div>
      <label style={label}>
        <span style={fieldLabel}>{t('pr.base')}</span>
        <select value={base} disabled={state !== 'edit'} onChange={(e) => setBase(e.target.value)} style={field}>
          {!base && <option value="" />}
          {bases.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label style={label}>
        <span style={fieldLabel}>{t('pr.name')}</span>
        <input
          value={text.title}
          maxLength={250}
          disabled={state !== 'edit'}
          onChange={(e) => setTitle(e.target.value)}
          style={field}
        />
      </label>
      <label htmlFor={id} style={label}>
        <span style={fieldLabel}>{t('pr.body')}</span>
        <textarea
          id={id}
          rows={6}
          value={text.body}
          disabled={state !== 'edit'}
          onChange={(e) => setBody(e.target.value)}
          style={{
            ...field,
            height: 'auto',
            padding: '8px 12px',
            lineHeight: 1.5,
            resize: 'vertical',
            fontFamily: 'inherit',
          }}
        />
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: p.phone ? 44 : 28, fontSize: 13.5 }}>
        <input
          type="checkbox"
          checked={draft}
          disabled={state !== 'edit'}
          onChange={(e) => setDraft(e.target.checked)}
          style={{ width: p.phone ? 20 : 15, height: p.phone ? 20 : 15, accentColor: 'var(--accent)' }}
        />
        {t('pr.draft')}
      </label>
      {base && commits !== null && (
        <span style={{ fontSize: 12.5, color: commits === 0 ? 'var(--redtext)' : 'var(--muted)' }}>
          {commits === undefined
            ? t('pr.drafting')
            : commits === 0
              ? t('pr.noCommits')
              : t('pr.commits', { n: commits })}
        </span>
      )}
      {error && (
        <span role="alert" style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
    </Frame>
  )
}
