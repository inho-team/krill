import {
  REMOTE_TEXT_BYTES,
  type FolderListing,
  type RemoteEntry,
  type RemoveCount,
  type Transfer,
} from '@pitter/protocol'
import { RequestFailed } from '../connection/api'
import type { TextKey, Translate } from '../i18n/text'
import { extOf, formatSize } from './files'

/** Calculations used by the file screens of saved servers. */

/** A link is treated as what it points to. If that is a folder, it can be entered. */
export const isFolder = (e: RemoteEntry) => e.kind === 'dir' || (e.kind === 'link' && e.target === 'dir')
export const isFile = (e: RemoteEntry) => e.kind === 'file' || (e.kind === 'link' && e.target === 'file')

/** Folders come first, and names compare digits as numbers. hidden is the number of hidden names. */
export function shownEntries(l: FolderListing, all: boolean): { entries: RemoteEntry[]; hidden: number } {
  const seen = l.entries.filter((e) => !e.name.startsWith('.'))
  const entries = [...(all ? l.entries : seen)].sort(
    (a, b) =>
      Number(isFolder(b)) - Number(isFolder(a)) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  )
  return { entries, hidden: l.entries.length - seen.length }
}

export const childOf = (folder: string, name: string) => (folder.endsWith('/') ? folder : `${folder}/`) + name
export const folderName = (path: string) => path.split('/').filter(Boolean).pop() ?? '/'
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

/** Whether the server accepts this name. Hangul is compared in the same form as on the server (NFC). */
export const goodName = (name: string) => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)

/** Names that clearly cannot be opened in the phone's text editor, such as photos. */
const NOT_TEXT =
  /^(png|jpe?g|gif|webp|bmp|heic|avif|ico|pdf|mp4|m4v|mov|webm|mkv|mp3|m4a|wav|ogg|zip|gz|tgz|bz2|xz|7z|rar|jar|dmg|exe|so|dylib|woff2?|ttf|sqlite|db)$/
/** Files worth trying in the text editor. Whether one really is text is known only after opening it. */
export const maybeText = (e: Pick<RemoteEntry, 'name' | 'kind' | 'size'>) =>
  // A link's size is not the size of the file it points to.
  !NOT_TEXT.test(extOf(e.name)) && !(e.kind === 'file' && e.size > REMOTE_TEXT_BYTES)

/** 0o755 → rwxr-xr-x */
export const modeText = (mode: number) => [...'rwxrwxrwx'].map((c, i) => (mode & (1 << (8 - i)) ? c : '-')).join('')

/** Why a file operation failed. */
export function fileFailureText(t: Translate, e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.failure) return t(`rf.fail.${e.failure}`)
  if (e.code === 'locked') return t('knowledge.error.locked')
  if (e.code === 'not_found') return t('ssh.notFound')
  if (e.reason === 'refused') return e.detail ?? t('rf.fail.failed')
  // Old servers that do not know files give a different reply at this address.
  return t(e.status === 404 || e.status === 200 ? 'rf.unsupported' : 'files.offline')
}

/** The number of things to delete. */
export function countText(t: Translate, c: RemoveCount): string {
  const parts = (['folders', 'files', 'links'] as const)
    .filter((k) => c[k] > 0)
    .map((k) => t(`rf.count.${k}`, { n: c[k] }))
  const total = [...parts, ...(c.bytes > 0 ? [formatSize(c.bytes)] : [])].join(', ')
  return c.more ? t('rf.count.atLeast', { total }) : total
}

/** The progress of one transfer, from 0 to 1. */
export function ratioOf(x: Transfer): number {
  if (x.state === 'done') return 1
  // Moving only empty files has no size.
  const { done, total } = x.bytes.total ? x.bytes : x.files
  return total ? Math.min(1, done / total) : 0
}

export function transferText(t: Translate, x: Transfer): string {
  return [
    t(x.failure ? `rf.fail.${x.failure}` : `rf.state.${x.state}`),
    `${formatSize(x.bytes.done)} / ${formatSize(x.bytes.total)}`,
    x.files.total > 1 ? t('rf.fileCount', x.files) : '',
    x.skipped > 0 ? t('rf.skipped', { n: x.skipped }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** What can be done with this transfer. If the original changed, it cannot be resumed. */
export function nextAct(x: Transfer): 'pause' | 'resume' | 'restart' | undefined {
  if (x.state === 'running' || x.state === 'waiting') return 'pause'
  if (x.state === 'done') return undefined
  return x.failure === 'source_changed' ? 'restart' : 'resume'
}
export const ACT_TEXT = { pause: 'rf.pause', resume: 'rf.resume', restart: 'rf.restart' } as const satisfies Record<
  string,
  TextKey
>

/** Links the dialog that opens a file connection with whatever waits for it. Even if several wait for the same server, there is one dialog. */
export class FilesGate {
  private readonly waiting = new Map<string, { opened: Promise<string | undefined>; done(home?: string): void }>()

  /** Returns the first folder to show. undefined if cancelled. */
  open(id: string, show: () => void): Promise<string | undefined> {
    const now = this.waiting.get(id)
    if (now) return now.opened
    let done!: (home?: string) => void
    const opened = new Promise<string | undefined>((r) => (done = r))
    this.waiting.set(id, { opened, done })
    show()
    return opened
  }

  /** The dialog was closed. */
  settle(id: string, home?: string): void {
    this.waiting.get(id)?.done(home)
    this.waiting.delete(id)
  }
}

/** The connection was closed or the production server is locked. Opening the dialog and reconnecting solves it. */
const shut = (e: unknown) => e instanceof RequestFailed && (e.failure === 'closed' || e.code === 'locked')

/** The computer closes a file connection when it is idle. If it is closed, open it again and retry the operation once. */
export async function withFiles<T>(
  run: () => Promise<T>,
  reopen: (locked: boolean) => Promise<string | undefined>,
): Promise<T> {
  try {
    return await run()
  } catch (e) {
    if (!shut(e) || (await reopen((e as RequestFailed).code === 'locked')) === undefined) throw e
    return run()
  }
}
