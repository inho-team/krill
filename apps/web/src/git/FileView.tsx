import type { FileContent, GitDiff } from '@pitter/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { usePitter, type FileTab, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DiffView, type DiffNotes } from './DiffView.js'
import { notesOf } from './notes.js'
import { NotesBar } from './NotesBar.js'
import { GIT_POLL_MS } from './useGit.js'

/** 가운데 파일 탭: 읽기 전용 내용 또는 변경(diff). */
export function FileView({ store, tab }: { store: PitterStore; tab: FileTab }) {
  const { client, notify } = store
  const { t } = useI18n()
  const [file, setFile] = useState<FileContent | undefined>()
  const [diff, setDiff] = useState<GitDiff | undefined>()
  const root = useRef<HTMLDivElement>(null)
  const { hostId, worktreeId, path, diff: source } = tab
  useEffect(() => {
    let live = true
    let failed = false
    const read = async () => {
      try {
        if (!source) {
          const f = await client.files.read(hostId, worktreeId, path)
          if (live) setFile(f)
          return
        }
        const d =
          'staged' in source
            ? await client.git.diff(hostId, worktreeId, path, source.staged)
            : await client.git.compareDiff(hostId, worktreeId, { ...source, path })
        failed = false
        // 같은 내용이면 다시 비교하지 않는다.
        if (live) setDiff((was) => (JSON.stringify(was) === JSON.stringify(d) ? was : d))
      } catch (e) {
        if (live && !failed) notify(e)
        failed = true
      }
    }
    void read()
    // 에이전트가 고치는 동안 보이는 비교를 새로 읽는다. 커밋끼리의 비교는 바뀌지 않는다.
    if (!source || !('staged' in source)) return () => void (live = false)
    let reading = false
    const timer = setInterval(() => {
      if (reading || document.hidden || !root.current?.offsetParent) return
      reading = true
      void read().finally(() => (reading = false))
    }, GIT_POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [client, hostId, worktreeId, path, source, notify])

  const all = usePitter(store, (s) => s.notes)
  const notes = useMemo(
    (): DiffNotes => ({
      list: notesOf(all, { hostId, worktreeId }).filter((n) => n.path === path),
      add: (spot, text) => store.addNote({ hostId, worktreeId, path, ...spot, text }),
      edit: store.editNote,
      remove: (id) => void store.deleteNote(id),
    }),
    [store, all, hostId, worktreeId, path],
  )
  const box = {
    flex: 1,
    minWidth: 0,
    overflow: 'auto',
    margin: 0,
    padding: '12px 16px',
    fontSize: 12.5,
    lineHeight: 1.55,
    color: 'var(--text)',
  } as const
  const note = (text: string) => (
    <div style={{ padding: '8px 16px', fontSize: 12, color: 'var(--muted)', borderBottom: '1px solid var(--line)' }}>
      {text}
    </div>
  )
  return (
    <div
      ref={root}
      data-file-view={tab.path}
      style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}
    >
      <div
        className="mono"
        style={{
          flex: 'none',
          padding: '8px 16px',
          fontSize: 11.5,
          color: 'var(--muted)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        {tab.path}
        {' · '}
        {!source
          ? t('file.readOnly')
          : 'staged' in source
            ? t(source.staged ? 'file.staged' : 'file.working')
            : t('file.compared', { base: source.base })}
      </div>
      {source && (
        <div style={{ padding: '8px 16px 0' }}>
          <NotesBar store={store} worktree={{ hostId, worktreeId }} />
        </div>
      )}
      {file?.truncated && note(t('file.truncated'))}
      {file?.binary && note(t('file.binary'))}
      {diff?.kind === 'binary' && note(diff.tooLarge ? t('file.tooLarge') : t('file.binary'))}
      {file && !file.binary && (
        <pre className="mono" style={box}>
          {file.content}
        </pre>
      )}
      {diff?.kind === 'text' && <DiffView original={diff.original} modified={diff.modified} notes={notes} />}
    </div>
  )
}
