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

test('bold text followed by a Korean particle', () =>
  expect(html('**서울(본사)**은 빠르다').querySelector('strong')?.textContent).toBe('서울(본사)'))

test('tables and tasks', () => {
  const c = html('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done')
  expect(c.querySelector('[data-scroll-x] table')).not.toBeNull()
  expect(c.querySelector('input[type=checkbox]')).toHaveProperty('disabled', true)
})

test('headings, nested lists, quotes, strikethrough and rules', () => {
  const c = html('# Big title\n\n- a\n  - b\n\n> quote\n\n~~deleted~~\n\n---')
  for (const sel of ['h1', 'ul ul li', 'blockquote', 'del', 'hr']) expect(c.querySelector(sel), sel).not.toBeNull()
})

test('a tilde for a range is not strikethrough', () => {
  const c = html('The delay is 3~5 min, or 10~15 min at most.')
  expect(c.querySelector('del')).toBeNull()
  expect(c.textContent).toContain('3~5 min, or 10~15 min')
})

test.each([
  ['자세한 내용은 https://a.test/report에 있다', 'https://a.test/report', '에 있다'],
  ['https://a.test에서 본다', 'https://a.test/', '에서 본다'],
  ['https://a.test/wiki/서울 을 본다', 'https://a.test/wiki/%EC%84%9C%EC%9A%B8', ' 을 본다'],
  ['[원본](https://a.test/report에)', 'https://a.test/report%EC%97%90', ''],
])('does not include a particle attached after an address in the link: %s', (text, href, after) => {
  const p = html(text).querySelector('p')!
  const a = p.querySelector('a')!
  expect(a.href).toBe(href)
  expect(p.textContent.split(a.textContent)[1]).toBe(after)
})

test('keeps a single line break', () => {
  const c = html('a\nb')
  expect(c.querySelectorAll('br')).toHaveLength(1)
  expect(html('`a\nb`').querySelectorAll('br')).toHaveLength(0)
})

test('HTML shows as text', () => {
  const c = html('<img src=x onerror=alert(1)><b>bold</b>\n\n<div>block</div>')
  expect(c.querySelector('img, b')).toBeNull()
  expect(c.textContent).toContain('<b>bold</b>')
  expect(c.textContent).toContain('<div>block</div>')
})

test('images are shown as links without loading', () => {
  const c = html('![image](https://a.test/x.png)')
  expect(c.querySelector('img')).toBeNull()
  expect(c.querySelector('a')).toMatchObject({ href: 'https://a.test/x.png', textContent: 'image' })
})

test.each(['javascript:alert(1)', 'file:///etc/hosts', '/api/v1/hosts', 'mailto:a@b.c'])('%s stays text', (u) => {
  const c = html(`[here](${u})`)
  expect(c.querySelector('a')).toBeNull()
  expect(c.textContent).toBe('here')
})

test('links open in a new window', () =>
  expect(html('https://a.test').querySelector('a')).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' }))

test('the language name and copy of a code block', async () => {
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

test('line wrap choices stay separate per message and code block even when the virtual list redraws them', () => {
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

test('highlighted code is copied with spaces and Hangul preserved', async () => {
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
