import { Terminal, type ILink } from '@xterm/xterm'
import { expect, test, vi } from 'vitest'
import { fileTargets, fileProvider } from '../src/terminal/terminal-files.js'

test('컴파일러와 스택 추적의 경로에서 줄 번호를 읽는다', () => {
  expect(
    fileTargets('오류: ./src/한글.ts:15:2 (test/a-b.ts#L5) docs\\시작.md:8, README.md').map((x) => x.target),
  ).toEqual([
    { path: 'src/한글.ts', line: 15, column: 2 },
    { path: 'test/a-b.ts', line: 5 },
    { path: 'docs/시작.md', line: 8 },
    { path: 'README.md' },
  ])
})
test('워크트리를 벗어나는 경로, 웹 링크, 계정과 버전은 파일로 열지 않는다', () => {
  expect(
    fileTargets(
      '../file.ts src/../other.js C:\\tmp\\a.txt /tmp/foo.md ~/notes.txt .git/config a/.git/config https://example.org/foo.md test@example.com 1.2.3 file:///tmp/item.txt',
    ),
  ).toEqual([])
})
test('한글이 앞에 있고 여러 줄로 이어진 링크의 양 끝은 실제 터미널 칸과 일치한다', async () => {
  const term = new Terminal({ cols: 12, rows: 5, allowProposedApi: true })
  try {
    await new Promise<void>((done) => term.write('오류 src/test.ts:2', done))
    const open = vi.fn()
    const provider = fileProvider(term, open)
    for (const row of [1, 2]) {
      const links = await new Promise<ILink[] | undefined>((done) => provider.provideLinks(row, done))
      expect(links).toHaveLength(1)
      const link = links![0]!
      expect(link.range).toEqual({ start: { x: 6, y: 1 }, end: { x: 6, y: 2 } })
      link.activate(new MouseEvent('click'), link.text)
      expect(open).toHaveBeenLastCalledWith(expect.any(MouseEvent), { path: 'src/test.ts', line: 2 })
    }
  } finally {
    term.dispose()
  }
})

test('현재 폴더를 기준으로 따옴표 안의 공백, Python 오류와 TypeScript 위치를 해석한다', () => {
  const context = { root: '/work', cwd: 'file://host/work/%ED%95%9C%EA%B8%80' }
  const input = 'File "my script.py", line 23, column 4 (../main.ts(7,12)) ./sub/x.ts#L5C3'
  const found = fileTargets(input, context)
  expect(found.map((x) => x.target)).toEqual([
    { path: '한글/my script.py', line: 23, column: 4 },
    { path: 'main.ts', line: 7, column: 12 },
    { path: '한글/sub/x.ts', line: 5, column: 3 },
  ])
  for (const hit of found) expect(input.slice(hit.start, hit.start + hit.text.length)).toBe(hit.text)
})
test('절대 경로와 파일 URI는 같은 워크트리 안에서만 파일 링크로 쓴다', () => {
  const root = '/project'
  expect(fileTargets('/project/src/a.ts:2 file:///project/my%20file.txt:3:4', { root }).map((x) => x.target)).toEqual([
    { path: 'src/a.ts', line: 2 },
    { path: 'my file.txt', line: 3, column: 4 },
  ])
  expect(
    fileTargets(
      '/project2/a.md /project/../b.ts ../../outside.ts file:///project/%2e%2e/b.ts .git/config "/other path/private.md"',
      { root, cwd: '/project/sub' },
    ),
  ).toEqual([])
  expect(fileTargets('local.ts', { root, cwd: '/elsewhere' })).toEqual([])
  expect(fileTargets('c:\\Work\\src\\a.ts:4:2', { root: 'C:\\work' })[0]?.target).toEqual({
    path: 'src/a.ts',
    line: 4,
    column: 2,
  })
})
test('Git diff의 a와 b 접두어는 현재 하위 폴더와 무관하게 저장소 루트에서 찾는다', () => {
  expect(
    fileTargets('diff --git a/lib/a.ts b/lib/b.ts', { root: '/project', cwd: '/project/docs' }).map(
      (x) => x.target.path,
    ),
  ).toEqual(['lib/a.ts', 'lib/b.ts'])
})

test('한글 앞에서 자동으로 줄을 바꿀 때 비워 둔 마지막 한 칸은 경로에 넣지 않는다', async () => {
  const term = new Terminal({ cols: 8, rows: 4, allowProposedApi: true })
  try {
    await new Promise<void>((done) => term.write('src/js/한.ts', done))
    const provider = fileProvider(term, vi.fn())
    const links = await new Promise<ILink[] | undefined>((done) => provider.provideLinks(2, done))
    expect(links?.[0]?.text).toBe('src/js/한.ts')
    expect(links?.[0]?.range).toEqual({ start: { x: 1, y: 1 }, end: { x: 5, y: 2 } })
  } finally {
    term.dispose()
  }
})
