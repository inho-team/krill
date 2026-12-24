// 내 브라우저의 로그인을 암호화해 파일 하나에 둔다. 값은 로그와 오류에 담지 않는다.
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
  /** 없으면 세션 쿠키. 탭도 되살리므로 함께 남긴다. */
  expirationDate?: number
}
/** storage: 출처 → localStorage의 항목. */
export type Login = { cookies: SavedCookie[]; storage: Record<string, [string, string][]> }
export type Cipher = { seal(text: string): Promise<Buffer>; open(data: Buffer): Promise<string> }
export type LoginStore = {
  /** 저장한 로그인을 되살린다. 키체인이 답하지 않으면 로그인 없이 먼저 끝난다. 처음 부를 때 시작한다. */
  ready(): Promise<void>
  /** 아직 되살리는 중인지. */
  readonly locked: boolean
  /** 바뀌었음을 알린다. 잠깐 모았다가 저장한다. */
  touch(): void
  /** 바로 저장한다. 끌 때 쓴다. 사이트가 스스로 바꾼 localStorage는 알림이 없으므로 늘 다시 읽는다. */
  flush(limitMs?: number): Promise<void>
  /** 열지 못한 파일을 지우고 새로 저장하기 시작한다. */
  reset(): void
  /** 더는 저장하지 않는다. 프로필을 지울 때 쓴다. */
  stop(): void
}

const WAIT_MS = 1500
const SAVE_MS = 2000
const FLUSH_MS = 2000

export function createLoginStore(opts: {
  file: string
  /** 없으면 저장하지 않는다(개발 실행, 시험). */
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
        off('저장한 로그인을 열지 못했다')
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
      off('로그인을 저장하지 못했다')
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

/** 같은 출처는 항목마다 합친다. 겹치면 새 것을 쓴다. */
export function mergeStorage(old: Login['storage'], fresh: Login['storage']): Login['storage'] {
  const all = { ...old }
  for (const [o, entries] of Object.entries(fresh)) all[o] = [...new Map([...(old[o] ?? []), ...entries])]
  return all
}

function parse(text: string): Login {
  const v = JSON.parse(text) as { v?: unknown } & Partial<Login>
  if (v.v !== 1 || !Array.isArray(v.cookies) || typeof v.storage !== 'object' || !v.storage)
    throw new Error('모르는 형식이다')
  return { cookies: v.cookies, storage: v.storage }
}
