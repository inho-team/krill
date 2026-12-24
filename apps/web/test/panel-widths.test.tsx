import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { fitWidths } from '../src/chrome/panel-widths.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const initial = window.innerWidth
beforeEach(() => localStorage.clear())
afterEach(() => {
  localStorage.clear()
  window.innerWidth = initial
})

test.each([
  [1440, { left: 280, right: 360 }, { left: 280, right: 360 }],
  // 좁아지면 가운데 560을 남기도록 오른쪽부터 줄인다.
  [1180, { left: 280, right: 360 }, { left: 280, right: 290 }],
  [1160, { left: 480, right: 720 }, { left: 270, right: 280 }],
  [900, { left: 480, right: 360 }, { left: 291, right: 360 }],
  [2400, { left: 9999, right: 1 }, { left: 480, right: 280 }],
])('폭 %i에서 패널 폭을 맞춘다', (vw, want, got) => expect(fitWidths(want, vw)).toEqual(got))

async function rig(width = 1440) {
  window.innerWidth = width
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const r = render(
    <I18nProvider lang="en">
      <App store={createPitterStore(fake.client)} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await act(() => new Promise((f) => setTimeout(f, 0)))
  return r
}
const left = () => screen.getByRole('separator', { name: 'Resize left panel' })
const right = () => screen.getByRole('separator', { name: 'Resize right panel' })
const now = (el: HTMLElement) => Number(el.getAttribute('aria-valuenow'))
const drag = (el: HTMLElement, dx: number) => {
  fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 500 })
  fireEvent.pointerMove(el, { pointerId: 1, clientX: 500 + dx })
  fireEvent.pointerUp(el, { pointerId: 1 })
}

test('끌면 바뀌고, 다시 열어도 그 폭이고, 두 번 누르면 처음 폭이다', async () => {
  const r = await rig()
  drag(left(), 60)
  drag(right(), -40)
  expect([now(left()), now(right())]).toEqual([340, 400])
  // 손을 뗀 뒤의 움직임은 무시한다.
  fireEvent.pointerMove(left(), { pointerId: 1, clientX: 900 })
  expect(now(left())).toBe(340)
  r.unmount()
  await rig()
  expect([now(left()), now(right())]).toEqual([340, 400])
  fireEvent.doubleClick(left())
  expect(now(left())).toBe(280)
})

test('너무 좁거나 넓게는 안 되고, 한쪽을 넓혀도 다른 쪽은 그대로다', async () => {
  await rig()
  drag(left(), -900)
  expect(now(left())).toBe(220)
  drag(right(), -2000)
  expect(now(right())).toBe(1440 - 48 - 560 - 220 - 2)
  expect(now(left())).toBe(220)
})

test('화살표 키로 바꾸고, 서랍일 때는 손잡이가 없다', async () => {
  const r = await rig()
  fireEvent.keyDown(left(), { key: 'ArrowRight' })
  fireEvent.keyDown(right(), { key: 'ArrowRight' })
  expect([now(left()), now(right())]).toEqual([296, 344])
  r.unmount()
  await rig(820)
  expect(screen.queryByRole('separator')).toBeNull()
})

test('저장한 값이 깨져 있으면 처음 폭을 쓴다', async () => {
  localStorage.setItem('pitter.panelWidths', '{"left":"x"')
  await rig()
  expect([now(left()), now(right())]).toEqual([280, 360])
})
