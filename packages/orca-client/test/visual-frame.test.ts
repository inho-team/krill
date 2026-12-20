import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import {
  buildVisualDocument,
  createHeightGovernor,
  newVisualChannel,
  readVisualMessage,
  visualThemeMessage,
} from '../src/visual-frame.js'

const theme = { colorScheme: 'dark' as const, tokens: { '--background': '#0e0f12', '--foreground': '#e6e8ec' } }
const doc = (isolated: boolean) =>
  buildVisualDocument({ html: '<p>그림</p>', channel: 'c'.repeat(32), theme, isolated })
const csp = (html: string) => /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!

test('브라우저 묶음은 node 모듈과 외부 패키지를 쓰지 않는다', () => {
  const js = readFileSync(new URL('../out/visual-frame.mjs', import.meta.url), 'utf8')
  expect(js).not.toMatch(/\bimport\b[^;\n]*from\s*["']/)
  expect(js).not.toContain('node:')
})

test('보통 그림은 정한 주소 여섯 곳만, 통신은 모두 막는다', () => {
  const p = csp(doc(false))
  expect([...new Set(p.match(/https:\/\/[^\s;]+/g))].sort()).toEqual([
    'https://cdn.jsdelivr.net',
    'https://cdnjs.cloudflare.com',
    'https://esm.sh',
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
    'https://unpkg.com',
  ])
  for (const rule of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'"])
    expect(p).toContain(rule)
})

test('이미지가 든 그림은 외부 주소와 그림의 스크립트를 막는다', () => {
  const p = csp(doc(true))
  expect(p).not.toContain('https://')
  expect(p).toMatch(/script-src 'nonce-[a-f0-9]{32}';/)
})

test('막는 규칙이 그림의 HTML보다 앞에 있다', () => {
  const html = doc(false)
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<p>그림</p>'))
  expect(html.indexOf('<p>그림</p>')).toBeGreaterThan(0)
})

test('높이와 링크만, 채널이 맞을 때만 받는다', () => {
  const channel = newVisualChannel()
  // 메시지 이름은 묶은 문서가 실제로 보내는 것을 쓴다.
  const send = (type: string, rest: object, c = channel) => readVisualMessage({ type, channel: c, ...rest }, channel)
  expect(send('orca-visual-size', { height: 320 })).toEqual({ kind: 'size', height: 320 })
  expect(send('orca-visual-open-link', { url: 'https://a.test/' })).toEqual({
    kind: 'open-link',
    url: 'https://a.test/',
  })
  expect(send('orca-visual-size', { height: 320 }, newVisualChannel())).toBeNull()
  expect(send('orca-visual-open-link', { url: 'javascript:alert(1)' })).toBeNull()
  expect(send('orca-visual-reader-scroll', { input: 'touch' })).toBeNull()
  expect(readVisualMessage('x', channel)).toBeNull()
})

test('테마 메시지와 높이 한도', () => {
  expect(visualThemeMessage(theme, 'c1')).toMatchObject({
    channel: 'c1',
    colorScheme: 'dark',
    css: expect.stringContaining('--background:#0e0f12'),
  })
  const g = createHeightGovernor()
  expect(g.decide(9000, 0)).toEqual({ kind: 'apply', height: 4000 })
  expect(g.decide(10, 1)).toEqual({ kind: 'apply', height: 80 })
})
