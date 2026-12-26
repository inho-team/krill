// 이전 이름의 키체인 항목으로 잠근 것을 연다. 이전 공개판도 그 항목을 열 수 있어, 새 항목으로 옮긴 뒤 지운다.
// 설계: docs/superpowers/specs/2026-12-26-pitter-keychain-item-design.md
import { execFile, spawn } from 'node:child_process'
import { basename } from 'node:path'
import type { Cipher } from './login-store.js'

/** 이 변수에 이전 이름을 담아 앱을 띄우면 창 없이 파일 하나만 열고 끝난다. */
export const OPEN_OLD = 'PITTER_OPEN_OLD'
/** 키는 열었지만 내용을 풀지 못했을 때의 종료 코드. 다른 키로 잠갔거나 깨진 것이다. */
export const NOT_THIS_KEY = 2

/**
 * 키체인 항목을 정하는 앱 이름. 화면에는 보이지 않는다.
 * 숫자는 Info.plist의 PitterKeyGeneration과 같다. 이전 판이 못 여는 항목으로 다시 옮길 때 함께 올린다.
 * 격리해 띄운 설치본은 자기 시험용 이름을 쓴다.
 */
export const keyName = (exec: string, isolated: boolean) => (isolated ? `${basename(exec)} Test 2` : 'Pitter 2')
/** 이전 이름. 최근 것이 앞이다. */
export const oldNames = (exec: string, isolated: boolean) =>
  isolated ? [`${basename(exec)} Test`, `${basename(exec)} Test-old`] : ['Pitter', 'krill']

/** 누구나 이 변수로 앱을 띄울 수 있다. 지금 쓰는 키는 이 길로 열지 않는다. 거기에는 본인 확인이 없다. */
export const isOldName = (name: string, exec: string) =>
  oldNames(exec, false).includes(name) || oldNames(exec, true).includes(name)

/** 이전 키로 풀지 못했다. sure면 키는 열었으므로 다시 해도 같다. */
export class OldKeyError extends Error {
  constructor(readonly sure: boolean) {
    super('이전 키로 열지 못했다')
  }
}
export type OldKeys = {
  /** 남아 있는 이전 항목의 이름. */
  left(): Promise<string[]>
  open(name: string, data: Buffer): Promise<string>
  remove(name: string): Promise<void>
}

/** 새 키로 잠근 것의 앞머리. 어느 키로 열지 추측하지 않는다. */
const MARK = Buffer.from('pitter-key-2:')
export const isNew = (data: Buffer) => data.subarray(0, MARK.length).equals(MARK)

const isJson = (text: string) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** 이전 키로 연다. 다른 키로도 드물게 엉뚱한 글이 나오므로 JSON이 나온 키를 먼저 믿는다. */
export async function openOldest(old: OldKeys, data: Buffer): Promise<{ text: string; json: boolean }> {
  let plain: string | undefined
  let sure = true
  for (const name of await old.left()) {
    try {
      const text = await old.open(name, data)
      if (isJson(text)) return { text, json: true }
      plain ??= text
    } catch (e) {
      if (!(e instanceof OldKeyError && e.sure)) sure = false
    }
  }
  // 확인 창에 답하지 않은 키가 있으면 맞는 글인지 알 수 없다.
  if (plain === undefined || !sure) throw new OldKeyError(sure)
  return { text: plain, json: false }
}

/** 새 키로 잠근다. 표시가 없는 것은 이전 키로 연다. */
export function withOldKeys(cipher: Cipher, old: OldKeys): Cipher {
  return {
    seal: async (text) => Buffer.concat([MARK, await cipher.seal(text)]),
    open: async (data) => (isNew(data) ? cipher.open(data.subarray(MARK.length)) : (await openOldest(old, data)).text),
  }
}

const item = (name: string) => ['-s', `${name} Safe Storage`]
const security = (args: string[]) =>
  new Promise<number>((ok) => {
    execFile('/usr/bin/security', args, (e) => ok(e ? (typeof e.code === 'number' ? e.code : -1) : 0))
  })
/** security가 항목을 찾지 못했을 때의 종료 코드. */
const NO_ITEM = 44

/** 이 맥의 키체인에 있는 이전 항목. 있는지만 볼 때는 값을 읽지 않아 확인 창이 뜨지 않는다. */
export function macOldKeys(names: string[], exec: string): OldKeys {
  return {
    left: async () => {
      const found = await Promise.all(names.map((n) => security(['find-generic-password', ...item(n)])))
      // 찾지 못한 것이 확실할 때만 없다고 본다. 키체인이 잠겨 있으면 있는 것으로 둔다.
      return names.filter((_, i) => found[i] !== NO_ITEM)
    },
    open: (name, data) => openWith(name, exec)(data),
    remove: async (name) => {
      const code = await security(['delete-generic-password', ...item(name)])
      if (code !== 0 && code !== NO_ITEM) throw new Error('이전 항목을 지우지 못했다')
    },
  }
}

/** 같은 앱을 이전 이름으로 한 번 띄워 연다. macOS가 키체인 확인 창을 띄울 수 있어 시간을 제한하지 않는다. */
export function openWith(name: string, exec: string, args: string[] = []): (data: Buffer) => Promise<string> {
  return (data) =>
    new Promise((ok, fail) => {
      const c = spawn(exec, args, { env: { ...process.env, [OPEN_OLD]: name }, stdio: ['pipe', 'pipe', 'ignore'] })
      const out: Buffer[] = []
      c.stdout.on('data', (d: Buffer) => out.push(d))
      c.once('error', () => fail(new OldKeyError(false)))
      c.once('close', (code) =>
        code === 0 ? ok(Buffer.concat(out).toString()) : fail(new OldKeyError(code === NOT_THIS_KEY)),
      )
      // 먼저 끝나면 쓰기가 실패한다. 결과는 종료 코드로 본다.
      c.stdin.on('error', () => undefined)
      c.stdin.end(data)
    })
}
