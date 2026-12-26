import { expect, test, vi } from 'vitest'
import type { Cipher } from '../src/login-store.js'
import {
  isNew,
  isOldName,
  keyName,
  NOT_THIS_KEY,
  OldKeyError,
  oldNames,
  openWith,
  withOldKeys,
  type OldKeys,
} from '../src/old-key.js'

const cipher: Cipher = {
  seal: async (t) => Buffer.from(`새:${t}`),
  open: async (d) => {
    if (!d.toString().startsWith('새:')) throw new Error('새 키')
    return d.toString().slice(2)
  },
}
/** 이름마다 연 결과. 오류를 두면 그대로 낸다. */
const keys = (all: Record<string, string | Error>): OldKeys & { open: ReturnType<typeof vi.fn> } => ({
  left: async () => Object.keys(all),
  open: vi.fn(async (name: string) => {
    const x = all[name]!
    if (x instanceof Error) throw x
    return x
  }),
  remove: async () => {},
})
const data = Buffer.from('x')

test('새 키로 잠근 것은 JSON이 아니어도 그대로 열리고 이전 키를 쓰지 않는다', async () => {
  const old = keys({ Pitter: '{"v":0}' })
  const c = withOldKeys(cipher, old)
  // 연결의 비밀번호는 JSON이 아니다.
  for (const text of ['{"v":1}', 'hunter-secret', '', '한글 비밀번호']) {
    const sealed = await c.seal(text)
    expect(isNew(sealed)).toBe(true)
    expect(await c.open(sealed)).toBe(text)
  }
  expect(old.open).not.toHaveBeenCalled()
})

test('표시가 없는 것은 이전 키로 연다. 여러 키가 풀면 JSON이 나온 것을 믿는다', async () => {
  const open = (all: Record<string, string | Error>) => withOldKeys(cipher, keys(all)).open(data)
  expect(await open({ Pitter: '{"v":1}', krill: '{"v":2}' })).toBe('{"v":1}')
  expect(await open({ Pitter: '\u0001깨짐', krill: '{"v":2}' })).toBe('{"v":2}')
  expect(await open({ Pitter: new OldKeyError(true), krill: '{"v":2}' })).toBe('{"v":2}')
  expect(await open({ Pitter: 'hunter-secret', krill: new OldKeyError(true) })).toBe('hunter-secret')
})

test('이전 키로 열지 못하면, 다시 하면 될 수 있는지를 함께 알린다', async () => {
  const why = (all: Record<string, string | Error>) =>
    withOldKeys(cipher, keys(all))
      .open(data)
      .catch((e: OldKeyError) => e.sure)
  expect(await why({})).toBe(true)
  expect(await why({ Pitter: new OldKeyError(true), krill: new OldKeyError(true) })).toBe(true)
  expect(await why({ Pitter: new OldKeyError(true), krill: new OldKeyError(false) })).toBe(false)
  // 답하지 않은 키가 맞는 키일 수 있어, JSON이 아닌 글을 믿지 않는다.
  expect(await why({ Pitter: '깨짐', krill: new OldKeyError(false) })).toBe(false)
})

test('띄운 프로세스에 이전 이름과 내용을 넘기고 답을 받는다', async () => {
  const echo =
    'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(process.env.PITTER_OPEN_OLD+":"+s))'
  expect(await openWith('krill', process.execPath, ['-e', echo])(Buffer.from('내용'))).toBe('krill:내용')
  const exit = (code: number) => openWith('krill', process.execPath, ['-e', `process.exit(${code})`])(data)
  await expect(exit(1)).rejects.toMatchObject({ sure: false })
  await expect(exit(NOT_THIS_KEY)).rejects.toMatchObject({ sure: true })
  await expect(openWith('krill', '/없는/파일')(data)).rejects.toMatchObject({ sure: false })
})

test('이전 이름만 받는다. 지금 쓰는 키의 이름은 거절한다', () => {
  const exec = '/Applications/Pitter.app/Contents/MacOS/Pitter'
  expect([keyName(exec, false), keyName(exec, true)]).toEqual(['Pitter 2', 'Pitter Test 2'])
  expect(oldNames(exec, false)).toEqual(['Pitter', 'krill'])
  for (const name of ['Pitter', 'krill', 'Pitter Test', 'Pitter Test-old']) expect(isOldName(name, exec)).toBe(true)
  for (const name of ['Pitter 2', 'Pitter Test 2', 'pitter', 'Krill', 'krill ', 'Electron', '아무거나'])
    expect(isOldName(name, exec), name).toBe(false)
})

test('거절한 이름으로는 앱 이름을 바꾸거나 내용을 풀지 않고 오류로 끝난다', async () => {
  const app = { exit: vi.fn(), setName: vi.fn(), setPath: vi.fn(), whenReady: vi.fn(async () => {}) }
  const safeStorage = { decryptStringAsync: vi.fn(), encryptStringAsync: vi.fn() }
  vi.doMock('electron', () => ({ app, safeStorage }))
  try {
    const { openOld } = await import('../src/open-old.js')
    await openOld('Pitter 2')
  } finally {
    vi.doUnmock('electron')
  }
  expect(app.exit.mock.calls).toEqual([[1]])
  for (const f of [app.setName, app.setPath, app.whenReady, ...Object.values(safeStorage)])
    expect(f).not.toHaveBeenCalled()
})
