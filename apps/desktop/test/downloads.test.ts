import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { freePath } from '../src/downloads.js'

test('adds a number when the name exists, and never leaves the folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-dl-'))
  const taken = new Set<string>()
  expect(freePath(dir, 'a.txt', taken)).toBe(join(dir, 'a.txt'))
  writeFileSync(join(dir, 'a.txt'), '')
  expect(freePath(dir, 'a.txt', taken)).toBe(join(dir, 'a (1).txt'))
  // Also avoids names still downloading that have no file yet.
  taken.add(join(dir, 'a (1).txt'))
  expect(freePath(dir, 'a.txt', taken)).toBe(join(dir, 'a (2).txt'))
  expect(freePath(dir, '../../evil', taken)).toBe(join(dir, 'evil'))
  expect(freePath(dir, '', taken)).toBe(join(dir, 'download'))
  expect(freePath(dir, '..', taken)).toBe(join(dir, 'download'))
  rmSync(dir, { recursive: true })
})
