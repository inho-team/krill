import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { freePath } from '../src/downloads.js'

test('같은 이름이 있으면 번호를 붙이고, 폴더를 벗어나지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-dl-'))
  const taken = new Set<string>()
  expect(freePath(dir, 'a.txt', taken)).toBe(join(dir, 'a.txt'))
  writeFileSync(join(dir, 'a.txt'), '')
  expect(freePath(dir, 'a.txt', taken)).toBe(join(dir, 'a (1).txt'))
  // 받는 중이라 아직 파일이 없는 이름도 피한다.
  taken.add(join(dir, 'a (1).txt'))
  expect(freePath(dir, 'a.txt', taken)).toBe(join(dir, 'a (2).txt'))
  expect(freePath(dir, '../../evil', taken)).toBe(join(dir, 'evil'))
  expect(freePath(dir, '', taken)).toBe(join(dir, 'download'))
  expect(freePath(dir, '..', taken)).toBe(join(dir, 'download'))
  rmSync(dir, { recursive: true })
})
