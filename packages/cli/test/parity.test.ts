import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { USAGE } from '../src/run.js'

type Table = Record<'calls' | 'manual', Record<string, { command?: string }>>

const has = (command: string) => USAGE.split('\n').some((l) => `${l} `.startsWith(`  pitter ${command} `))

test('대응표의 명령은 모두 사용법에 있다', () => {
  const table = JSON.parse(readFileSync(new URL('../../../scripts/cli-parity.json', import.meta.url), 'utf8')) as Table
  const commands = [...Object.values(table.calls), ...Object.values(table.manual)].flatMap((e) => e.command ?? [])
  expect(commands).toContain('ticket list')
  expect(commands.filter((c) => !has(c))).toEqual([])
})

test('이름의 앞부분만 맞는 명령은 없는 것으로 본다', () => {
  expect(has('ticket list')).toBe(true)
  expect(has('ticket lis')).toBe(false)
})
