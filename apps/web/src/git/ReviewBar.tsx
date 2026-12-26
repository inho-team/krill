import type { GitStatus, ReviewStatus } from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { RefreshIcon } from '../theme/icons.js'
import { ChecksList } from './ChecksList.js'
import { webUrl } from './checks.js'
import { CreatePr } from './CreatePr.js'
import { NotesBar } from './NotesBar.js'
import type { GitView } from './useGit.js'
import { useReview } from './useReview.js'

type Props = {
  store: PitterStore
  worktree: WorktreeRef
  git: GitView
  touch?: boolean | undefined
  /** The id of this screen's commit message field. */
  commitField: string
  onOpened?: (() => void) | undefined
}

/** Review tools above the commit graph: the PR and checks, and notes to send. */
export function ReviewTools(p: Props) {
  return (
    <>
      {p.git.status && <ReviewBar {...p} status={p.git.status} />}
      <NotesBar store={p.store} worktree={p.worktree} touch={p.touch} onOpened={p.onOpened} />
    </>
  )
}

/** Why it cannot be created. If it is unknown whether a PR exists, that comes first. */
function why(t: Translate, s: ReviewStatus): string {
  if (s.block === 'unknown' && s.lookup === 'unavailable') return t('pr.block.lookup')
  return s.block ? t(`pr.block.${s.block}`) : t('pr.none')
}

export function ReviewBar({
  checksOnly,
  store,
  worktree,
  git,
  status: at,
  touch = false,
  commitField,
  onOpened,
}: Props & { status: GitStatus; checksOnly?: boolean }) {
  const { t } = useI18n()
  const { status, checks, error, loading, refresh, restarted } = useReview(store.client, worktree, at)
  const [creating, setCreating] = useState<ReviewStatus>()
  const [pulling, setPulling] = useState(false)
  const height = touch ? 44 : 32
  const quiet: CSSProperties = {
    height,
    padding: '0 12px',
    borderRadius: 6,
    border: '1px solid var(--line2)',
    fontSize: 12.5,
    display: 'inline-flex',
    alignItems: 'center',
    textDecoration: 'none',
    color: 'var(--text)',
  }
  const main: CSSProperties = {
    ...quiet,
    border: 0,
    background: 'var(--accent-fill)',
    color: 'var(--accent-on)',
    fontWeight: 600,
  }

  const action = (s: ReviewStatus): ReactNode => {
    const link = webUrl(s.link?.url)
    if (link)
      return (
        <a href={link} target="_blank" rel="noopener noreferrer" style={quiet}>
          {s.link?.number ? t('pr.open', { n: s.link.number }) : t('pr.openAny')}
        </a>
      )
    if (s.block === 'dirty')
      return (
        <button onClick={() => document.getElementById(commitField)?.focus()} style={quiet}>
          {t('pr.commitFirst')}
        </button>
      )
    if (s.block === 'needs_sync')
      return (
        <button
          disabled={pulling}
          onClick={() => {
            setPulling(true)
            void git.act({ op: 'pull' }).finally(() => setPulling(false))
          }}
          style={quiet}
        >
          {t('pr.pullFirst')}
        </button>
      )
    const push = s.block === 'no_upstream' || s.block === 'needs_push'
    return (
      <button
        disabled={!push && s.block !== null}
        onClick={() => setCreating(s)}
        style={{ ...main, opacity: !push && s.block !== null ? 0.45 : 1 }}
      >
        {t(push ? 'pr.push' : 'pr.title')}
      </button>
    )
  }

  const pr = status?.pr
  return (
    <div
      data-review-bar
      style={{
        flex: 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '6px 6px 6px 12px',
        borderRadius: 8,
        border: '1px solid var(--line2)',
        background: 'var(--surface)',
        fontSize: 12.5,
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {!status ? (
          <span style={{ flex: 1, color: 'var(--muted)' }}>{error ? '' : t('pr.checking')}</span>
        ) : pr ? (
          <>
            <a
              href={webUrl(pr.url)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${pr.title}\n${t('pr.newTab')}`}
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: height,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                color: 'var(--text)',
              }}
            >
              <b style={{ flex: 'none' }}>#{pr.number}</b>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pr.title}</span>
            </a>
            <span style={{ flex: 'none', color: pr.state === 'open' ? 'var(--green)' : 'var(--muted)' }}>
              {t(`pr.state.${pr.state}`)}
            </span>
          </>
        ) : (
          <span style={{ flex: 1, minWidth: 0, lineHeight: 1.45 }}>{why(t, status)}</span>
        )}
        <button
          aria-label={t('pr.refresh')}
          title={t('pr.refresh')}
          disabled={loading}
          onClick={() => void refresh()}
          style={{
            flex: 'none',
            width: height,
            height,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--muted)',
            opacity: loading ? 0.45 : 1,
          }}
        >
          <RefreshIcon size={14} />
        </button>
      </div>
      {error && (
        <span role="alert" style={{ lineHeight: 1.45, color: 'var(--redtext)', overflowWrap: 'anywhere' }}>
          {t('pr.failed', { message: error })}
        </span>
      )}
      {!checksOnly && status && !pr && status.block !== 'unsupported_provider' && status.block !== 'default_branch' && (
        <div style={{ display: 'flex' }}>{action(status)}</div>
      )}
      {pr && (pr.state === 'open' || pr.state === 'draft') && (
        <ChecksList
          store={store}
          worktree={worktree}
          pr={pr}
          checks={checks ?? []}
          touch={touch}
          onRestarted={restarted}
          onOpened={onOpened}
        />
      )}
      {creating?.repo && creating.branch && (
        <CreatePr
          store={store}
          worktree={worktree}
          target={{ repo: creating.repo, branch: creating.branch, base: creating.base }}
          push={creating.block !== null}
          branches={git.branches ?? []}
          phone={touch}
          onDone={() => {
            git.refresh()
            void refresh()
          }}
          onClose={() => setCreating(undefined)}
        />
      )}
    </div>
  )
}
