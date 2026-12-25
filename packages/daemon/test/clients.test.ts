import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Clients, replaceFile } from '../src/clients.js'
import { testDir, win } from './helpers.js'

function open(onFinished: (fn: () => Promise<void>) => void, now?: () => number) {
  const dir = testDir()
  mkdirSync(dir, { recursive: true })
  onFinished(() => rm(dir, { recursive: true, force: true }))
  return { dir, clients: new Clients(dir, now) }
}

test('코드는 한 번만 쓰이고, 받은 토큰으로 확인된다', ({ onTestFinished }) => {
  const { clients } = open(onTestFinished)
  const code = clients.createCode()
  const { id, token } = clients.claim(code)!
  expect(clients.verify(token)).toBe(id)
  expect(clients.claim(code)).toBeUndefined()
  expect(clients.verify(`${token}x`)).toBeUndefined()
  expect(clients.verify(undefined)).toBeUndefined()
  expect(clients.list()).toEqual([{ id, createdAt: expect.any(String) }])
})

test('코드는 10분이 지나거나 다섯 번 틀리면 못 쓴다', ({ onTestFinished }) => {
  let now = 1_000_000
  const { clients } = open(onTestFinished, () => now)
  const late = clients.createCode()
  now += 10 * 60_000 + 1
  expect(clients.claim(late)).toBeUndefined()
  const code = clients.createCode()
  for (let i = 0; i < 5; i++) expect(clients.claim('틀린 코드')).toBeUndefined()
  expect(clients.claim(code)).toBeUndefined()
})

test('파일에 코드와 토큰 원문을 남기지 않는다', ({ onTestFinished }) => {
  const { dir, clients } = open(onTestFinished)
  const first = clients.createCode()
  const { token } = clients.claim(first)!
  const second = clients.createCode()
  expect(readdirSync(dir).sort()).toEqual(['clients.json', 'code.json'])
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), 'utf8')
    for (const secret of [first, second, token]) expect(text).not.toContain(secret)
    if (!win) expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600)
  }
})

test('다른 프로세스가 해제하면 바로 거절한다', ({ onTestFinished }) => {
  const { dir, clients } = open(onTestFinished)
  const { id, token } = clients.claim(clients.createCode())!
  expect(new Clients(dir).revoke(id)).toBe(true)
  expect(clients.verify(token)).toBeUndefined()
  expect(clients.revoke(id)).toBe(false)
})

test('깨진 목록을 빈 목록으로 여겨 덮어쓰지 않는다', ({ onTestFinished }) => {
  const { dir, clients } = open(onTestFinished)
  const code = clients.createCode()
  writeFileSync(join(dir, 'clients.json'), '{깨짐')
  expect(() => clients.claim(code)).toThrow('clients.json')
  expect(readFileSync(join(dir, 'clients.json'), 'utf8')).toBe('{깨짐')
  expect(existsSync(join(dir, 'code.json'))).toBe(true)
})

test('다른 프로세스가 읽는 동안 거절당하면 다시 바꿔 쓰고, 다른 오류는 바로 올린다', () => {
  const refuse = (code: string) => Object.assign(new Error(code), { code })
  let calls = 0
  replaceFile('a', 'b', () => {
    if (++calls < 3) throw refuse('EPERM')
  })
  expect(calls).toBe(3)
  expect(() =>
    replaceFile('a', 'b', () => {
      calls++
      throw refuse('ENOENT')
    }),
  ).toThrow('ENOENT')
  expect(calls).toBe(4)
})
