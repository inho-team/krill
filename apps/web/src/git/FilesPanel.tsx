import type { FileEntry, GitChange } from '@krill/protocol'
import { useEffect, useState } from 'react'
import type { KrillClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { STATUS_COLOR } from './GitPanel.js'

/** 숨기는 항목: 워크트리의 .git(파일 또는 폴더). */
const HIDDEN = new Set(['.git'])
const sortEntries = (list: FileEntry[]) =>
  list.filter((e) => !HIDDEN.has(e.name)).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))

/**
 * Files 탭(시안 4.0.5절): mono 12, padding 8px 10px. 폴더는 누르면 그때 읽는다.
 * 행 padding `3px 8px 3px {8+깊이×14}px`, 폴더 ▸ text3, 파일 · text4, 오른쪽 상태 글자.
 */
export function FilesPanel(p: {
  client: KrillClient
  worktree: WorktreeRef | undefined
  changes: GitChange[]
  notify(e: unknown): void
  onOpen(path: string): void
}) {
  const { t } = useI18n()
  const [dirs, setDirs] = useState<Record<string, FileEntry[]>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [loadedFor, setLoadedFor] = useState<string | undefined>()
  const key = p.worktree ? `${p.worktree.hostId}\u0000${p.worktree.worktreeId}` : undefined
  const { client, worktree, notify } = p

  // 워크트리가 바뀌면 처음부터 다시 읽는다(늦게 온 이전 답은 버린다).
  useEffect(() => {
    if (!worktree) return
    let live = true
    client.files
      .list(worktree.hostId, worktree.worktreeId, '')
      .then((list) => {
        if (!live) return
        setDirs({ '': sortEntries(list) })
        setOpen(new Set())
        setLoadedFor(key)
      })
      .catch((e: unknown) => live && notify(e))
    return () => {
      live = false
    }
    // worktree 객체는 렌더마다 새로 만들어질 수 있어 key로 비교한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, notify])

  if (!worktree) return <div style={{ padding: 24, fontSize: 12, color: 'var(--muted)' }}>{t('git.noWorktree')}</div>
  if (loadedFor !== key)
    return <div style={{ padding: 24, fontSize: 12, color: 'var(--muted)' }}>{t('git.loading')}</div>

  const statusOf = new Map(p.changes.map((c) => [c.path, c.status === 'U' ? 'A' : c.status]))
  const toggle = (path: string) => {
    const next = new Set(open)
    if (next.has(path)) next.delete(path)
    else {
      next.add(path)
      if (!dirs[path])
        client.files
          .list(worktree.hostId, worktree.worktreeId, path)
          .then((list) => setDirs((d) => ({ ...d, [path]: sortEntries(list) })))
          .catch(notify)
    }
    setOpen(next)
  }
  const rows = (dir: string, depth: number): React.ReactNode[] =>
    (dirs[dir] ?? []).flatMap((e) => {
      const path = dir ? `${dir}/${e.name}` : e.name
      const status = statusOf.get(path)
      const row = (
        <button
          key={path}
          data-file-row={path}
          className="row mono"
          onClick={() => (e.dir ? toggle(path) : p.onOpen(path))}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: `3px 8px 3px ${8 + depth * 14}px`,
            fontSize: 12,
            textAlign: 'left',
            color: e.dir ? 'var(--text3)' : 'var(--text4)',
          }}
        >
          <span style={{ color: 'var(--muted)', width: 8, flex: 'none' }}>
            {e.dir ? (open.has(path) ? '▾' : '▸') : '·'}
          </span>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {e.name}
          </span>
          {status && <span style={{ color: STATUS_COLOR[status as GitChange['status']] }}>{status}</span>}
        </button>
      )
      return e.dir && open.has(path) ? [row, ...rows(path, depth + 1)] : [row]
    })
  return <div style={{ padding: '8px 10px' }}>{rows('', 0)}</div>
}
