import { lineBreakOf, withFinalNewline } from '../git/text-format.js'
import type { FileContent, FileFailure, PitterSettings, RemoteText } from '@pitter/protocol'
import { ApiFailure, type PitterClient } from './client.js'
import { fileFailureOf, type createRemoteFileTools } from './remote-files.js'
import type { FileTab, PitterState, RemoteFileTab, Tab, WorktreeRef } from './store.js'

/** 고치는 중인 파일(탭 id마다). 창 폭을 바꿔 편집기가 새로 만들어져도 남도록 화면 저장소에 둔다. */
export type Draft = {
  text: string
  /** 읽었거나 마지막으로 저장한 글. text와 다르면 저장하지 않은 글이 있다. */
  saved: string
  version: string
  /** 편집기 밖에서 글을 바꾸면 늘어난다. 편집기를 새로 만든다. */
  rev: number
  lineBreak: '\n' | '\r\n'
  saving?: true
  beforeFormat?: string | undefined
  /** 저장하지 않았다: 그 사이 파일이 바뀌었거나 없어졌다. disk는 지금 디스크의 글이다. */
  conflict?: Conflict
  /** failure는 저장한 서버의 파일에서 온 까닭이다. */
  error?: { unknown: boolean; message: string; failure?: FileFailure }
}
/** in-place: 서버가 바꿔치기를 못 해 그대로 덮어써야 한다. 받아들이면 그 version 위에 쓴다. */
type Conflict =
  | { reason: 'changed'; disk: FileContent }
  | { reason: 'missing' }
  | { reason: 'not-utf8' }
  | { reason: 'in-place'; version: string }
export const unsaved = (d: Draft | undefined): boolean => !!d && d.text !== d.saved

/** 서버의 글을 파일 탭과 같은 모양으로 다룬다. */
export const contentOf = (f: RemoteText): FileContent => ({
  path: f.path,
  content: f.text,
  truncated: false,
  size: f.text.length,
  version: f.hash,
})

/** 이 판 위에 쓴다. 사용자가 본 디스크 글을 바꾸기로 했으면 그 글의 판이다. */
const versionUnder = (d: Draft, over: Conflict | undefined) =>
  over?.reason === 'changed' ? over.disk.version : over?.reason === 'in-place' ? over.version : d.version

type Draftable = FileTab | RemoteFileTab
type Written = { state: 'saved'; version: string } | { state: 'conflict'; conflict: Conflict }

type Deps = {
  client: PitterClient
  withFiles: ReturnType<typeof createRemoteFileTools>['withFiles']
  get(): PitterState
  set(patch: Partial<PitterState>): void
  keepFile(tabId: string): void
  closeTab(tabId: string): void
}

export function createDrafts({ client, withFiles, get, set, closeTab, keepFile }: Deps) {
  type SaveOptions = Pick<PitterSettings, 'editorEndOfLine' | 'editorInsertFinalNewline' | 'editorFormatOnSave'> & {
    onFormatFailed?: (path: string) => void
  }
  let options: SaveOptions = { editorEndOfLine: 'auto', editorInsertFinalNewline: false, editorFormatOnSave: false }
  const at = (tabId: string) => get().drafts[tabId]
  const tabOf = (tabId: string) =>
    get().tabs.find((t: Tab): t is Draftable => t.id === tabId && (t.kind === 'file' || t.kind === 'remote-file'))
  const put = (tabId: string, d: Draft) => set({ drafts: { ...get().drafts, [tabId]: d } })
  const edit = (tabId: string, file: FileContent) => {
    if (file.version === undefined) return
    const tab = tabOf(tabId)
    if (!tab) return
    keepFile(tabId)
    const windows =
      tab.kind === 'file' &&
      get().trees[tab.hostId]?.some((repo) => repo.worktrees.some((w) => w.id === tab.worktreeId && w.windowsPath))
    put(tabId, {
      lineBreak: lineBreakOf(file.content, options.editorEndOfLine, windows),
      text: file.content,
      saved: file.content,
      version: file.version,
      rev: (at(tabId)?.rev ?? 0) + 1,
    })
  }
  const drop = (tabId: string) => {
    const { [tabId]: gone, ...drafts } = get().drafts
    if (gone) set({ drafts })
  }

  const refreshCheckedOutFiles = async ({ hostId, worktreeId }: WorktreeRef) => {
    const tabs = get().tabs.map((tab) =>
      tab.kind === 'file' &&
      tab.hostId === hostId &&
      tab.worktreeId === worktreeId &&
      (!tab.diff || 'staged' in tab.diff)
        ? { ...tab, checkoutRevision: (tab.checkoutRevision ?? 0) + 1 }
        : tab,
    )
    set({ tabs })
    // 읽기 탭은 FileView가 갱신한다. 화면에 없는 편집 탭도 저장된 글만 교체한다.
    await Promise.all(
      tabs.map(async (tab) => {
        if (tab.kind !== 'file' || tab.hostId !== hostId || tab.worktreeId !== worktreeId || tab.diff) return
        const draft = at(tab.id)
        if (!draft || unsaved(draft) || draft.saving || draft.conflict || draft.error) return
        const fresh = await client.files.read(hostId, worktreeId, tab.path).catch(() => undefined)
        const current = tabOf(tab.id)
        // 읽는 동안 입력·저장하거나 파일 이름 또는 브랜치를 다시 바꿨으면 적용하지 않는다.
        if (
          at(tab.id) !== draft ||
          current?.kind !== 'file' ||
          current.path !== tab.path ||
          current.checkoutRevision !== tab.checkoutRevision
        )
          return
        if (fresh?.version === undefined) drop(tab.id)
        else if (fresh.version !== draft.version || fresh.content !== draft.saved) edit(tab.id, fresh)
      }),
    )
  }

  /** over는 사용자가 보고 받아들인 물음이다. */
  const write = async (tab: Draftable, content: string, version: string, over?: Conflict): Promise<Written> => {
    if (tab.kind === 'remote-file') {
      const q = {
        path: tab.path,
        text: content,
        base: version,
        ...(over?.reason === 'in-place' ? { inPlace: true } : {}),
      }
      const r = await withFiles(tab.connectionId, (files) => files.save(tab.connectionId, q))
      if (r.state === 'saved') return { state: 'saved', version: r.file.hash }
      return {
        state: 'conflict',
        conflict:
          r.state === 'changed' ? { reason: 'changed', disk: contentOf(r.current) } : { reason: 'in-place', version },
      }
    }
    const r = await client.files.write(tab.hostId, {
      worktree: tab.worktreeId,
      path: tab.path,
      content,
      version,
      ...(over?.reason === 'missing' ? { recreate: true } : {}),
    })
    if (r.state === 'saved') return r
    return {
      state: 'conflict',
      conflict:
        r.reason === 'changed'
          ? { reason: 'changed', disk: await client.files.read(tab.hostId, tab.worktreeId, tab.path) }
          : { reason: r.reason },
    }
  }

  /** 저장하고, 저장하지 않은 글이 남지 않았으면 true. overwrite는 보여 준 디스크 글을 내 글로 바꾼다. */
  const save = async (tabId: string, overwrite = false): Promise<boolean> => {
    const [tab, d] = [tabOf(tabId), at(tabId)]
    if (!tab || !d || d.saving) return false
    const over = overwrite ? d.conflict : undefined
    const config = options
    let sent = d.text
    const version = versionUnder(d, over)
    if (version === undefined) return false
    put(tabId, { ...d, saving: true })
    const formatDraft = async (tab: FileTab) => {
      try {
        const result = await client.files.format(tab.hostId, {
          worktree: tab.worktreeId,
          path: tab.path,
          content: d.text,
        })
        if (result.kind === 'formatted') {
          if (d.text.trim() && !result.text.trim()) throw new Error()
          sent = result.text.replace(/\r\n?|\n/g, d.lineBreak)
          if (d.text.startsWith('\uFEFF') && !sent.startsWith('\uFEFF')) sent = '\uFEFF' + sent
        }
      } catch {
        config.onFormatFailed?.(tab.path)
      }
    }
    // 저장한 서버에는 프로젝트의 포맷 도구가 없다.
    if (config.editorFormatOnSave && tab.kind === 'file') await formatDraft(tab)
    const live = at(tabId)
    if (!live?.saving || live.rev !== d.rev) return false
    if (tabOf(tabId)?.path !== tab.path) {
      const { saving: _, ...rest } = live
      put(tabId, rest)
      return false
    }
    const formatted = sent !== d.text
    if (config.editorInsertFinalNewline) sent = withFinalNewline(sent, d.lineBreak)
    // 포맷하는 사이 입력한 내용은 남겨 두고, 저장을 요청한 판만 디스크에 보낸다.
    if (live.text === d.text && sent !== d.text)
      put(tabId, { ...live, text: sent, beforeFormat: formatted ? d.text : undefined })
    const done = (patch: Partial<Draft>) => {
      const now = at(tabId)
      // 저장하는 동안 탭을 닫았거나 편집을 끝냈다.
      if (!now?.saving || now.rev !== d.rev) return
      const { saving: _s, conflict: _c, error: _e, ...rest } = now
      put(tabId, { ...rest, ...patch })
    }
    const writeDraft = async () => {
      try {
        const r = await write(tab, sent, version, over)
        if (r.state === 'saved') {
          done({ saved: sent, version: r.version })
          return !!at(tabId) && !unsaved(at(tabId))
        }
        done({ conflict: r.conflict })
      } catch (e) {
        const failure = fileFailureOf(e)
        const known = e instanceof ApiFailure && e.error.code !== 'outcome_unknown' && failure !== 'lost'
        const message = e instanceof Error ? e.message : String(e)
        done({ error: { unknown: !known, message, ...(failure ? { failure } : {}) } })
      }
      return false
    }
    return writeDraft()
  }

  return {
    configureEditorSave: (next: SaveOptions) => {
      options = next
    },
    editFile: edit,
    refreshCheckedOutFiles,
    /** 저장하지 않은 글을 버리고 읽기 화면으로 돌아간다. */
    dropDraft: drop,
    typeDraft: (tabId: string, text: string) => {
      const d = at(tabId)
      if (d && d.text !== text) put(tabId, { ...d, text, beforeFormat: undefined })
    },
    saveDraft: save,
    /** 탭을 닫거나 편집을 끝낸다. 저장하지 않은 글이 있으면 먼저 묻는다. */
    leaveTab: (tabId: string, next: 'close' | 'read' = 'close') => {
      if (unsaved(at(tabId))) return set({ leaving: { tabId, next } })
      if (next === 'close') closeTab(tabId)
      else drop(tabId)
    },
    /** 물음에 답한다. 저장하지 못했으면 이유가 보이게 그 탭에 남는다. */
    answerLeaving: async (answer: 'stay' | 'discard' | 'save') => {
      const { leaving } = get()
      set({ leaving: undefined })
      if (!leaving || answer === 'stay') return
      if (answer === 'save' && !(await save(leaving.tabId))) return set({ activeTabId: leaving.tabId })
      drop(leaving.tabId)
      if (leaving.next === 'close') closeTab(leaving.tabId)
    },
    hasUnsaved: () => Object.values(get().drafts).some(unsaved),
  }
}
