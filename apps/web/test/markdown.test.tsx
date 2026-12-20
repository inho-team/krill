import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Markdown } from '../src/agent/Markdown.js'
import { I18nProvider } from '../src/i18n/index.js'

const html = (text: string) =>
  render(
    <I18nProvider lang="ko">
      <Markdown text={text} />
    </I18nProvider>,
  ).container
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
afterEach(() => vi.unstubAllGlobals())

test('한국어 조사가 붙은 굵은 글씨', () =>
  expect(html('**서울(본사)**은 빠르다').querySelector('strong')?.textContent).toBe('서울(본사)'))

test('표와 할 일', () => {
  const c = html('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] 끝')
  expect(c.querySelector('[data-scroll-x] table')).not.toBeNull()
  expect(c.querySelector('input[type=checkbox]')).toHaveProperty('disabled', true)
})

test('제목, 중첩 목록, 인용, 취소선, 구분선', () => {
  const c = html('# 큰 제목\n\n- 가\n  - 나\n\n> 인용\n\n~~지움~~\n\n---')
  for (const sel of ['h1', 'ul ul li', 'blockquote', 'del', 'hr']) expect(c.querySelector(sel), sel).not.toBeNull()
})

test('줄바꿈 하나를 지킨다', () => {
  const c = html('가\n나')
  expect(c.querySelectorAll('br')).toHaveLength(1)
  expect(html('`가\n나`').querySelectorAll('br')).toHaveLength(0)
})

test('HTML은 글자로 보인다', () => {
  const c = html('<img src=x onerror=alert(1)><b>굵게</b>\n\n<div>블록</div>')
  expect(c.querySelector('img, b')).toBeNull()
  expect(c.textContent).toContain('<b>굵게</b>')
  expect(c.textContent).toContain('<div>블록</div>')
})

test('이미지는 불러오지 않고 링크로 보인다', () => {
  const c = html('![그림](https://a.test/x.png)')
  expect(c.querySelector('img')).toBeNull()
  expect(c.querySelector('a')).toMatchObject({ href: 'https://a.test/x.png', textContent: '그림' })
})

test.each(['javascript:alert(1)', 'file:///etc/hosts', '/api/v1/hosts', 'mailto:a@b.c'])('%s는 글자', (u) => {
  const c = html(`[여기](${u})`)
  expect(c.querySelector('a')).toBeNull()
  expect(c.textContent).toBe('여기')
})

test('링크는 새 창으로 연다', () =>
  expect(html('https://a.test').querySelector('a')).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' }))

test('코드 블록의 언어 이름과 복사', async () => {
  const writeText = vi.fn(async () => undefined)
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }))
  const c = html('```ts\nconst a = 1\n\nconst b = 2\n```')
  expect(screen.getByText('ts')).toBeTruthy()
  expect(c.querySelector('[data-scroll-x] code')?.textContent).toBe('const a = 1\n\nconst b = 2\n')
  fireEvent.click(screen.getByRole('button', { name: '복사' }))
  await flush()
  expect(writeText).toHaveBeenCalledWith('const a = 1\n\nconst b = 2')
  expect(screen.getByRole('button', { name: '복사됨' })).toBeTruthy()
  writeText.mockRejectedValueOnce(new Error('거절'))
  fireEvent.click(screen.getByRole('button', { name: '복사됨' }))
  await flush()
  expect(screen.getByRole('button', { name: '복사하지 못함' })).toBeTruthy()
})
