import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { TranscriptContext } from '../src/agent/VirtualRows.js'
import { Markdown } from '../src/agent/Markdown.js'
import { I18nProvider } from '../src/i18n/index.js'

const html = (text: string) =>
  render(
    <I18nProvider lang="ko">
      <Markdown text={text} />
    </I18nProvider>,
  ).container
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
  else Reflect.deleteProperty(navigator, 'clipboard')
})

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

test('범위를 나타내는 물결표는 취소선이 아니다', () => {
  const c = html('지연은 3~5분, 많으면 10~15분이다.')
  expect(c.querySelector('del')).toBeNull()
  expect(c.textContent).toContain('3~5분, 많으면 10~15분')
})

test.each([
  ['자세한 내용은 https://a.test/report에 있다', 'https://a.test/report', '에 있다'],
  ['https://a.test에서 본다', 'https://a.test/', '에서 본다'],
  ['https://a.test/wiki/서울 을 본다', 'https://a.test/wiki/%EC%84%9C%EC%9A%B8', ' 을 본다'],
  ['[원본](https://a.test/report에)', 'https://a.test/report%EC%97%90', ''],
])('주소 뒤에 붙은 조사는 링크에 넣지 않는다: %s', (text, href, after) => {
  const p = html(text).querySelector('p')!
  const a = p.querySelector('a')!
  expect(a.href).toBe(href)
  expect(p.textContent.split(a.textContent)[1]).toBe(after)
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
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const c = html('```ts\nconst a = 1\n\nconst b = 2\n```')
  expect(screen.getByText('TypeScript')).toBeTruthy()
  expect(c.querySelector('[data-scroll-x] code')?.textContent).toBe('const a = 1\n\nconst b = 2\n')
  fireEvent.click(screen.getByRole('button', { name: '코드 복사' }))
  await flush()
  expect(writeText).toHaveBeenCalledWith('const a = 1\n\nconst b = 2')
  expect(screen.getByRole('button', { name: '복사됨' })).toBeTruthy()
  writeText.mockRejectedValueOnce(new Error('거절'))
  fireEvent.click(screen.getByRole('button', { name: '복사됨' }))
  await flush()
  expect(screen.getByRole('button', { name: '복사하지 못함' })).toBeTruthy()
})

test('가상 목록에서 다시 그려도 메시지와 코드 블록마다 줄바꿈 선택을 구분한다', () => {
  const viewport = {
    wrappedCode: new Set<string>(),
    scroller: { current: null },
    navigation: { current: null },
    settle: vi.fn(),
  }
  const show = (source: string) =>
    render(
      <I18nProvider lang="ko">
        <TranscriptContext.Provider value={viewport}>
          <Markdown source={source} text={'~~~\nfirst\n~~~\n\n~~~\nsecond\n~~~'} />
        </TranscriptContext.Provider>
      </I18nProvider>,
    )
  const first = show('a')
  fireEvent.click(screen.getAllByRole('button', { name: '줄바꿈 켜기' })[1]!)
  first.unmount()
  const next = show('b')
  expect(screen.queryByRole('button', { pressed: true })).toBeNull()
  next.unmount()
  const again = show('a')
  expect(again.container.querySelector('pre[data-wrapped]')?.textContent).toBe('second\n')
  fireEvent.click(screen.getByRole('button', { name: '줄바꿈 끄기' }))
  expect(viewport.wrappedCode.size).toBe(0)
})

test('강조된 코드도 공백과 한글을 보존해 복사한다', async () => {
  const writeText = vi.fn(async () => undefined)
  const source = 'const name = "한글"  \nconsole.log(name)'
  html('~~~ts\n' + source + '\n~~~')
  await screen.findByText('const', { selector: '[data-token="keyword"]' }, { timeout: 4000 })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  fireEvent.click(screen.getByRole('button', { name: '줄바꿈 켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '코드 복사' }))
  await flush()
  expect(writeText).toHaveBeenCalledWith(source)
})
