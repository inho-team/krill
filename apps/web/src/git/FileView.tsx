import { FileSuggestion } from '../settings/PluginSuggestions.js'
import { diffEncodingOptions } from '@pitter/protocol'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { canPreview, type FileContent, type GitDiff } from '@pitter/protocol'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Markdown } from '../agent/Markdown.js'
import { MarkdownSwitch } from './MarkdownSwitch.js'
import { unsaved } from '../api/drafts.js'
import { usePitter, type FileTab, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DiffView, type DiffNotes } from './DiffView.js'
import { SaveProblem } from './SaveProblem.js'
import { notesOf } from './notes.js'
import { NotesBar } from './NotesBar.js'
import { GIT_POLL_MS } from './useGit.js'

// 편집기는 크다. 고칠 때만 읽는다.
const CodeEditor = lazy(() => import('./CodeEditor.js'))

/** 읽기 화면의 한 줄 높이와 위 여백(px). 줄로 옮겨 갈 때도 쓴다. */
const LINE = 19
const PAD = 12

/** 가운데 파일 탭: 파일 내용(고치기를 누르면 편집기) 또는 변경(diff). */
export function FileView({ store, tab, readOnly }: { store: PitterStore; tab: FileTab; readOnly?: boolean }) {
  const { client, notify } = store
  const { t } = useI18n()
  const [opened, setOpened] = useState<{ key: string; file: FileContent }>()
  const [response, setResponse] = useState<{ key: string; diff: GitDiff }>()
  const root = useRef<HTMLDivElement>(null)
  const { hostId, worktreeId, path, diff: source, at, checkoutRevision } = tab
  const text = useRef<HTMLPreElement>(null)
  const draft = usePitter(store, (s) => s.drafts[tab.id])
  const editing = !!draft
  const {
    patch,
    loaded,
    settings: {
      diffFileEncoding,
      diffGuessFileEncoding,
      editorWordWrap,
      editorAutoSave,
      editorAutoSaveDelayMs,
      markdownDefaultViewMode,
    },
  } = usePitterSettings()
  const encoding = useMemo(
    () => (source ? diffEncodingOptions(diffFileEncoding, diffGuessFileEncoding) : undefined),
    [source, diffFileEncoding, diffGuessFileEncoding],
  )
  const fileKey = JSON.stringify([hostId, worktreeId, path, checkoutRevision])
  const file = opened?.key === fileKey ? opened.file : undefined
  const diffKey = source ? JSON.stringify([fileKey, source, encoding]) : ''
  const diff = response?.key === diffKey ? response.diff : undefined
  // 한 번 열린 탭은 기본값이 바뀌어도 보던 화면을 유지한다. 검색 결과는 원문의 줄로 이동한다.
  const [selection, select] = useState(() => ({
    at,
    mode: at ? ('source' as const) : loaded ? markdownDefaultViewMode : undefined,
  }))
  const setMode = (mode: 'source' | 'rich') => select({ mode, at })
  if (!selection.mode && loaded) setMode(markdownDefaultViewMode)
  const mode = at && selection.at !== at ? 'source' : (selection.mode ?? markdownDefaultViewMode)
  const canSwitch =
    !source && /\.(md|markdown|mdown|mkd)$/i.test(path) && !!(draft || file) && !file?.truncated && !file?.binary
  const rich = canSwitch && mode === 'rich'
  useEffect(() => {
    if (!editorAutoSave || readOnly || !draft || draft.error || draft.saving || draft.conflict || !unsaved(draft))
      return
    const timer = setTimeout(() => {
      if (store.get().drafts[tab.id] === draft) void store.saveDraft(tab.id)
    }, editorAutoSaveDelayMs)
    return () => clearTimeout(timer)
  }, [store, tab.id, editorAutoSave, editorAutoSaveDelayMs, draft, readOnly])
  useEffect(() => {
    // 편집을 끝내면 저장한 글을 다시 읽는다.
    if (editing) return
    let live = true
    let failed = false
    const read = async () => {
      try {
        if (!source) {
          const f = await client.files.read(hostId, worktreeId, path)
          if (live) setOpened({ key: fileKey, file: f })
          return
        }
        const d =
          'staged' in source
            ? await client.git.diff(hostId, worktreeId, path, source.staged, encoding)
            : await client.git.compareDiff(hostId, worktreeId, { ...source, path }, encoding)
        failed = false
        // 같은 내용이면 다시 비교하지 않는다.
        if (live)
          setResponse((was) =>
            was?.key === diffKey && JSON.stringify(was.diff) === JSON.stringify(d) ? was : { key: diffKey, diff: d },
          )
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
    // 찾은 줄로 올 때(at)는 찾은 뒤 바뀌었을 수 있어 다시 읽는다.
  }, [client, hostId, worktreeId, path, source, notify, editing, at, encoding, diffKey, fileKey])
  useLayoutEffect(() => {
    const el = text.current
    if (el && at) {
      el.scrollTop = PAD + (at.line - 1) * LINE - el.clientHeight / 3
      const mark = el.querySelector<HTMLElement>('[data-column]')
      el.scrollLeft = mark ? Math.max(0, mark.offsetLeft - el.clientWidth / 3) : 0
    }
  }, [at, file, rich])

  const blameOf = useMemo(() => ({ git: client.git, hostId, worktreeId }), [client, hostId, worktreeId])
  const [opening, setOpening] = useState(false)
  /** 보던 글은 오래됐을 수 있다. 고치기 직전에 다시 읽는다. */
  const edit = async () => {
    // 다시 읽는 동안 다른 파일을 눌러도 편집할 탭은 유지한다.
    store.keepFile(tab.id)
    setOpening(true)
    try {
      const fresh = await client.files.read(hostId, worktreeId, path)
      const current = store.get().tabs.find((item) => item.id === tab.id)
      if (
        current?.kind !== 'file' ||
        current.path !== path ||
        current.checkoutRevision !== checkoutRevision ||
        store.get().drafts[tab.id]
      )
        return
      if (fresh.version === undefined) notify(new Error(t('file.cannotEdit')))
      setOpened({ key: fileKey, file: fresh })
      store.editFile(tab.id, fresh)
    } catch (e) {
      notify(e)
    } finally {
      setOpening(false)
    }
  }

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
    position: 'relative',
    zIndex: 0,
    padding: `${PAD}px 16px`,
    fontSize: 12.5,
    lineHeight: `${LINE}px`,
    color: 'var(--text)',
  } as const
  const state = draft
    ? t(unsaved(draft) ? 'file.unsaved' : 'file.editing')
    : !source
      ? file && (readOnly || file.version === undefined) && t('file.readOnly')
      : 'staged' in source
        ? t(source.staged ? 'file.staged' : 'file.working')
        : t('file.compared', { base: source.base })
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
        style={{
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          minHeight: 36,
          padding: '4px 16px',
          fontSize: 11.5,
          color: 'var(--muted)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <span className="mono" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {tab.path}
          {state && ` · ${state}`}
        </span>
        {!source && window.pitter?.browser && canPreview(path) && (
          <button
            // 저장하지 않은 글은 미리보기에 나오지 않는다.
            title={t(draft && unsaved(draft) ? 'file.previewSaved' : 'file.preview')}
            onClick={() => void store.openDoc({ hostId, worktreeId }, path).catch(notify)}
            style={quiet}
          >
            {t('file.preview')}
          </button>
        )}
        {canSwitch && <MarkdownSwitch mode={mode} allowDefault={!readOnly} onChange={setMode} />}
        {draft ? (
          <>
            <button onClick={() => store.leaveTab(tab.id, 'read')} style={quiet}>
              {t('file.stopEditing')}
            </button>
            <button
              disabled={!!draft.saving || !!draft.conflict || !unsaved(draft)}
              onClick={() => void store.saveDraft(tab.id)}
              style={{
                ...quiet,
                border: 0,
                background: 'var(--accent-fill)',
                color: 'var(--accent-on)',
                fontWeight: 600,
              }}
            >
              {t(draft.saving ? 'file.saving' : 'file.save')}
            </button>
          </>
        ) : (
          !source &&
          !readOnly &&
          file?.version !== undefined && (
            <button disabled={opening} onClick={() => void edit()} style={quiet}>
              {t('file.edit')}
            </button>
          )
        )}
      </div>
      {source && (
        <div style={{ padding: '8px 16px 0' }}>
          <NotesBar store={store} worktree={{ hostId, worktreeId }} />
        </div>
      )}
      {!draft && file?.locked && !readOnly && note(t(`file.locked.${file.locked}`))}
      {!draft && file?.truncated && note(t('file.truncated'))}
      {!source && !readOnly && (file || draft) && (
        <FileSuggestion key={path} host={hostId} path={path} binary={!!file?.binary} />
      )}
      {file?.binary && note(t('file.binary'))}
      {diff?.kind === 'binary' && note(diff.tooLarge ? t('file.tooLarge') : t('file.binary'))}
      {draft && (
        <>
          <SaveProblem
            draft={draft}
            onDisk={(disk) => (disk.version === undefined ? store.dropDraft(tab.id) : store.editFile(tab.id, disk))}
            onMine={() => void store.saveDraft(tab.id, true)}
          />
          <Suspense fallback={note(t('file.opening'))}>
            <CodeEditor
              blame={blameOf}
              key={draft.rev}
              onMarkdown={canSwitch ? () => setMode(rich ? 'source' : 'rich') : undefined}
              onWrap={() => void patch({ editorWordWrap: !editorWordWrap })}
              onClipboardError={() => store.notify(new Error(t('settings.clipboardError')))}
              rich={rich}
              path={path}
              text={draft.text}
              lineBreak={draft.lineBreak}
              beforeFormat={draft.beforeFormat}
              at={at}
              label={t('file.editor', { name: path.split('/').at(-1)! })}
              onChange={(text) => store.typeDraft(tab.id, text)}
              onSave={() => void store.saveDraft(tab.id)}
            />
          </Suspense>
        </>
      )}
      {!draft && file && rich && (
        <div className="chat file-markdown">
          <Markdown text={file.content} />
        </div>
      )}
      {!draft && file && !file.binary && !rich && (
        <pre ref={text} className="mono" style={box}>
          {at && at.line <= file.content.split('\n').length && (
            <span
              data-line={at.line}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: PAD + (at.line - 1) * LINE,
                height: LINE,
                background: 'var(--tagamber)',
                opacity: 0.55,
                zIndex: -1,
              }}
            />
          )}
          {at?.column ? <ColumnTarget content={file.content} line={at.line} column={at.column} /> : file.content}
        </pre>
      )}
      {diff?.kind === 'text' && <DiffView original={diff.original} modified={diff.modified} notes={notes} />}
    </div>
  )
}

// 열은 1부터 센다. 탭과 한글 너비는 브라우저가 실제 본문에서 계산하도록 둔다.
function ColumnTarget({ content, line, column }: { content: string; line: number; column: number }) {
  let start = 0
  for (let i = 1; i < line; i++) {
    start = content.indexOf('\n', start) + 1
    if (!start) return content
  }
  const end = content.indexOf('\n', start)
  const limit = end < 0 ? content.length : end - (content[end - 1] === '\r' ? 1 : 0)
  const index = Math.min(limit, start + column - 1)
  return (
    <>
      {content.slice(0, index)}
      <span
        data-column={column}
        style={{
          boxShadow: 'inset 2px 0 var(--accent)',
          display: 'inline-block',
          width: 2,
          marginRight: -2,
          height: '1em',
          verticalAlign: 'text-bottom',
        }}
      />
      {content.slice(index)}
    </>
  )
}

const quiet = {
  flex: 'none',
  height: 28,
  padding: '0 12px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12,
  color: 'var(--text)',
} as const
