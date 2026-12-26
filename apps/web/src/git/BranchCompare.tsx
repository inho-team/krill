import { ChangeList } from './ChangeList.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { GitBranch, GitCompare } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import type { DiffSource, WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ChangeRow } from './ChangeRow.js'
import { useKept } from './kept.js'

/**
 * Committed changes since diverging from the base branch. The base is remembered per worktree.
 * Rereads when head changes (new commit, branch switch).
 */
export function BranchCompare(p: {
  client: PitterClient
  worktree: WorktreeRef
  upstream?: string | undefined
  upstreamOid?: string | undefined
  head: string | null
  branches: GitBranch[]
  /** The number of uncommitted files, which are not part of the comparison. */
  uncommitted: number
  touch?: boolean | undefined
  onOpen(path: string, source: DiffSource): void
}) {
  const { t } = useI18n()
  const { client, head } = p
  const { hostId, worktreeId } = p.worktree
  const [base, setBase] = useKept(client, p.worktree, 'compareBase', '')
  const upstream = usePitterSettings().settings.sourceControlCompareAgainstUpstream && !base ? p.upstream : undefined
  const tip = upstream ? p.upstreamOid : undefined
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([hostId, worktreeId, base, head, retry, upstream, tip])
  const [response, setResponse] = useState<{ key: string; result?: GitCompare; error?: string }>()
  const { result, error } = response?.key === key ? response : {}
  useEffect(() => {
    let live = true
    client.git.compare(hostId, worktreeId, base || undefined, upstream).then(
      (r) => {
        if (!live) return
        setResponse({ key, result: r })
      },
      (e: unknown) => live && setResponse({ key, error: (e as Error).message }),
    )
    return () => {
      live = false
    }
  }, [client, hostId, worktreeId, base, key, upstream])

  const chosen = base || result?.base || ''
  const names = p.branches.map((b) => b.name)
  const size = p.touch ? 44 : 32
  const comparison = () => (
    <>
      {error !== undefined ? (
        <div role="alert" style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--redtext)' }}>
          {error}
          <button
            onClick={() => setRetry(retry + 1)}
            style={{ marginLeft: 8, minHeight: size, fontSize: 12.5, color: 'var(--accent)' }}
          >
            {t('compare.retry')}
          </button>
        </div>
      ) : !result ? (
        <Muted text={t('compare.loading')} />
      ) : result.state === 'blocked' ? (
        <div role="status" style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--text3)' }}>
          {t(`compare.${result.reason}`, { base: result.base ?? '' })}
          {result.reason === 'error' && result.message ? ` ${result.message}` : ''}
        </div>
      ) : (
        <>
          <Muted
            text={
              result.files.length
                ? t('compare.files', { n: result.files.length, base: result.base })
                : t('compare.none', { base: result.base })
            }
          />
          <div>
            <ChangeList files={result.files} touch={p.touch}>
              {(f, tree) => (
                <ChangeRow
                  key={f.path}
                  change={f}
                  tree={tree}
                  touch={p.touch}
                  onOpen={() =>
                    p.onOpen(f.path, {
                      base: result.base,
                      mergeBase: result.mergeBase,
                      head: result.head,
                      ...(f.oldPath ? { oldPath: f.oldPath } : {}),
                    })
                  }
                />
              )}
            </ChangeList>
          </div>
        </>
      )}
    </>
  )
  return (
    <div data-branch-compare style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--muted)' }}>
        <span style={{ flex: 'none' }}>{t('compare.base')}</span>
        <select
          className="mono"
          value={chosen}
          onChange={(e) => setBase(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            height: size,
            padding: '0 8px',
            borderRadius: 6,
            border: '1px solid var(--line2)',
            background: 'var(--bg)',
            color: 'var(--text)',
            fontSize: p.touch ? 16 : 12,
          }}
        >
          {base && <option value="">{t('settings.automaticBase')}</option>}
          {!chosen && <option value="">{t('compare.pick')}</option>}
          {chosen && !names.includes(chosen) && <option value={chosen}>{chosen}</option>}
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {comparison()}
      {p.uncommitted > 0 && <Muted text={t('compare.uncommitted', { n: p.uncommitted })} />}
    </div>
  )
}

const Muted = ({ text }: { text: string }) => (
  <div style={{ fontSize: 11.5, lineHeight: 1.5, color: 'var(--muted)' }}>{text}</div>
)

/** The buttons that switch between working changes and branch comparison. */
export function ChangesTabs(p: { compare: boolean; onChange(compare: boolean): void; touch?: boolean | undefined }) {
  const { t } = useI18n()
  return (
    <div role="tablist" style={{ display: 'flex', gap: 6 }}>
      {([false, true] as const).map((on) => (
        <button
          key={String(on)}
          role="tab"
          aria-selected={p.compare === on}
          onClick={() => p.onChange(on)}
          style={{
            flex: 1,
            height: p.touch ? 44 : 30,
            borderRadius: 6,
            border: '1px solid var(--line2)',
            fontSize: p.touch ? 14 : 12,
            color: p.compare === on ? 'var(--text)' : 'var(--muted)',
            background: p.compare === on ? 'var(--active)' : undefined,
          }}
        >
          {t(on ? 'compare.tab' : 'compare.working')}
        </button>
      ))}
    </div>
  )
}
