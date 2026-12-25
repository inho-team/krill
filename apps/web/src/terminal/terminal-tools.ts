import type { Terminal } from '@xterm/xterm'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { isSshTerminal } from '../api/terminal-id.js'
import { cwdFromUri, pathInput } from './terminal-paths.js'

type Options = {
  term: Terminal
  el: HTMLElement
  store: PitterStore
  pane: Pane
  /** 지난 출력을 다시 그리는 중이면 클립보드를 건드리지 않는다. */
  replaying(): boolean
  send(data: string): void
  onFont(step: 1 | -1 | 0): void
  /** 파일을 받지 못하는 터미널일 때 알릴 말. 저장한 서버에 올리는 기능은 아직 없다. */
  noFiles(): string
  /** 그림을 붙였다. pasted는 클립보드에서 온 것이다. */
  onImage(file: File, path: string, pasted: boolean): void
}

export type TerminalTools = {
  /** 메뉴의 붙여 넣기. 클립보드에 그림만 있으면 올리고 true를 준다. */
  pasteImage(): Promise<boolean>
  /** 파일을 붙이고, 글이 있으면 이어서 붙인다. */
  insert(files: File[], text?: string): Promise<void>
  dispose(): void
}

const copyText = async (store: PitterStore, text: string) => {
  try {
    await navigator.clipboard.writeText(text)
  } catch (e) {
    store.notify(e)
  }
}

/** 파일 붙여 넣기와 끌어 놓기, 글꼴 단축키, 프로그램의 클립보드 쓰기를 잇는다. */
export function attachTools({
  term,
  el,
  store,
  pane,
  replaying,
  send,
  onFont,
  noFiles,
  onImage,
}: Options): TerminalTools {
  const { hostId, terminalId } = pane
  let disposed = false
  const mac = navigator.platform.startsWith('Mac')

  const onKey = (e: KeyboardEvent) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
    if (!mod || e.altKey || e.isComposing) return
    const step =
      e.code === 'Equal' || e.code === 'NumpadAdd'
        ? 1
        : (e.code === 'Minus' && !e.shiftKey) || e.code === 'NumpadSubtract'
          ? -1
          : e.code === 'Digit0' && !e.shiftKey
            ? 0
            : undefined
    if (step === undefined) return
    e.preventDefault()
    e.stopPropagation()
    onFont(step)
  }

  /** 이 컴퓨터의 파일이면 그 경로를, 다른 기기의 터미널이면 올린 뒤 받은 경로를 넣는다. */
  const insertFiles = async (files: File[], pasted: boolean, text?: string) => {
    if (isSshTerminal(terminalId)) return store.notify(new Error(noFiles()))
    const local = store.get().hosts.find((h) => h.id === hostId)?.isLocal === true
    const worktreeId = worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? pane.worktreeId
    try {
      const paths: string[] = []
      for (const file of files) {
        const here = local ? window.pitter?.filePath?.(file) : undefined
        paths.push(here || (await store.client.terminalFile(hostId, worktreeId, file)).path)
      }
      if (disposed) return
      files.forEach((f, i) => f.type.startsWith('image/') && onImage(f, paths[i]!, pasted))
      send(pathInput(paths, term.modes.bracketedPasteMode))
      if (text) term.paste(text)
      term.focus()
    } catch (e) {
      store.notify(e)
    }
  }
  const onPaste = (e: ClipboardEvent) => {
    const files = [...(e.clipboardData?.files ?? [])]
    // 표나 글을 복사하면 그림이 함께 오기도 한다. 글이 있으면 글이 먼저다.
    if (!files.length || (e.clipboardData?.getData('text/plain') && !window.pitter?.filePath?.(files[0]!))) return
    e.preventDefault()
    e.stopPropagation()
    void insertFiles(files, true)
  }
  const pasteImage = async () => {
    // 읽지 못하면 글 붙여 넣기가 이유를 알린다.
    const items = (await navigator.clipboard.read?.().catch(() => [])) ?? []
    const image = items.flatMap((i) => i.types.filter((t) => t.startsWith('image/')).map((t) => [i, t] as const))[0]
    if (!image || disposed || items.some((i) => i.types.includes('text/plain'))) return false
    const blob = await image[0].getType(image[1])
    await insertFiles([new File([blob], `paste.${image[1].slice(6)}`, { type: image[1] })], true)
    return true
  }

  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') === true
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'copy'
    el.dataset.drop = ''
  }
  const onDragLeave = (e: DragEvent) => {
    if (!el.contains(e.relatedTarget as Node | null)) delete el.dataset.drop
  }
  const onDrop = (e: DragEvent) => {
    delete el.dataset.drop
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    void insertFiles([...e.dataTransfer!.files], false)
  }
  el.addEventListener('paste', onPaste, true)
  el.addEventListener('dragover', onDragOver)
  el.addEventListener('dragleave', onDragLeave)
  el.addEventListener('drop', onDrop)
  el.addEventListener('keydown', onKey, true)
  const osc = term.parser.registerOscHandler(52, (data) => {
    const text = replaying() || !document.hasFocus() ? undefined : clipboardWrite(data)
    if (text) void copyText(store, text)
    return true
  })

  const cwd = term.parser.registerOscHandler(7, (uri) => {
    const path = cwdFromUri(uri)
    if (path) store.setCwd(pane, path)
    // 파일 링크도 이 신호로 현재 폴더를 안다.
    return false
  })
  const bell = term.onBell(() => !replaying() && store.ring(pane))

  return {
    pasteImage,
    insert: (files, text) => insertFiles(files, false, text),
    dispose: () => {
      disposed = true
      osc.dispose()
      cwd.dispose()
      bell.dispose()
      el.removeEventListener('paste', onPaste, true)
      el.removeEventListener('dragover', onDragOver)
      el.removeEventListener('dragleave', onDragLeave)
      el.removeEventListener('drop', onDrop)
      el.removeEventListener('keydown', onKey, true)
    },
  }
}

const MAX_CLIPBOARD = 128 * 1024

/**
 * 프로그램이 클립보드에 쓰라고 보낸 글(OSC 52). 읽기 요청(`?`)에는 답하지 않는다.
 * 어떤 프로그램이든 화면에 글자를 찍어 클립보드를 엿볼 수 있게 되기 때문이다.
 */
export function clipboardWrite(data: string): string | undefined {
  const [, kinds, body] = /^([cpqs0-7]*);([\s\S]*)$/.exec(data) ?? []
  if (kinds === undefined || !body || body === '?' || body.length > MAX_CLIPBOARD) return
  try {
    const bytes = Uint8Array.from(atob(body.replace(/\s+/g, '')), (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes) || undefined
  } catch {
    return
  }
}
