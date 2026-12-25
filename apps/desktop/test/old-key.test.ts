import { expect, test, vi } from 'vitest'
import type { Cipher } from '../src/login-store.js'
import { isOldName, oldName, openWith, withOldKey } from '../src/old-key.js'

const cipher = (open: Cipher['open']): Cipher => ({ seal: async (t) => Buffer.from(t), open })
const data = Buffer.from('x')

test('새 키로 열리면 옛 키를 쓰지 않는다', async () => {
  const old = vi.fn()
  expect(
    await withOldKey(
      cipher(async () => '{"v":1}'),
      old,
    ).open(data),
  ).toBe('{"v":1}')
  expect(old).not.toHaveBeenCalled()
})

test('새 키로 못 열거나 엉뚱한 글이 나오면 옛 키로 연다', async () => {
  const old = async () => '{"v":2}'
  const broken = cipher(async () => Promise.reject(new Error('새 키')))
  expect(await withOldKey(broken, old).open(data)).toBe('{"v":2}')
  expect(
    await withOldKey(
      cipher(async () => '\u0001깨짐'),
      old,
    ).open(data),
  ).toBe('{"v":2}')
})

test('둘 다 못 열면 새 키의 오류를 낸다', async () => {
  const broken = cipher(async () => Promise.reject(new Error('새 키')))
  await expect(withOldKey(broken, async () => Promise.reject(new Error('옛 키'))).open(data)).rejects.toThrow('새 키')
})

test('띄운 프로세스에 옛 이름과 내용을 넘기고 답을 받는다. 실패하면 오류다', async () => {
  const echo =
    'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(process.env.PITTER_OPEN_OLD+":"+s))'
  expect(await openWith('krill', process.execPath, ['-e', echo])(Buffer.from('내용'))).toBe('krill:내용')
  await expect(openWith('krill', process.execPath, ['-e', 'process.exit(1)'])(data)).rejects.toThrow('옛 키')
})

test('옛 이름 두 가지만 받는다. 지금 쓰는 키의 이름은 거절한다', () => {
  const exec = '/Applications/Pitter.app/Contents/MacOS/Pitter'
  expect([oldName(exec, false), oldName(exec, true)]).toEqual(['krill', 'Pitter Test-old'])
  expect(isOldName('krill', exec)).toBe(true)
  expect(isOldName('Pitter Test-old', exec)).toBe(true)
  for (const name of ['Pitter', 'Pitter Test', 'pitter', 'Krill', 'krill ', 'Electron', '아무거나'])
    expect(isOldName(name, exec), name).toBe(false)
})

test('거절한 이름으로는 앱 이름을 바꾸거나 내용을 풀지 않고 오류로 끝난다', async () => {
  const app = { exit: vi.fn(), setName: vi.fn(), setPath: vi.fn(), whenReady: vi.fn(async () => {}) }
  const safeStorage = { decryptStringAsync: vi.fn() }
  vi.doMock('electron', () => ({ app, safeStorage }))
  try {
    const { openOld } = await import('../src/open-old.js')
    await openOld('Pitter')
  } finally {
    vi.doUnmock('electron')
  }
  expect(app.exit.mock.calls).toEqual([[1]])
  for (const f of [app.setName, app.setPath, app.whenReady, safeStorage.decryptStringAsync])
    expect(f).not.toHaveBeenCalled()
})
