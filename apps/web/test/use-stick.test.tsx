import { act, render } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useStick, type Stick } from '../src/agent/use-stick.js'

let grow: () => void
let stick: Stick
let height: number
/** 첫 줄과 둘째 줄의 문서 안 자리. */
let lines: [number, number][]

beforeEach(() => {
  height = 1000
  lines = [
    [0, 350],
    [350, 1000],
  ]
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        grow = run
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

function Pane() {
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const made = useStick(scroller, content)
  useLayoutEffect(() => {
    stick = made
  }, [made])
  return (
    <div ref={scroller} data-testid="s" onScroll={made.onScroll}>
      <div ref={content}>
        <p />
        <p />
      </div>
    </div>
  )
}

function open() {
  const el = render(<Pane />).getByTestId('s')
  let top = 0
  Object.defineProperties(el, {
    scrollHeight: { get: () => height },
    clientHeight: { configurable: true, get: () => 400 },
    scrollTop: {
      get: () => top,
      set: (v: number) => {
        top = Math.max(0, Math.min(v, height - el.clientHeight))
      },
    },
  })
  el.getBoundingClientRect = () => ({ top: 100, bottom: 500 }) as DOMRect
  el.querySelectorAll('p').forEach((p, i) => {
    p.getBoundingClientRect = () => ({ top: 100 + lines[i]![0] - top, bottom: 100 + lines[i]![1] - top }) as DOMRect
  })
  const scroll = () => act(() => void el.dispatchEvent(new Event('scroll', { bubbles: true })))
  const scrollTo = (v: number) => {
    el.scrollTop = v
    scroll()
  }
  return { el, scroll, scrollTo }
}

test('바닥에 있으면 내용이 늘어도 바닥에 머문다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(900)
})

test('내용이 먼저 늘고 scroll 이벤트가 늦게 와도 바닥을 놓치지 않는다', () => {
  const { el, scroll, scrollTo } = open()
  scrollTo(600)
  height = 1300
  scroll()
  grow()
  expect(el.scrollTop).toBe(900)
})

test('위를 읽는 중이면 그대로 두고, 바닥으로 돌아오면 다시 머문다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(500)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(500)
  scrollTo(896)
  height = 1500
  grow()
  expect(el.scrollTop).toBe(1100)
})

/** 둘째 줄 위의 내용이 delta만큼 늘었다. */
const push = (delta: number) => {
  height += delta
  lines = [
    [0, 350 + delta],
    [350 + delta, 1000 + delta],
  ]
}

test('위쪽 내용이 늘면 읽던 줄을 제자리에 둔다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(400)
  push(200)
  grow()
  expect(el.scrollTop).toBe(600)
  grow()
  expect(el.scrollTop).toBe(600)
})

test('위가 잘린 첫 줄이 늘면 그 아래에서 읽던 줄을 제자리에 둔다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(250) // 첫 줄은 위가 잘려 있고, 둘째 줄은 처음부터 보인다.
  push(200)
  grow()
  expect(el.scrollTop).toBe(450)
})

test('스크롤하는 도중에 위쪽이 늘어도 늘어난 만큼만 옮긴다', () => {
  const { el, scroll, scrollTo } = open()
  scrollTo(600)
  scrollTo(500)
  push(200)
  el.scrollTop = 450 // 사용자가 50 올린 것과 겹쳤다.
  scroll()
  expect(el.scrollTop).toBe(650)
  grow()
  expect(el.scrollTop).toBe(650)
})

test('읽던 줄보다 아래가 늘면 움직이지 않는다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(400)
  height = 1500
  lines = [
    [0, 350],
    [350, 1500],
  ]
  grow()
  expect(el.scrollTop).toBe(400)
})

test('글을 보내면 다시 바닥에 머문다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(100)
  act(() => stick.follow())
  height = 1200
  grow()
  expect(el.scrollTop).toBe(800)
})

test('바닥에서 48px까지는 이동 버튼을 숨기고 49px에서 표시한다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(552)
  expect(stick.showJump).toBe(false)
  scrollTo(551)
  expect(stick.showJump).toBe(true)
  height += 300
  grow()
  expect(el.scrollTop).toBe(551)
  act(() => {
    stick.follow()
    stick.settle()
  })
  expect(stick.showJump).toBe(false)
  expect(el.scrollTop).toBe(900)
})

test('5px 올려 읽으면 새 글이 와도 움직이지 않고 4px까지 내려오면 다시 따라간다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(595)
  act(() => {
    height += 100
    grow()
  })
  expect(el.scrollTop).toBe(595)
  expect(stick.showJump).toBe(true)
  scrollTo(696)
  expect(stick.showJump).toBe(false)
  height += 100
  grow()
  expect(el.scrollTop).toBe(800)
})

test('편집창이 열리면서 브라우저가 스크롤을 먼저 줄여도 바닥에 머문다', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  Object.defineProperty(el, 'clientHeight', { get: () => 450 })
  height = 1050
  scrollTo(556)
  grow()
  expect(el.scrollTop).toBe(600)
})
