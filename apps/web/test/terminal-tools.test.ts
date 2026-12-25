import { expect, test } from 'vitest'
import { pathInput } from '../src/terminal/terminal-paths.js'
import { clipboardWrite } from '../src/terminal/terminal-tools.js'

test('프로그램이 보낸 클립보드 쓰기만 받고, 읽기 요청과 깨진 글은 버린다', () => {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode('한글 copy')))
  expect(clipboardWrite(`c;${b64}`)).toBe('한글 copy')
  expect(clipboardWrite(`;${b64}`)).toBe('한글 copy')
  for (const bad of ['c;?', 'c;', 'c;%%%', b64, `x;${b64}`, `c;${'A'.repeat(200_000)}`])
    expect(clipboardWrite(bad)).toBeUndefined()
})

test('경로는 셸이 한 낱말로 읽게 감싸고, 그림은 묶어 붙인다', () => {
  expect(pathInput(['/tmp/a.txt', "/tmp/내 파일's.txt"], true)).toBe(`/tmp/a.txt '/tmp/내 파일'\\''s.txt' `)
  expect(pathInput(['/tmp/a b.png'], true)).toBe('\x1b[200~/tmp/a\\ b.png\x1b[201~ ')
  expect(pathInput(['/tmp/a b.png'], false)).toBe(`'/tmp/a b.png' `)
  expect(pathInput(['C:\\My Files\\a.txt'], true)).toBe('"C:\\My Files\\a.txt" ')
})

test('경로에 든 줄바꿈이나 이스케이프가 그대로 입력되지 않는다', () => {
  for (const path of ['/tmp/a\nrm -rf x', '/tmp/\x1b[201~\r.png', 'C:\\a\r\nb'])
    for (const bracketed of [true, false])
      // oxlint-disable-next-line no-control-regex
      expect(pathInput([path], bracketed)).not.toMatch(/[\r\n]|\x1b\[201~\r/)
})
