import type { Terminal } from '@xterm/xterm'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
import { isSshTerminal } from '../api/terminal-id.js'
import { cwdFromUri, pathInput } from './terminal-paths.js'

type Options = {
  term: Terminal
  el: HTMLElement
  store: PitterStore
  pane: Pane
  /** Does not touch the clipboard while past output is being replayed. */
  replaying(): boolean
  send(data: string): void
  onFont(step: 1 | -1 | 0): void
  /** What to say when the terminal cannot receive files. Uploading to saved servers is not available yet. */
  noFiles(): string
  /** An image was attached. pasted means it came from the clipboard. */
  onImage(file: File, path: string, pasted: boolean): void
}

export type TerminalTools = {
  /** Paste from the menu. If the clipboard holds only an image, uploads it and returns true. */
  pasteImage(): Promise<boolean>
  /** Attaches files and then pastes the text, if any. */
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

/** Connects file paste and drop, font shortcuts, and clipboard writes by programs. */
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

  /** Inserts the path for files on this computer, or the path received after uploading for terminals on other devices. */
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
    // Copying a table or text sometimes brings an image along. When there is text, the text comes first.
    if (!files.length || (e.clipboardData?.getData('text/plain') && !window.pitter?.filePath?.(files[0]!))) return
    e.preventDefault()
    e.stopPropagation()
    void insertFiles(files, true)
  }
  const pasteImage = async () => {
    // If it cannot be read, the text paste reports the reason.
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
    // File links also learn the current folder from this signal.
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
 * Text a program sent to write to the clipboard (OSC 52). Read requests (`?`) are not answered,
 * because any program could then peek at the clipboard just by printing to the screen.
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
