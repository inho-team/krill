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

test('a code works only once, and the token received is accepted', ({ onTestFinished }) => {
  const { clients } = open(onTestFinished)
  const code = clients.createCode()
  const { id, token } = clients.claim(code)!
  expect(clients.verify(token)).toBe(id)
  expect(clients.claim(code)).toBeUndefined()
  expect(clients.verify(`${token}x`)).toBeUndefined()
  expect(clients.verify(undefined)).toBeUndefined()
  expect(clients.list()).toEqual([{ id, createdAt: expect.any(String) }])
})

test('a code stops working after 10 minutes or five wrong tries', ({ onTestFinished }) => {
  let now = 1_000_000
  const { clients } = open(onTestFinished, () => now)
  const late = clients.createCode()
  now += 10 * 60_000 + 1
  expect(clients.claim(late)).toBeUndefined()
  const code = clients.createCode()
  for (let i = 0; i < 5; i++) expect(clients.claim('wrong code')).toBeUndefined()
  expect(clients.claim(code)).toBeUndefined()
})

test('the files do not contain the plain code or token', ({ onTestFinished }) => {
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

test('refuses right away once another process has revoked it', ({ onTestFinished }) => {
  const { dir, clients } = open(onTestFinished)
  const { id, token } = clients.claim(clients.createCode())!
  expect(new Clients(dir).revoke(id)).toBe(true)
  expect(clients.verify(token)).toBeUndefined()
  expect(clients.revoke(id)).toBe(false)
})

test('does not treat a corrupt list as empty and overwrite it', ({ onTestFinished }) => {
  const { dir, clients } = open(onTestFinished)
  const code = clients.createCode()
  writeFileSync(join(dir, 'clients.json'), '{broken')
  expect(() => clients.claim(code)).toThrow('clients.json')
  expect(readFileSync(join(dir, 'clients.json'), 'utf8')).toBe('{broken')
  expect(existsSync(join(dir, 'code.json'))).toBe(true)
})

test('retries the replace if refused while another process is reading, and throws other errors right away', () => {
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
