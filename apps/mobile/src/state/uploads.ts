import type { FileFailure } from '@pitter/protocol'
import { folderOf } from './server-files'

export type OnSame = 'skip' | 'rename' | 'overwrite'
export type PhoneFile = { uri: string; name: string; size?: number }

/** A file whose place on the server is decided. */
export type Wanted = PhoneFile & { to: string; overwrite: boolean }

/** Hangul names are written to the server in NFC. Names from iOS may be decomposed. */
const clean = (name: string) => name.normalize('NFC').replace(/[/\0]/g, '_')

/** An unused name such as `name (2).ext`. The same rule as the computer's transfers. */
function unused(name: string, taken: Set<string>): string {
  const ext = /^.+?(\.(?:tar\.)?[^.]{1,16})$/.exec(name)?.[1] ?? ''
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 2; ; n++) {
    const next = `${stem} (${n})${ext}`
    if (!taken.has(next)) return next
  }
}

/** Files that clash with a name already in the folder. */
export function sameNames(files: PhoneFile[], there: { name: string }[]): string[] {
  const taken = new Set(there.map((e) => e.name.normalize('NFC')))
  return files.map((f) => clean(f.name)).filter((n) => taken.has(n))
}

/** Decides where uploads go. The photo library can give several files the same name, so the chosen files are kept from clashing with each other too. Folders are not overwritten. */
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
    // When overwriting, write the name exactly as it was in the list.
    out.push({ ...f, name: to, to: join(overwrite ? found.name : to), overwrite })
  }
  return out
}

export type Upload = Wanted & {
  key: string
  connectionId: string
  state: 'waiting' | 'running' | 'done' | 'failed'
  /** Bytes sent. */
  sent: number
  failure?: FileFailure | 'offline' | 'locked' | 'proxy_limit'
}

/** Uploads one file. Returns the reason on failure. */
export type Send = (u: Upload, sent: (bytes: number) => void, signal: AbortSignal) => Promise<Upload['failure']>

/** Files being uploaded from this phone. They continue across folders and are gone when the app quits. Uploaded one at a time. */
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

  /** How many finished uploading to this folder. Removing them from the list does not lower it. */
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

  /** Stops it if uploading. The computer deletes the partly uploaded file. */
  drop(key: string): void {
    if (this.now?.key === key) this.now.stop.abort()
    this.senders.delete(key)
    this.show(this.list.filter((u) => u.key !== key))
  }

  /** The registration was removed. */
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
