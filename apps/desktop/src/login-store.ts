// Keeps my browser's logins encrypted in one file. Values are never included in logs or errors.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { BrowserLoginState } from '@pitter/protocol'

export type SavedCookie = {
  name: string
  value: string
  domain: string
  path: string
  hostOnly?: boolean
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  /** A session cookie if absent. Tabs are restored too, so these are kept with them. */
  expirationDate?: number
}
/** storage: origin → localStorage entries. */
export type Login = { cookies: SavedCookie[]; storage: Record<string, [string, string][]> }
export type Cipher = { seal(text: string): Promise<Buffer>; open(data: Buffer): Promise<string> }
export type LoginStore = {
  /** Restores saved logins. If the keychain does not answer, it finishes first without logins. Starts on the first call. */
  ready(): Promise<void>
  /** Whether it is still restoring. */
  readonly locked: boolean
  /** Reports a change. Saved after collecting changes briefly. */
  touch(): void
  /** Saves right away. Used when quitting. There is no event for localStorage changed by the site itself, so it is always read again. */
  flush(limitMs?: number): Promise<void>
  /** Deletes the file that could not be opened and starts saving anew. */
  reset(): void
  /** Stops saving. Used when deleting a profile. */
  stop(): void
}

const WAIT_MS = 1500
const SAVE_MS = 2000
const FLUSH_MS = 2000

export function createLoginStore(opts: {
  file: string
  /** If absent, nothing is saved (development runs, tests). */
  cipher: Cipher | undefined
  read(): Promise<Login>
  restore(login: Login): Promise<void>
  state(s: BrowserLoginState | 'ready'): void
  waitMs?: number
  saveMs?: number
}): LoginStore {
  let state: 'new' | 'locked' | 'ready' | 'off' | 'gone' = 'new'
  let started: Promise<void> | undefined
  let dirty = false
  let timer: NodeJS.Timeout | undefined
  let saving: Promise<void> = Promise.resolve()

  const load = async () => {
    const { cipher, file } = opts
    if (!cipher || !existsSync(file)) {
      state = 'ready'
      return
    }
    state = 'locked'
    let told = false
    const work = (async () => {
      try {
        const login = parse(await cipher.open(readFileSync(file)))
        await opts.restore(login)
        state = 'ready'
        if (told) opts.state('ready')
        if (dirty) later()
      } catch {
        off('Could not open saved logins')
      }
    })()
    let limit: NodeJS.Timeout | undefined
    await Promise.race([work, new Promise((r) => (limit = setTimeout(r, opts.waitMs ?? WAIT_MS)))])
    clearTimeout(limit)
    if ((state as string) !== 'locked') return
    told = true
    opts.state('locked')
  }
  const off = (why: string) => {
    state = 'off'
    console.error(`[pitter] ${why}`)
    opts.state('off')
  }

  const save = async () => {
    const { cipher, file } = opts
    if (!cipher || state !== 'ready' || !dirty) return
    dirty = false
    try {
      const data = await cipher.seal(JSON.stringify({ v: 1, ...(await opts.read()) }))
      if ((state as string) === 'gone') return
      const next = `${file}.next`
      writeFileSync(next, data, { mode: 0o600 })
      renameSync(next, file)
    } catch {
      off('Could not save logins')
    }
  }
  const later = () => {
    if (opts.cipher) timer ??= setTimeout(() => void saveNow(), opts.saveMs ?? SAVE_MS)
  }
  const saveNow = () => {
    clearTimeout(timer)
    timer = undefined
    saving = saving.then(save)
    return saving
  }

  return {
    ready: () => (started ??= load()),
    get locked() {
      return state === 'locked'
    },
    touch: () => {
      dirty = true
      later()
    },
    flush: async (limitMs = FLUSH_MS) => {
      dirty = true
      let limit: NodeJS.Timeout | undefined
      await Promise.race([saveNow(), new Promise((r) => (limit = setTimeout(r, limitMs)))])
      clearTimeout(limit)
    },
    stop: () => {
      clearTimeout(timer)
      state = 'gone'
    },
    reset: () => {
      if (state !== 'off') return
      rmSync(opts.file, { force: true })
      state = 'ready'
      dirty = true
      opts.state('ready')
    },
  }
}

/** For the same origin, merge entry by entry. On overlap, the new one wins. */
export function mergeStorage(old: Login['storage'], fresh: Login['storage']): Login['storage'] {
  const all = { ...old }
  for (const [o, entries] of Object.entries(fresh)) all[o] = [...new Map([...(old[o] ?? []), ...entries])]
  return all
}

function parse(text: string): Login {
  const v = JSON.parse(text) as { v?: unknown } & Partial<Login>
  if (v.v !== 1 || !Array.isArray(v.cookies) || typeof v.storage !== 'object' || !v.storage)
    throw new Error('Unknown format')
  return { cookies: v.cookies, storage: v.storage }
}
