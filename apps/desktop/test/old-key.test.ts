import { expect, test, vi } from 'vitest'
import type { Cipher } from '../src/login-store.js'
import { openWith, withOldKey } from '../src/old-key.js'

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
