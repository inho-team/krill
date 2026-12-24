import type { AgentItem, AgentVisual } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AgentItems, type VisualSource } from '../src/agent/AgentItems.js'
import { I18nProvider } from '../src/i18n/index.js'

const page = (over: Partial<AgentVisual & { ok: true }> = {}): AgentVisual => ({
  ok: true,
  html: '<p>차트</p>',
  isolated: false,
  links: [],
  ...over,
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const frame = () => document.querySelector('iframe')!
const channelOf = (f: HTMLIFrameElement) => /"channel":"([a-f0-9]+)"/.exec(f.getAttribute('srcdoc')!)![1]!
const post = (data: object, source: unknown = frame().contentWindow) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent('message', { data, source: source as Window }))
  })

async function show(read: VisualSource['read'], part: object = {}, mobile = false) {
  const items: AgentItem[] = [
    { id: 'a1', revision: 1, kind: 'assistant', text: '', parts: [{ kind: 'visual', file: 'a.html', ...part }] },
  ]
  const r = render(
    <div className="kr" style={{ '--bg': '#0e0f12' } as React.CSSProperties}>
      <I18nProvider lang="ko">
        <AgentItems
          items={items}

          working={false}
          mobile={mobile}
          visuals={{ read }}
          onApprove={() => undefined}
          onAnswer={async () => 'sent'}
        />
      </I18nProvider>
    </div>,
  )
  await flush()
  return r
}

let open: ReturnType<typeof vi.fn>
const activation = (isActive: boolean | undefined) =>
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator), { userActivation: isActive === undefined ? undefined : { isActive } }),
  )
beforeEach(() => {
  open = vi.fn()
  vi.stubGlobal('open', open)
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.className = ''
})

test('격리된 틀에 띄운다', async () => {
  const read = vi.fn(async () => page())
  await show(read, { title: '지연 시간' })
  expect(read).toHaveBeenCalledWith('a.html', 'ko', expect.any(AbortSignal))
  expect(frame().getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame().getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(frame().title).toBe('지연 시간')
  expect(frame().getAttribute('srcdoc')).toContain('<p>차트</p>')
})

test('제목이 없으면 파일 이름', async () => {
  await show(async () => page())
  expect(frame().title).toBe('a.html')
  expect(screen.getByText('a.html')).toBeTruthy()
})

test.each([
  ['missing', '그림 파일이 없습니다.'],
  ['unreadable', '그림을 열 수 없습니다(너무 크거나 HTML이 아님).'],
  ['unsupported', '이 기기의 orca를 업데이트해야 볼 수 있습니다.'],
] as const)('%s', async (reason, text) => {
  await show(async () => ({ ok: false, reason }))
  expect(screen.getByText(text)).toBeTruthy()
  expect(document.querySelector('iframe')).toBeNull()
})

test('읽지 못하면 다시 시도한다', async () => {
  const read = vi.fn(async () => page()).mockRejectedValueOnce(new Error('끊김'))
  await show(read)
  expect(screen.getByText('그림을 읽지 못했습니다.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
  await flush()
  expect(frame()).toBeTruthy()
})

test('너무 많으면 읽지 않고 이유와 파일 이름을 보인다', async () => {
  const read = vi.fn(async () => page())
  await show(read, { over: true })
  expect(screen.getByText('그림이 너무 많아 표시하지 않았습니다.')).toBeTruthy()
  expect(screen.getByText('a.html')).toBeTruthy()
  expect(read).not.toHaveBeenCalled()
})

test('높이는 그 틀이 맞는 채널로 보낸 것만 듣는다', async () => {
  await show(async () => page())
  const size = (height: number, channel = channelOf(frame())) => ({ type: 'orca-visual-size', channel, height })
  await post(size(300))
  expect(frame().style.height).toBe('300px')
  await post(size(500), window)
  await post(size(500, 'f'.repeat(32)))
  expect(frame().style.height).toBe('300px')
  await post(size(5000))
  expect(frame().style.height).toBe('4000px')
  await post(size(10))
  expect(frame().style.height).toBe('80px')
})

test('링크는 사람이 그 그림을 누른 직후에만 연다', async () => {
  await show(async () => page())
  const link = { type: 'orca-visual-open-link', channel: channelOf(frame()), url: 'https://a.test/' }
  activation(true)
  await post(link)
  expect(open).not.toHaveBeenCalled()
  frame().focus()
  expect(document.activeElement).toBe(frame())
  for (const state of [false, undefined]) {
    activation(state)
    await post(link)
  }
  expect(open).not.toHaveBeenCalled()
  activation(true)
  await post(link)
  expect(open).toHaveBeenCalledExactlyOnceWith('https://a.test/', '_blank', 'noopener,noreferrer')
})

test('이미지가 든 그림은 원래 있던 링크만 연다', async () => {
  await show(async () => page({ isolated: true, links: ['https://a.test/'] }))
  expect(frame().getAttribute('srcdoc')).not.toContain('https://cdn.jsdelivr.net')
  activation(true)
  frame().focus()
  const link = (url: string) => ({ type: 'orca-visual-open-link', channel: channelOf(frame()), url })
  await post(link('https://b.test/'))
  expect(open).not.toHaveBeenCalled()
  await post(link('https://a.test/'))
  expect(open).toHaveBeenCalledOnce()
})

test('새로 고침이 겹치면 마지막에 시작한 것이 남는다', async () => {
  const waits: ((v: AgentVisual) => void)[] = []
  const signals: AbortSignal[] = []
  await show((_f, _l, signal) => {
    signals.push(signal)
    return new Promise((ok) => waits.push(ok))
  })
  await act(async () => waits[0]!(page({ html: '처음' })))
  const refresh = screen.getByRole('button', { name: '새로 고침' })
  fireEvent.click(refresh)
  fireEvent.click(refresh)
  expect(signals[1]!.aborted).toBe(true)
  await act(async () => waits[2]!(page({ html: '셋째' })))
  await act(async () => waits[1]!(page({ html: '둘째' })))
  expect(frame().getAttribute('srcdoc')).toContain('셋째')
})

test('사라지면 읽기를 멈춘다', async () => {
  let seen: AbortSignal | undefined
  const r = await show((_f, _l, signal) => {
    seen = signal
    return new Promise(() => undefined)
  })
  r.unmount()
  expect(seen!.aborted).toBe(true)
})

test('테마를 바꾸면 틀을 다시 만들지 않고 알린다', async () => {
  await show(async () => page())
  const before = frame()
  const doc = before.getAttribute('srcdoc')
  const sent = vi.spyOn(before.contentWindow!, 'postMessage')
  await act(async () => {
    document.documentElement.className = 'light'
    await new Promise((r) => setTimeout(r, 0))
  })
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({ colorScheme: 'light', channel: channelOf(before) }), '*')
  expect(frame()).toBe(before)
  expect(frame().getAttribute('srcdoc')).toBe(doc)
})

test.each([false, true])('크게 보기(폰 %s)', async (mobile) => {
  await show(async () => page(), { title: '지연 시간' }, mobile)
  const big = () => fireEvent.click(screen.getByRole('button', { name: '크게 보기' }))
  big()
  const dialog = screen.getByRole('dialog', { name: '지연 시간' })
  expect(dialog.querySelector('iframe')!.style.height).toBe('100%')
  expect(dialog.style.borderRadius).toBe(mobile ? '0' : '14px')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  big()
  fireEvent.click(screen.getByRole('button', { name: '닫기' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('화면에서 멀어지면 틀을 내리고 높이를 남기며, 돌아오면 다시 읽지 않는다', async () => {
  let tell: (near: boolean, size?: number) => void = () => undefined
  let options: IntersectionObserverInit | undefined
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(run: (e: object[]) => void, o: IntersectionObserverInit) {
        options = o
        tell = (isIntersecting, size = 100) => run([{ isIntersecting, boundingClientRect: { width: size } }])
      }
      observe() {}
      disconnect() {}
    },
  )
  const read = vi.fn(async () => page())
  await show(read)
  expect(options).toMatchObject({ rootMargin: '800px 0px' })
  expect(read).not.toHaveBeenCalled()
  await act(async () => tell(true))
  await post({ type: 'orca-visual-size', channel: channelOf(frame()), height: 300 })
  await act(async () => tell(false, 0))
  expect(frame()).toBeTruthy()
  await act(async () => tell(false))
  expect(document.querySelector('iframe')).toBeNull()
  expect(document.querySelector<HTMLElement>('[data-visual-space]')!.style.minHeight).toBe('300px')
  await act(async () => tell(true))
  expect(frame().style.height).toBe('300px')
  expect(read).toHaveBeenCalledOnce()
})
