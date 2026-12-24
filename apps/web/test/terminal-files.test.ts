import { Terminal, type ILink } from '@xterm/xterm'
import { expect, test, vi } from 'vitest'
import { fileTargets, fileProvider } from '../src/terminal/terminal-files.js'

test('컴파일러와 스택 추적의 경로에서 줄 번호를 읽는다', () => {
  expect(
    fileTargets('오류: ./src/한글.ts:15:2 (test/a-b.ts#L5) docs\\시작.md:8, README.md').map((x) => x.target),
  ).toEqual([
    { path: 'src/한글.ts', line: 15 },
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
      expect(open).not.toHaveBeenCalled()
    }
  } finally {
    term.dispose()
  }
})
