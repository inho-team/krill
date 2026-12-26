import { expect, test } from 'vitest'
import { absolute, contains, depthBelow, samePath } from '../src/callers/cli-paths.js'

test('checks whether a folder contains another according to the shape of the path', () => {
  for (const [parent, child] of [
    ['/w/a', '/w/a'],
    ['/w/a', '/w/a/..x/y'],
    ['C:\\Work\\A', 'c:/work/a/src'],
    ['C:\\한글 폴더', 'c:\\한글 폴더\\b'],
    ['\\\\srv\\share\\a', '\\\\SRV\\share\\a\\b'],
  ] as const)
    expect(contains(parent, child), `${parent} ⊃ ${child}`).toBe(true)
  for (const [parent, child] of [
    ['/w/a', '/w/ab'],
    ['/w/a', '/w/A/b'],
    ['/w/a/b', '/w/a'],
    ['C:\\w', 'D:\\w\\x'],
    ['C:\\w', '/w/x'],
    ['/w', 'C:\\w'],
  ] as const)
    expect(contains(parent, child), `${parent} ⊅ ${child}`).toBe(false)
})

test('same folder and depth', () => {
  expect(samePath('C:\\A\\b', 'c:/a/B/')).toBe(true)
  expect(samePath('/a/b', '/a/B')).toBe(false)
  expect(depthBelow('C:\\a', 'c:/A/b/c')).toBe(2)
  expect(depthBelow('/a', '/a')).toBe(0)
  expect(['/a', 'C:\\a', 'c:/a', '\\\\s\\x', 'a', 'C:a', '', '../a'].map(absolute)).toEqual([
    true,
    true,
    true,
    true,
    false,
    false,
    false,
    false,
  ])
})
