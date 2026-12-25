import type { FileFailure } from '@pitter/protocol'
import { folderOf } from './server-files'

export type OnSame = 'skip' | 'rename' | 'overwrite'
export type PhoneFile = { uri: string; name: string; size?: number }

/** 서버에 올릴 자리가 정해진 파일. */
export type Wanted = PhoneFile & { to: string; overwrite: boolean }

/** 한글 이름은 서버에 NFC로 적는다. iOS가 주는 이름은 풀어쓴 것일 수 있다. */
const clean = (name: string) => name.normalize('NFC').replace(/[/\0]/g, '_')

/** `이름 (2).확장자`처럼 쓰지 않는 이름. 컴퓨터의 전송과 같은 규칙이다. */
function unused(name: string, taken: Set<string>): string {
  const ext = /^.+?(\.(?:tar\.)?[^.]{1,16})$/.exec(name)?.[1] ?? ''
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 2; ; n++) {
    const next = `${stem} (${n})${ext}`
    if (!taken.has(next)) return next
  }
}

/** 폴더에 이미 있는 이름과 겹치는 파일. */
export function sameNames(files: PhoneFile[], there: { name: string }[]): string[] {
  const taken = new Set(there.map((e) => e.name.normalize('NFC')))
  return files.map((f) => clean(f.name)).filter((n) => taken.has(n))
}

/** 올릴 자리를 정한다. 사진첩은 같은 이름을 여럿 줄 수 있어 고른 것끼리도 겹치지 않게 한다. 폴더는 덮어쓰지 않는다. */
export function planUpload(
  files: PhoneFile[],
  there: { name: string; folder: boolean }[],
  join: (name: string) => string,
  how: OnSame,
): Wanted[] {
  const old = new Map(there.map((e) => [e.name.normalize('NFC'), e]))
  const taken = new Set(old.keys())
  const mine = new Set<string>()
  const out: Wanted[] = []
  for (const f of files) {
    const name = clean(f.name)
    const found = old.get(name)
    if (found && how === 'skip') continue
    const overwrite = !!found && how === 'overwrite' && !found.folder && !mine.has(name)
    const free = !found && !mine.has(name)
    const to = overwrite || free ? name : unused(name, taken)
    taken.add(to)
    mine.add(to)
    // 덮어쓰는 것은 목록에 있던 이름 그대로 적는다.
    out.push({ ...f, name: to, to: join(overwrite ? found.name : to), overwrite })
  }
  return out
}

export type Upload = Wanted & {
  key: string
  connectionId: string
  state: 'waiting' | 'running' | 'done' | 'failed'
  /** 보낸 바이트. */
  sent: number
  failure?: FileFailure | 'offline' | 'locked' | 'proxy_limit'
}

/** 파일 하나를 올린다. 실패하면 까닭을 준다. */
export type Send = (u: Upload, sent: (bytes: number) => void, signal: AbortSignal) => Promise<Upload['failure']>

/** 이 폰에서 올리는 파일. 폴더를 옮겨 다녀도 이어지고, 앱을 끄면 사라진다. 한 번에 하나씩 올린다. */
export class Uploads {
  list: readonly Upload[] = []
  private readonly listeners = new Set<() => void>()
  private readonly senders = new Map<string, Send>()
  private now: { key: string; stop: AbortController } | undefined
  private serial = 0
  private readonly ended = new Map<string, number>()

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  add(connectionId: string, files: Wanted[], send: Send): void {
    const more = files.map((f): Upload => ({ ...f, connectionId, key: `u${++this.serial}`, state: 'waiting', sent: 0 }))
    for (const u of more) this.senders.set(u.key, send)
    this.show([...this.list, ...more])
    void this.go()
  }

  /** 이 폴더에 다 올린 수. 목록에서 빼도 줄지 않는다. */
  finished(connectionId: string, folder: string): number {
    return this.ended.get(`${connectionId}\n${folder}`) ?? 0
  }

  again(key: string): void {
    this.show(
      this.list.map((u) => {
        if (u.key !== key || u.state !== 'failed') return u
        const { failure: _failure, ...rest } = u
        return { ...rest, state: 'waiting', sent: 0 }
      }),
    )
    void this.go()
  }

  /** 올리는 중이면 멈춘다. 덜 올라간 파일은 컴퓨터가 지운다. */
  drop(key: string): void {
    if (this.now?.key === key) this.now.stop.abort()
    this.senders.delete(key)
    this.show(this.list.filter((u) => u.key !== key))
  }

  /** 등록이 풀렸다. */
  clear(): void {
    for (const u of this.list) this.drop(u.key)
  }

  private async go(): Promise<void> {
    if (this.now) return
    const next = this.list.find((u) => u.state === 'waiting')
    const send = next && this.senders.get(next.key)
    if (!next || !send) return
    const stop = new AbortController()
    this.now = { key: next.key, stop }
    this.put(next.key, { state: 'running' })
    const failure = await send(next, (sent) => this.put(next.key, { sent }), stop.signal)
    this.now = undefined
    if (!failure) {
      const at = `${next.connectionId}\n${folderOf(next.to)}`
      this.ended.set(at, (this.ended.get(at) ?? 0) + 1)
    }
    this.put(next.key, failure ? { state: 'failed', failure } : { state: 'done' })
    void this.go()
  }

  private put(key: string, patch: Partial<Upload>): void {
    this.show(this.list.map((u) => (u.key === key ? { ...u, ...patch } : u)))
  }

  private show(list: readonly Upload[]): void {
    this.list = list
    for (const fn of this.listeners) fn()
  }
}
export const uploads = new Uploads()
