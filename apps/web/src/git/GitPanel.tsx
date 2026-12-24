import type { GitAction, GitActionResult, GitChange } from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import type { DiffSource, WorktreeRef } from '../api/store.js'
import { BranchCompare, ChangesTabs } from './BranchCompare.js'
import { ChangeRow } from './ChangeRow.js'
import { DiscardDialog } from './DiscardDialog.js'
import { useKept } from './kept.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { BranchIcon } from '../theme/icons.js'
import { BranchMenu } from './BranchMenu.js'
import { CommitDraftControl } from './CommitDraftControl.js'
import { CommitGraph } from './CommitGraph.js'
import { useGit, type GitView } from './useGit.js'

export type GitPanelProps = {
  client: PitterClient
  worktree: WorktreeRef | undefined
  notify(e: unknown): void
  /** 변경 파일을 누르면 가운데에 diff 탭을 연다. */
  onOpenDiff(path: string, source: DiffSource): void
  /** App이 배지용으로 이미 읽고 있으면 그것을 쓴다. */
  view?: GitView
  /** 커밋 그래프 위에 놓을 것(PR과 메모). */
  review?: ((git: GitView) => ReactNode) | undefined
  /** 충돌로 멈췄을 때 브랜치 줄 아래에 놓을 것. 없으면 여기서는 풀 수 없다고 알린다. */
  conflict?: ((at: { git: GitView; run(action: GitAction): Promise<unknown>; busy: boolean }) => ReactNode) | undefined
  /** 폰 전체 화면: 커밋 줄도 손가락 크기(44)로 그린다. */
  touch?: boolean
}

/** 커밋 메시지 칸의 id. */
export const COMMIT_FIELD = 'git-commit-message'

const chip: CSSProperties = {
  height: 30,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 11.5,
  color: 'var(--text3)',
}

const NOTES = ['conflicted', 'empty', 'autostash-conflict', 'rebase-empty', 'stopped', 'stale'] as const
/** 결과 줄: note가 있으면 경고(충돌·빈 커밋·stash 남음), 없으면 동작별 완료 문구. */
export function resultLine(t: Translate, action: GitAction, r: GitActionResult): { text: string; warn: boolean } {
  if (r.note) {
    const known = NOTES.find((n) => n === r.note)
    return { text: known ? t(`git.note.${known}`) : r.note, warn: true }
  }
  return { text: resultText(t, action), warn: false }
}

function resultText(t: Translate, action: GitAction): string {
  switch (action.op) {
    case 'fetch':
      return t('git.fetched')
    case 'pull':
      return t('git.pulled')
    case 'push':
      return t('git.pushed')
    case 'commit':
      return action.push ? `${t('git.committed')} · ${t('git.pushed')}` : t('git.committed')
    case 'switch':
      return t('git.switched', { name: action.name })
    case 'continue':
      return t('conflict.continued')
    case 'abort':
      return t('conflict.aborted')
    default:
      return t('git.done')
  }
}

/** 데스크톱 Git 패널. 워크트리가 바뀌면 결과 줄을 새로 시작한다. 커밋 메시지는 워크트리마다 따로 남는다. */
export function GitPanel(props: GitPanelProps) {
  const key = props.worktree ? `${props.worktree.hostId}\u0000${props.worktree.worktreeId}` : 'none'
  return <GitPanelBody key={key} {...props} />
}

/** 시안 4.4절 ①–⑥. 본문 padding 16, 세로 간격 14. */
function GitPanelBody({ client, worktree, notify, onOpenDiff, view, review, conflict, touch }: GitPanelProps) {
  const { t } = useI18n()
  const own = useGit(client, view ? undefined : worktree, { full: true, onError: notify })
  const git = view ?? own
  const [menu, setMenu] = useState(false)
  const [result, setResult] = useState<{ text: string; warn: boolean } | undefined>()
  const [selected, setSelected] = useState<string | undefined>()
  const [message, setMessage] = useKept(client, worktree, 'message', '')
  const [description, setDescription] = useKept(client, worktree, 'description', '')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState<{ first?: GitChange }>()
  const [compare, setCompare] = useKept(client, worktree, 'compare', false)

  if (!worktree) return <Hint text={t('git.noWorktree')} />
  const { status, history, branches } = git
  if (!status) return <Hint text={t('git.loading')} />

  const run = async (action: GitAction) => {
    setBusy(true)
    const r = await git.act(action)
    setBusy(false)
    setResult(r ? resultLine(t, action, r) : undefined)
    return r
  }
  const staged = status.changes.filter((c) => c.area === 'staged')
  const conflicts = status.changes.some((c) => c.conflict)
  const branchName = status.branch ?? t('git.detached')
  const commit = history?.commits.find((c) => c.id === selected)
  /** orca는 원격 브랜치 위로만 rebase한다. */
  const remoteRef = commit?.refs.find((r) => r.kind === 'remote' && !r.name.endsWith('/HEAD'))?.name
  // 충돌한 파일을 스테이지하면 확인 없이 해결됨이 된다. 충돌은 위에서 푼다.
  const stageable = [...new Set(status.changes.filter((c) => !c.conflict).map((c) => c.path))]
  const fullMessage = description.trim() ? `${message.trim()}\n\n${description.trim()}` : message.trim()
  const doCommit = async (push: boolean) => {
    const ok = await run({ op: 'commit', message: fullMessage, ...(push ? { push: true } : {}) })
    if (ok) {
      setMessage('')
      setDescription('')
    }
  }

  return (
    <div
      data-panel="git"
      style={{ padding: touch ? 16 : 12, display: 'flex', flexDirection: 'column', gap: touch ? 14 : 10 }}
    >
      {/* ① 브랜치·Pull·Push */}
      <div style={{ position: 'relative', display: 'flex', gap: 8 }}>
        <button
          title={t('git.checkoutBranch')}
          aria-label={`${t('git.checkoutBranch')} ${branchName}`}
          aria-expanded={menu}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setMenu((m) => !m)}
          style={{
            flex: 1,
            minWidth: 0,
            height: 32,
            padding: '0 8px',
            borderRadius: 6,
            border: '1px solid var(--line2)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12,
            color: 'var(--text)',
          }}
        >
          <BranchIcon size={13} stroke={2.2} color="var(--green)" />
          <span
            className="mono"
            style={{
              flex: 1,
              minWidth: 0,
              textAlign: 'left',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {branchName}
          </span>
          <span style={{ fontSize: 10, color: 'var(--muted)' }}>⌄</span>
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ op: 'pull' })}
          style={{
            height: 32,
            padding: '0 10px',
            borderRadius: 6,
            border: '1px solid var(--line2)',
            fontSize: 12,
            color: 'var(--text3)',
          }}
        >
          {t('git.pull', { n: status.behind })}
        </button>
        <button
          disabled={busy}
          onClick={() => void run({ op: 'push' })}
          style={{
            height: 32,
            padding: '0 10px',
            borderRadius: 6,
            background: 'var(--accent)',
            color: '#1A1408',
            fontWeight: 600,
            fontSize: 12,
          }}
        >
          {t('git.push', { n: status.ahead })}
        </button>
        {menu && (
          <BranchMenu
            branches={branches ?? []}
            ahead={status.ahead}
            onDismiss={() => setMenu(false)}
            onPick={(b) => {
              setMenu(false)
              if (!b.current) void run({ op: 'switch', name: b.name, kind: b.kind })
            }}
            onCreate={(name) => {
              setMenu(false)
              void run({ op: 'switch', name, kind: 'new' })
            }}
          />
        )}
      </div>
      {conflict?.({ git, run, busy })}
      {/* ② 동작 칩 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button style={chip} disabled={busy} onClick={() => void run({ op: 'fetch' })}>
          {t('git.fetch')}
        </button>
        {(['git.stash', 'git.popStash', 'git.merge', 'git.rebase'] as const).map((k) => (
          <button key={k} style={chip} disabled title={t('git.notInOrca')}>
            {t(k)}
          </button>
        ))}
      </div>
      {result && (
        <div style={{ fontSize: 11.5, color: result.warn ? 'var(--hash)' : 'var(--green)' }}>
          {result.warn ? '! ' : '✓ '}
          {result.text}
        </div>
      )}
      {review?.(git)}
      {/* ⑥ 변경·커밋 */}
      <ChangesTabs compare={compare} onChange={setCompare} touch={touch} />
      {compare && (
        <BranchCompare
          client={client}
          worktree={worktree}
          head={status.head}
          branches={branches ?? []}
          uncommitted={status.changes.length}
          touch={touch}
          onOpen={onOpenDiff}
        />
      )}
      {!compare && (
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: 'var(--muted)' }}>
          <span>
            {status.changes.length
              ? t('git.changes', { n: status.changes.length, staged: staged.length })
              : t('git.noChanges')}
          </span>
          <span style={{ flex: 1 }} />
          {status.changes.length > 0 && (
            <button style={{ marginRight: 12, fontSize: 11, color: 'var(--muted)' }} onClick={() => setDiscarding({})}>
              {t('discard.open')}
            </button>
          )}
          {staged.length > 0 ? (
            <button
              style={{ fontSize: 11, color: 'var(--muted)' }}
              onClick={() => void run({ op: 'unstage', paths: staged.map((c) => c.path) })}
            >
              {t('git.unstageAll')}
            </button>
          ) : stageable.length > 0 ? (
            <button
              style={{ fontSize: 11, color: 'var(--muted)' }}
              onClick={() => void run({ op: 'stage', paths: stageable })}
            >
              {t('git.stageAll')}
            </button>
          ) : null}
        </div>
      )}
      {!compare && status.incomplete && (
        <div role="note" style={{ fontSize: 11.5, lineHeight: 1.45, color: 'var(--hash)' }}>
          {t('git.incomplete')}
        </div>
      )}
      {!compare && status.changes.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {(['staged', 'unstaged'] as const).map((area) => {
            const group = status.changes.filter((c) => (area === 'staged' ? c.area === 'staged' : c.area !== 'staged'))
            if (!group.length) return null
            return (
              <section key={area} data-area={area}>
                <h4 style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0' }}>
                  {t(area === 'staged' ? 'panel.staged' : 'panel.unstaged')} · {group.length}
                </h4>
                {group.map((c) => {
                  const on = c.area === 'staged'
                  return (
                    <ChangeRow
                      key={`${c.area}:${c.path}`}
                      change={c}
                      touch={touch}
                      lead={
                        <input
                          type="checkbox"
                          aria-label={c.path}
                          checked={on}
                          disabled={busy || !!c.conflict}
                          onChange={() => void run({ op: on ? 'unstage' : 'stage', paths: [c.path] })}
                        />
                      }
                      onOpen={() => onOpenDiff(c.path, { staged: on })}
                      onDiscard={c.conflict ? undefined : () => setDiscarding({ first: c })}
                    />
                  )
                })}
              </section>
            )
          })}
        </div>
      )}
      {discarding && (
        <DiscardDialog
          client={client}
          worktree={worktree}
          first={discarding.first}
          phone={touch}
          notify={notify}
          onDone={git.refresh}
          onClose={() => setDiscarding(undefined)}
        />
      )}
      <CommitDraftControl
        key={JSON.stringify([status.head, status.branch, staged])}
        field={COMMIT_FIELD}
        git={client.git}
        worktree={worktree}
        disabled={busy || conflicts || !staged.length || !!status.incomplete}
        hasText={!!(message || description)}
        touch={!!touch}
        apply={(title, body) => {
          setMessage(title)
          setDescription(body)
        }}
      />
      <input
        id={COMMIT_FIELD}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        style={{
          height: touch ? 44 : 34,
          padding: '0 12px',
          borderRadius: 6,
          border: '1px solid var(--line2)',
          background: 'var(--bg)',
          color: 'var(--text)',
          // 16보다 작으면 iOS가 초점에 화면을 확대한다.
          fontSize: touch ? 16 : 12,
        }}
      />
      <textarea
        rows={2}
        placeholder={t('git.description')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        style={{
          padding: '10px 12px',
          borderRadius: 6,
          border: '1px solid var(--line2)',
          background: 'var(--bg)',
          color: 'var(--text)',
          fontSize: touch ? 16 : 12,
          lineHeight: 1.5,
          resize: 'vertical',
          fontFamily: 'inherit',
        }}
      />
      <label
        title={t('git.notInOrca')}
        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text4)', opacity: 0.6 }}
      >
        <input type="checkbox" disabled />
        {t('git.amend')}
      </label>
      {conflicts && (
        <div style={{ fontSize: 11.5, color: 'var(--redtext)' }}>
          {t(conflict ? 'git.conflicts' : 'git.conflictsPhone')}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          disabled={busy || conflicts || !message.trim() || staged.length === 0}
          onClick={() => void doCommit(false)}
          style={{
            flex: 1,
            height: 34,
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 600,
            background: 'var(--accent)',
            color: '#1A1408',
          }}
        >
          {t('git.commit')}
        </button>
        <button
          disabled={busy || conflicts || !message.trim() || staged.length === 0}
          onClick={() => void doCommit(true)}
          style={{
            height: 34,
            padding: '0 10px',
            borderRadius: 6,
            border: '1px solid var(--line2)',
            fontSize: 12,
            color: 'var(--text)',
          }}
        >
          {t('git.commitPush')}
        </button>
      </div>{' '}
      {/* ③ 커밋 그래프 머리 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>{t('git.graph')}</span>
        <span style={{ flex: 1 }} />
        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {t('git.allBranches')} ▾
        </span>
      </div>
      {/* ④ 커밋 그래프 */}
      {history && (
        <CommitGraph
          commits={history.commits}
          unpushed={status.ahead}
          selected={selected}
          onSelect={setSelected}
          {...(touch ? { rowHeight: 44 } : {})}
        />
      )}
      {/* ⑤ 선택 커밋 카드 */}
      <div
        style={{
          borderRadius: 8,
          border: '1px solid var(--line2)',
          background: 'var(--surface)',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 11.5, display: 'flex', gap: 6, minWidth: 0 }}>
          {commit ? (
            <>
              <span className="mono" style={{ color: 'var(--hash)', flex: 'none' }}>
                {commit.shortId}
              </span>
              <span
                style={{ color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {commit.subject}
              </span>
            </>
          ) : (
            <span style={{ color: 'var(--muted)' }}>{t('git.pickCommit')}</span>
          )}
        </div>
        {commit && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={t('git.checkout')}
              tip={t('git.checkoutTip')}
              onClick={() => void run({ op: 'checkout', commitId: commit.id })}
            />
            <Chip
              label={t('git.cherryPick')}
              tip={t('git.cherryPickTip', { branch: branchName })}
              onClick={() => void run({ op: 'cherryPick', commitId: commit.id })}
            />
            <Chip
              label={t('git.rebaseHere')}
              tip={remoteRef ? t('git.rebaseHereTip', { base: remoteRef }) : t('git.rebaseNeedsRemote')}
              onClick={remoteRef ? () => void run({ op: 'rebaseOnto', base: remoteRef }) : undefined}
            />
            <Chip
              label={t('git.revert')}
              tip={t('git.revertTip')}
              onClick={() => void run({ op: 'revert', commitId: commit.id })}
            />
            <Chip
              label={t('git.createBranch')}
              tip={t('git.createBranchTip')}
              onClick={() => {
                const name = `branch-${commit.shortId}`
                void run({ op: 'createBranch', name, startPoint: commit.id })
              }}
            />
            <Chip label={t('git.tag')} tip={t('git.notInOrca')} />
            <Chip label={t('git.reset')} tip={t('git.notInOrca')} />
          </div>
        )}
      </div>
    </div>
  )
}

function Chip({ label, tip, onClick }: { label: string; tip: string; onClick?: (() => void) | undefined }) {
  return (
    <button style={chip} title={tip} disabled={!onClick} onClick={onClick}>
      {label}
    </button>
  )
}

function Hint({ text }: { text: string }): ReactNode {
  return <div style={{ padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--muted)' }}>{text}</div>
}
