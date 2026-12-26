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
  seal: async (t) => Buffer.from(`new:${t}`),
  open: async (d) => {
    if (!d.toString().startsWith('new:')) throw new Error('new key')
    return d.toString().slice(4)
  },
}
/** The result for each name. An error is thrown as it is. */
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

test('data sealed with the new key opens without the old keys, even when it is not JSON', async () => {
  const old = keys({ Pitter: '{"v":0}' })
  const c = withOldKeys(cipher, old)
  // Connection passwords are not JSON.
  for (const text of ['{"v":1}', 'hunter-secret', '', '비밀번호']) {
    const sealed = await c.seal(text)
    expect(isNew(sealed)).toBe(true)
    expect(await c.open(sealed)).toBe(text)
  }
  expect(old.open).not.toHaveBeenCalled()
})

test('data without the mark opens with the old keys, trusting the key that yields JSON', async () => {
  const open = (all: Record<string, string | Error>) => withOldKeys(cipher, keys(all)).open(data)
  expect(await open({ Pitter: '{"v":1}', krill: '{"v":2}' })).toBe('{"v":1}')
  expect(await open({ Pitter: '\u0001garbage', krill: '{"v":2}' })).toBe('{"v":2}')
  expect(await open({ Pitter: new OldKeyError(true), krill: '{"v":2}' })).toBe('{"v":2}')
  expect(await open({ Pitter: 'hunter-secret', krill: new OldKeyError(true) })).toBe('hunter-secret')
})

test('a failure says whether trying again could help', async () => {
  const why = (all: Record<string, string | Error>) =>
    withOldKeys(cipher, keys(all))
      .open(data)
      .catch((e: OldKeyError) => e.sure)
  expect(await why({})).toBe(true)
  expect(await why({ Pitter: new OldKeyError(true), krill: new OldKeyError(true) })).toBe(true)
  expect(await why({ Pitter: new OldKeyError(true), krill: new OldKeyError(false) })).toBe(false)
  // The key the user did not allow may be the right one, so text that is not JSON is not trusted.
  expect(await why({ Pitter: 'garbage', krill: new OldKeyError(false) })).toBe(false)
})

test('passes the old name and the data to the process and returns its answer', async () => {
  const echo =
    'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(process.env.PITTER_OPEN_OLD+":"+s))'
  expect(await openWith('krill', process.execPath, ['-e', echo])(Buffer.from('data'))).toBe('krill:data')
  const exit = (code: number) => openWith('krill', process.execPath, ['-e', `process.exit(${code})`])(data)
  await expect(exit(1)).rejects.toMatchObject({ sure: false })
  await expect(exit(NOT_THIS_KEY)).rejects.toMatchObject({ sure: true })
  await expect(openWith('krill', '/no/such/file')(data)).rejects.toMatchObject({ sure: false })
})

test('accepts only old names and refuses the name of the current key', () => {
  const exec = '/Applications/Pitter.app/Contents/MacOS/Pitter'
  expect([keyName(exec, false), keyName(exec, true)]).toEqual(['Pitter 2', 'Pitter Test 2'])
  expect(oldNames(exec, false)).toEqual(['Pitter', 'krill'])
  for (const name of ['Pitter', 'krill', 'Pitter Test', 'Pitter Test-old']) expect(isOldName(name, exec)).toBe(true)
  for (const name of ['Pitter 2', 'Pitter Test 2', 'pitter', 'Krill', 'krill ', 'Electron', 'anything'])
    expect(isOldName(name, exec), name).toBe(false)
})

test('exits with an error for a refused name, without renaming the app or opening anything', async () => {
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
