import { ChangeGroups } from '../git/ChangeList.js'
import type { GitAction, GitChange } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, type DiffSource, type PitterStore, type WorktreeRef } from '../api/store.js'
import { CommitGraph } from '../git/CommitGraph.js'
import { BranchCompare, ChangesTabs } from '../git/BranchCompare.js'
import { ConflictBar } from '../git/ConflictBar.js'
import { ChangeRow } from '../git/ChangeRow.js'
import { ReviewTools } from '../git/ReviewBar.js'
import { DiscardDialog } from '../git/DiscardDialog.js'
import { useGit } from '../git/useGit.js'
import { useKept } from '../git/kept.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'
import { WorktreePicker } from './WorktreePicker.js'

/**
 * 모바일 Changes 화면(5.7절). 본문 padding 0 20px 12px, 간격 10.
 * 브랜치 전환·동작 칩·설명·Commit & push는 `모든 Git 기능` 화면(PanelScreen)에 있다. 체크박스가 없어 커밋하면 보이는 변경을 모두 올려 커밋한다.
 */
export function ChangesScreen(props: {
  store: PitterStore
  onBack(): void
  onOpened?(): void
  /** 데스크톱 Git 패널의 모든 기능(브랜치, 파일별 스테이지, 커밋 동작)을 여는 화면으로 간다. */
  onAll?(): void
  /** 등록한 폰은 충돌을 풀지 않는다(편집처럼 폰 앱에서 한다). */
  readOnly?: boolean
}) {
  // 워크트리가 바뀌면 커밋 메시지를 새로 시작한다.
  const selected = usePitter(props.store, (s) => s.selectedWorktree)
  return <ChangesBody key={selected ? `${selected.hostId}\u0000${selected.worktreeId}` : 'none'} {...props} />
}

function ChangesBody({
  store,
  onBack,
  onOpened,
  onAll,
  readOnly = false,
}: {
  store: PitterStore
  onBack(): void
  /** 변경 파일 diff 탭을 연 뒤(세션 화면으로 간다). */
  onOpened?(): void
  onAll?(): void
  readOnly?: boolean
}) {
  const { t } = useI18n()
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const git = useGit(store.client, selected, { full: true, onError: store.notify })
  const [message, setMessage] = useKept(store.client, selected, 'message', '')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState<{ first?: GitChange }>()
  const [compare, setCompare] = useKept(store.client, selected, 'compare', false)
  const { status, history } = git
  const conflicts = status?.changes.some((c) => c.conflict) ?? false

  const run = async (action: GitAction) => {
    setBusy(true)
    await git.act(action)
    setBusy(false)
  }
  const commit = async () => {
    if (!status) return
    setBusy(true)
    const rest = status.changes.filter((c) => c.area !== 'staged').map((c) => c.path)
    const staged = rest.length === 0 || (await git.act({ op: 'stage', paths: rest }))
    const ok = staged && (await git.act({ op: 'commit', message: message.trim() }))
    setBusy(false)
    if (ok) setMessage('')
  }
  const open = (ref: WorktreeRef, path: string, source: DiffSource) => {
    store.openFile(ref, path, source)
    onOpened?.()
  }
  const button = { height: 36, padding: '0 10px', borderRadius: 6, fontSize: 12 } as const

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '20px 20px 12px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={onBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.changes')}</h1>
        {onAll && (
          <button
            onClick={onAll}
            style={{
              height: 44,
              padding: '0 12px',
              borderRadius: 10,
              border: '1px solid var(--line2)',
              fontSize: 13,
              color: 'var(--text3)',
            }}
          >
            {t('mobile.allGit')}
          </button>
        )}
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 20px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <WorktreePicker store={store}>
          {(ref) =>
            !status ? (
              <div style={{ color: 'var(--muted)', fontSize: 14 }}>{t('git.loading')}</div>
            ) : (
              <>
                {!readOnly && (
                  <ConflictBar store={store} worktree={ref} git={git} run={run} busy={busy} touch onOpened={onOpened} />
                )}
                <ReviewTools
                  store={store}
                  worktree={ref}
                  git={git}
                  touch
                  commitField="mobile-commit-message"
                  onOpened={onOpened}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{t('git.graph')}</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {t('git.allBranches')} ▾
                  </span>
                  <span style={{ flex: 1 }} />
                  <button
                    disabled={busy}
                    onClick={() => void run({ op: 'pull' })}
                    style={{ ...button, border: '1px solid var(--line2)', color: 'var(--text3)' }}
                  >
                    {t('git.pull', { n: status.behind })}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void run({ op: 'push' })}
                    style={{ ...button, background: 'var(--accent-fill)', color: 'var(--accent-on)', fontWeight: 600 }}
                  >
                    {t('git.push', { n: status.ahead })}
                  </button>
                </div>
                {history && <CommitGraph commits={history.commits} unpushed={status.ahead} rowHeight={50} mobile />}
                <ChangesTabs compare={compare} onChange={setCompare} touch />
                {compare ? (
                  <BranchCompare
                    client={store.client}
                    worktree={ref}
                    head={status.head}
                    upstream={status.hasUpstream ? status.upstreamName : undefined}
                    upstreamOid={status.upstreamOid}
                    branches={git.branches ?? []}
                    uncommitted={status.changes.length}
                    touch
                    onOpen={(path, source) => open(ref, path, source)}
                  />
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <span className="lbl" style={{ flex: 1 }}>
                        {status.changes.length
                          ? t('mobile.changeCount', { n: status.changes.length })
                          : t('git.noChanges')}
                      </span>
                      {status.changes.length > 0 && (
                        <button
                          onClick={() => setDiscarding({})}
                          style={{ minHeight: 44, padding: '0 4px', fontSize: 13, color: 'var(--muted)' }}
                        >
                          {t('discard.open')}
                        </button>
                      )}
                    </div>
                    {status.incomplete && (
                      <div role="note" style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--hash)' }}>
                        {t('git.incomplete')}
                      </div>
                    )}
                    {status.changes.length > 0 && (
                      <div style={{ borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)' }}>
                        <div style={{ padding: '0 14px' }}>
                          <ChangeGroups changes={status.changes} touch>
                            {(c, tree) => (
                              <ChangeRow
                                key={c.path}
                                tree={tree}
                                change={c}
                                touch
                                onOpen={() => open(ref, c.path, { staged: c.area === 'staged' })}
                                onDiscard={c.conflict ? undefined : () => setDiscarding({ first: c })}
                              />
                            )}
                          </ChangeGroups>
                        </div>
                      </div>
                    )}
                  </>
                )}
                {discarding && (
                  <DiscardDialog
                    client={store.client}
                    worktree={ref}
                    first={discarding.first}
                    phone
                    notify={store.notify}
                    onDone={git.refresh}
                    onClose={() => setDiscarding(undefined)}
                  />
                )}
                <label htmlFor="mobile-commit-message" className="lbl">
                  {t('git.commitMessage')}
                </label>
                <input
                  id="mobile-commit-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  style={{
                    flex: 'none',
                    height: 44,
                    padding: '0 12px',
                    borderRadius: 10,
                    border: '1px solid var(--line2)',
                    background: 'var(--surface)',
                    // 16보다 작으면 iOS가 초점에 화면을 확대한다.
                    fontSize: 16,
                  }}
                />
                {conflicts && (
                  <div style={{ fontSize: 13, color: 'var(--redtext)' }}>
                    {t(readOnly ? 'git.conflictsPhone' : 'git.conflicts')}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    disabled={busy || conflicts || !message.trim() || status.changes.length === 0}
                    onClick={() => void commit()}
                    style={{
                      flex: 1,
                      height: 46,
                      borderRadius: 10,
                      background: 'var(--accent-fill)',
                      color: 'var(--accent-on)',
                      fontWeight: 600,
                    }}
                  >
                    {t('git.commit')}
                  </button>
                </div>
              </>
            )
          }
        </WorktreePicker>
      </div>
    </div>
  )
}
