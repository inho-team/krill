import { expect, test } from 'vitest'
import { pathInput } from '../src/terminal/terminal-paths.js'
import { clipboardWrite } from '../src/terminal/terminal-tools.js'

test('accepts only clipboard writes from the program and drops read requests and corrupted text', () => {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode('한글 copy')))
  expect(clipboardWrite(`c;${b64}`)).toBe('한글 copy')
  expect(clipboardWrite(`;${b64}`)).toBe('한글 copy')
  for (const bad of ['c;?', 'c;', 'c;%%%', b64, `x;${b64}`, `c;${'A'.repeat(200_000)}`])
    expect(clipboardWrite(bad)).toBeUndefined()
})

test('quotes paths so the shell reads one word, and pastes images bracketed', () => {
  expect(pathInput(['/tmp/a.txt', "/tmp/my file's.txt"], true)).toBe(`/tmp/a.txt '/tmp/my file'\\''s.txt' `)
  expect(pathInput(['/tmp/a b.png'], true)).toBe('\x1b[200~/tmp/a\\ b.png\x1b[201~ ')
  expect(pathInput(['/tmp/a b.png'], false)).toBe(`'/tmp/a b.png' `)
  expect(pathInput(['C:\\My Files\\a.txt'], true)).toBe('"C:\\My Files\\a.txt" ')
})

test('line breaks and escapes in a path are not typed as is', () => {
  for (const path of ['/tmp/a\nrm -rf x', '/tmp/\x1b[201~\r.png', 'C:\\a\r\nb'])
    for (const bracketed of [true, false])
      // oxlint-disable-next-line no-control-regex
      expect(pathInput([path], bracketed)).not.toMatch(/[\r\n]|\x1b\[201~\r/)
})
