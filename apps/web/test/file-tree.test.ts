import { expect, test } from 'vitest'
import { fileKind, indentStep, splitName, treeStatus } from '../src/git/file-tree.js'

test('긴 이름은 확장자를 남기고, 짧거나 확장자가 없으면 나누지 않는다', () => {
  expect(splitName('아주 긴 한글 파일 이름이라서 줄어드는 문서.md')).toEqual([
    '아주 긴 한글 파일 이름이라서 줄어드는 문서',
    '.md',
  ])
  expect(splitName('a.md')).toEqual(['a.md', ''])
  expect(splitName('.configuration-of-something')).toEqual(['.configuration-of-something', ''])
})

test('들여쓰기는 좁거나 깊을수록 줄어든다', () => {
  expect(indentStep(400, 2)).toBe(16)
  expect(indentStep(280, 2)).toBe(10)
  expect(indentStep(280, 20)).toBe(7)
  expect(indentStep(280, 100)).toBe(4)
})

test('파일 형식을 이름으로 가른다', () => {
  expect(
    ['a.tsx', 'README', 'x.JSON', '.env.local', 'run.sh', 'a.png', 'b.tar.gz', 'Dockerfile', '.npmrc', 'x.qqq'].map(
      fileKind,
    ),
  ).toEqual(['code', 'doc', 'config', 'config', 'exec', 'image', 'archive', 'config', 'config', 'other'])
})

test('폴더는 안의 상태를 따르고 섞이면 M이다', () => {
  const map = treeStatus([
    { path: 'a/b/new.md', status: 'U', area: 'untracked' },
    { path: 'a/c.md', status: 'D', area: 'unstaged' },
  ])
  expect([map.get('a/b/new.md'), map.get('a/b'), map.get('a')]).toEqual(['A', 'A', 'M'])
})
