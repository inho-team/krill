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

/** 저장한 서버의 파일 화면이 쓰는 셈. */

/** 링크는 가리키는 것으로 본다. 폴더를 가리키면 들어갈 수 있다. */
export const isFolder = (e: RemoteEntry) => e.kind === 'dir' || (e.kind === 'link' && e.target === 'dir')
export const isFile = (e: RemoteEntry) => e.kind === 'file' || (e.kind === 'link' && e.target === 'file')

/** 폴더가 먼저 오고, 이름은 숫자를 수로 견준다. hidden은 감춘 이름의 수다. */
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
export const folderName = (path: string) => path.replace(/\/+$/, '').split('/').pop() || '/'
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

/** 서버가 받는 이름인가. 한글은 서버와 같은 모양(NFC)으로 견준다. */
export const goodName = (name: string) => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)

/** 사진처럼 폰의 글 편집으로 열 수 없는 것이 분명한 이름. */
const NOT_TEXT =
  /^(png|jpe?g|gif|webp|bmp|heic|avif|ico|pdf|mp4|m4v|mov|webm|mkv|mp3|m4a|wav|ogg|zip|gz|tgz|bz2|xz|7z|rar|jar|dmg|exe|so|dylib|woff2?|ttf|sqlite|db)$/
/** 글 편집으로 열어 볼 만한 파일. 정말 글인지는 열어 봐야 안다. */
export const maybeText = (e: Pick<RemoteEntry, 'name' | 'kind' | 'size'>) =>
  // 링크의 크기는 가리키는 파일의 크기가 아니다.
  !NOT_TEXT.test(extOf(e.name)) && !(e.kind === 'file' && e.size > REMOTE_TEXT_BYTES)

/** 0o755 → rwxr-xr-x */
export const modeText = (mode: number) => [...'rwxrwxrwx'].map((c, i) => (mode & (1 << (8 - i)) ? c : '-')).join('')

/** 파일 일이 안 된 까닭. */
export function fileFailureText(t: Translate, e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.failure) return t(`rf.fail.${e.failure}`)
  if (e.code === 'locked') return t('knowledge.error.locked')
  if (e.code === 'not_found') return t('ssh.notFound')
  if (e.reason === 'refused') return e.detail ?? t('rf.fail.failed')
  // 파일을 모르는 옛 서버는 이 주소에 다른 답을 준다.
  return t(e.status === 404 || e.status === 200 ? 'rf.unsupported' : 'files.offline')
}

/** 지울 것의 수. */
export function countText(t: Translate, c: RemoveCount): string {
  const parts = (['folders', 'files', 'links'] as const)
    .filter((k) => c[k] > 0)
    .map((k) => t(`rf.count.${k}`, { n: c[k] }))
  const total = [...parts, ...(c.bytes > 0 ? [formatSize(c.bytes)] : [])].join(', ')
  return c.more ? t('rf.count.atLeast', { total }) : total
}

/** 전송 하나의 진행. 0에서 1까지. */
export function ratioOf(x: Transfer): number {
  if (x.state === 'done') return 1
  // 빈 파일만 옮기면 크기가 없다.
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

/** 이 전송에 할 수 있는 일. 원본이 바뀌었으면 이어서 옮길 수 없다. */
export function nextAct(x: Transfer): 'pause' | 'resume' | 'restart' | undefined {
  if (x.state === 'running' || x.state === 'waiting') return 'pause'
  if (x.state === 'done') return undefined
  return x.failure === 'source_changed' ? 'restart' : 'resume'
}
export const ACT_TEXT = { pause: 'rf.pause', resume: 'rf.resume', restart: 'rf.restart' } as const satisfies Record<
  string,
  TextKey
>

/** 파일용 연결을 여는 창과 그 창을 기다리는 일을 잇는다. 같은 서버를 여럿이 기다려도 창은 하나다. */
export class FilesGate {
  private readonly waiting = new Map<string, { opened: Promise<string | undefined>; done(home?: string): void }>()

  /** 처음 보일 폴더를 준다. 그만두면 undefined다. */
  open(id: string, show: () => void): Promise<string | undefined> {
    const now = this.waiting.get(id)
    if (now) return now.opened
    let done!: (home?: string) => void
    const opened = new Promise<string | undefined>((r) => (done = r))
    this.waiting.set(id, { opened, done })
    show()
    return opened
  }

  /** 창이 닫혔다. */
  settle(id: string, home?: string): void {
    this.waiting.get(id)?.done(home)
    this.waiting.delete(id)
  }
}

/** 연결이 닫혔거나 운영 서버가 잠겼다. 창을 열어 다시 붙으면 된다. */
const shut = (e: unknown) => e instanceof RequestFailed && (e.failure === 'closed' || e.code === 'locked')

/** 파일용 연결은 쉬면 컴퓨터가 끊는다. 닫혀 있으면 다시 열고 하던 일을 한 번 더 한다. */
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
