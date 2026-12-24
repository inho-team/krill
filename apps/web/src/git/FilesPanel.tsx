import type { FileEntry, GitChange } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useKept } from './kept.js'
import { useI18n } from '../i18n/index.js'
import { DotsIcon, FileIcon, ChevronDown } from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import { STATUS_COLOR } from './ChangeRow.js'

/** 숨기는 항목: 워크트리의 .git(파일 또는 폴더). */
const HIDDEN = new Set(['.git'])
const sortEntries = (list: FileEntry[]) =>
  list.filter((e) => !HIDDEN.has(e.name)).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))

const NONE: ReadonlySet<string> = new Set()

/**
 * Files 탭(시안 4.0.5절): mono 12.5, padding 12px. 폴더는 누르면 그때 읽는다.
 * 행 padding `8px 8px 8px {8+깊이×16}px`, 폴더 ▸ text3, 파일 · text4, 오른쪽 상태 글자.
 */
type FilesProps = {
  client: PitterClient
  worktree: WorktreeRef | undefined
  changes: GitChange[]
  notify(e: unknown): void
  onOpen(path: string): void
  /** 바뀌면 다시 읽는다(여기서 만들거나 지운 뒤). */
  rev?: number
  folders?: [ReadonlySet<string>, (next: ReadonlySet<string>) => void]
  showHidden?: boolean
  created?: string | undefined
  onRevealed?(): void
  /** 줄의 문맥 메뉴. 없으면 메뉴를 두지 않는다. */
  onMenu?: ((path: string, folder: boolean, x: number, y: number) => void) | undefined
}

/** 워크트리가 바뀌면 트리를 새로 만든다(이전 워크트리의 늦은 답은 사라진 트리로 가 버려진다). */
export function FilesPanel(p: FilesProps) {
  const { t } = useI18n()
  if (!p.worktree) return <div style={{ padding: 24, fontSize: 12, color: 'var(--muted)' }}>{t('git.noWorktree')}</div>
  return <FilesTree key={`${p.worktree.hostId}\u0000${p.worktree.worktreeId}`} {...p} worktree={p.worktree} />
}

function FilesTree(p: FilesProps & { worktree: WorktreeRef }) {
  const { t } = useI18n()
  const [dirs, setDirs] = useState<Record<string, FileEntry[]>>({})
  const own = useKept<ReadonlySet<string>>(p.client, p.worktree, 'folders', NONE)
  const [open, setOpen] = p.folders ?? own
  const [loaded, setLoaded] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const [scroll, saveScroll] = useKept(p.client, p.worktree, 'fileScroll', 0)
  const { created, onRevealed } = p
  const openRef = useRef(open)
  const generation = useRef(0)
  const requests = useRef(new Map<string, number>())
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!loaded || !viewport.current) return
    viewport.current.scrollTop = scroll
  }, [loaded, scroll])
  useEffect(() => {
    if (!created) return
    const row = Array.from(viewport.current?.querySelectorAll<HTMLElement>('[data-file-row]') ?? []).find(
      (el) => el.dataset.fileRow === created,
    )
    if (row) {
      row.scrollIntoView?.({ block: 'nearest' })
      onRevealed?.()
    }
  }, [dirs, created, onRevealed])
  useEffect(() => {
    openRef.current = open
  })
  const { client, worktree, notify } = p
  // 변경 목록이 바뀌면(새 파일 등) 루트와 펼친 폴더를 다시 읽는다. 사라진 폴더는 빠진다.
  const changesKey = `${p.rev ?? 0}\n${p.changes.map((c) => `${c.status}:${c.path}`).join('\n')}`
  const { onMenu } = p
  const menu = useLongPress((x, y, el) => onMenu?.(el.dataset.path!, 'folder' in el.dataset, x, y))

  useEffect(() => {
    let live = true
    const epoch = ++generation.current
    const folders = new Set(openRef.current)
    const paths = ['', ...folders]
    void Promise.allSettled(paths.map((d) => client.files.list(worktree.hostId, worktree.worktreeId, d))).then(
      (results) => {
        if (!live) return
        const root = results[0]!
        if (root.status === 'rejected') {
          setFailed(true)
          return notify(root.reason)
        }
        setFailed(false)
        const next: Record<string, FileEntry[]> = {}
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') next[paths[i]!] = sortEntries(r.value)
        })
        setDirs((old) => {
          for (const path of openRef.current) if (!folders.has(path) && old[path]) next[path] = old[path]
          return next
        })
        setLoaded(true)
      },
    )
    return () => {
      generation.current = epoch + 1
      live = false
    }
  }, [client, worktree.hostId, worktree.worktreeId, changesKey, notify])

  if (failed)
    return (
      <div role="alert" style={{ padding: 16 }}>
        {t('panel.readError')}
      </div>
    )
  if (!loaded) return <div style={{ padding: 24, fontSize: 12, color: 'var(--muted)' }}>{t('git.loading')}</div>

  const statusOf = new Map<string, GitChange['status']>()
  for (const c of p.changes) {
    const status = c.status === 'U' ? 'A' : c.status
    statusOf.set(c.path, status)
    let parent = c.path
    while (parent.includes('/')) {
      parent = parent.slice(0, parent.lastIndexOf('/'))
      statusOf.set(parent, statusOf.has(parent) && statusOf.get(parent) !== status ? 'M' : status)
    }
  }
  const toggle = (path: string) => {
    const next = new Set(open)
    if (next.has(path)) next.delete(path)
    else {
      next.add(path)
      const current = generation.current
      const seq = (requests.current.get(path) ?? 0) + 1
      requests.current.set(path, seq)
      if (!dirs[path])
        client.files
          .list(worktree.hostId, worktree.worktreeId, path)
          .then((list) => {
            if (generation.current === current && requests.current.get(path) === seq)
              setDirs((d) => ({ ...d, [path]: sortEntries(list) }))
          })
          .catch((e) => {
            if (generation.current === current && requests.current.get(path) === seq) notify(e)
          })
    }
    setOpen(next)
  }
  const rows = (dir: string, depth: number): React.ReactNode[] =>
    (dirs[dir] ?? []).flatMap((e) => {
      if (p.showHidden === false && e.name.startsWith('.')) return []
      const path = dir ? `${dir}/${e.name}` : e.name
      const status = statusOf.get(path)
      const row = (
        <div
          key={path}
          className="row"
          style={{ display: 'flex', alignItems: 'center' }}
          {...(onMenu && { 'data-path': path, ...(e.dir && { 'data-folder': '' }), ...menu })}
        >
          <button
            data-file-row={path}
            aria-expanded={e.dir ? open.has(path) : undefined}
            title={path}
            onClick={() => (e.dir ? toggle(path) : p.onOpen(path))}
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              height: !p.folders ? 36 : 26,
              padding: `0 6px 0 ${6 + depth * 16}px`,
              fontSize: 12.5,
              textAlign: 'left',
              color: status ? STATUS_COLOR[status] : e.dir ? 'var(--text3)' : 'var(--text4)',
            }}
          >
            <span aria-hidden style={{ display: 'flex', color: 'var(--muted)', width: 12, flex: 'none' }}>
              {e.dir && <ChevronDown size={11} style={{ transform: open.has(path) ? '' : 'rotate(-90deg)' }} />}
            </span>
            {e.dir ? (
              <svg aria-hidden width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor">
                <path d="M1.5 4Q1.5 3 2.5 3H6L8 5H14Q15 5 15 6V13H1.5Z" />
              </svg>
            ) : (
              <FileIcon size={13} />
            )}
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {e.name}
            </span>
            {status && <span style={{ color: STATUS_COLOR[status] }}>{status}</span>}
          </button>
          {onMenu && (
            <button
              className="hover-plus"
              aria-label={t('files.menu', { name: e.name })}
              title={t('files.menu', { name: e.name })}
              onClick={(ev) => {
                const b = ev.currentTarget.getBoundingClientRect()
                onMenu(path, e.dir, b.right, b.bottom)
              }}
              style={{ flex: 'none', width: 24, height: 24, marginRight: 4, borderRadius: 5, color: 'var(--muted)' }}
            >
              <DotsIcon size={14} />
            </button>
          )}
        </div>
      )
      return e.dir && open.has(path) ? [row, ...rows(path, depth + 1)] : [row]
    })
  return (
    <div
      ref={viewport}
      onScroll={(e) => saveScroll(e.currentTarget.scrollTop)}
      style={{ overflowY: 'auto', minHeight: 0, padding: '4px 8px 20px' }}
    >
      {rows('', 0)}
    </div>
  )
}
