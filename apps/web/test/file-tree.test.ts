import { expect, test } from 'vitest'
import { fileKind, indentStep, splitName, treeStatus } from '../src/git/file-tree.js'

test('long names keep the extension, and short ones or those without an extension are not split', () => {
  expect(splitName('아주 긴 한글 파일 이름이라서 줄어드는 문서.md')).toEqual([
    '아주 긴 한글 파일 이름이라서 줄어드는 문서',
    '.md',
  ])
  expect(splitName('a.md')).toEqual(['a.md', ''])
  expect(splitName('.configuration-of-something')).toEqual(['.configuration-of-something', ''])
})

test('indentation shrinks the narrower or deeper it gets', () => {
  expect(indentStep(400, 2)).toBe(16)
  expect(indentStep(280, 2)).toBe(10)
  expect(indentStep(280, 20)).toBe(7)
  expect(indentStep(280, 100)).toBe(4)
})

test('tells file types by name', () => {
  expect(
    ['a.tsx', 'README', 'x.JSON', '.env.local', 'run.sh', 'a.png', 'b.tar.gz', 'Dockerfile', '.npmrc', 'x.qqq'].map(
      fileKind,
    ),
  ).toEqual(['code', 'doc', 'config', 'config', 'exec', 'image', 'archive', 'config', 'config', 'other'])
})

test('a folder follows the state inside, and mixed states give M', () => {
  const map = treeStatus([
    { path: 'a/b/new.md', status: 'U', area: 'untracked' },
    { path: 'a/c.md', status: 'D', area: 'unstaged' },
  ])
  expect([map.get('a/b/new.md'), map.get('a/b'), map.get('a')]).toEqual(['A', 'A', 'M'])
})
