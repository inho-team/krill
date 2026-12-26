import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { USAGE } from '../src/run.js'

type Table = Record<'calls' | 'manual', Record<string, { command?: string }>>

const has = (command: string) => USAGE.split('\n').some((l) => `${l} `.startsWith(`  pitter ${command} `))

test('every command in the table is in the usage text', () => {
  const table = JSON.parse(readFileSync(new URL('../../../scripts/cli-parity.json', import.meta.url), 'utf8')) as Table
  const commands = [...Object.values(table.calls), ...Object.values(table.manual)].flatMap((e) => e.command ?? [])
  expect(commands).toContain('ticket list')
  expect(commands.filter((c) => !has(c))).toEqual([])
})

test('a partial command name does not count', () => {
  expect(has('ticket list')).toBe(true)
  expect(has('ticket lis')).toBe(false)
})
