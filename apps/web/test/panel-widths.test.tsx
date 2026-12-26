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
  // When it narrows, shrinks the right side first to leave 560 in the center.
  [1180, { left: 280, right: 360 }, { left: 280, right: 290 }],
  [1160, { left: 480, right: 720 }, { left: 270, right: 280 }],
  [900, { left: 480, right: 360 }, { left: 291, right: 360 }],
  [2400, { left: 9999, right: 1 }, { left: 480, right: 280 }],
])('fits the panel widths at width %i', (vw, want, got) => expect(fitWidths(want, vw)).toEqual(got))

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

test('dragging changes it, reopening keeps it, and a double click restores the initial width', async () => {
  const r = await rig()
  drag(left(), 60)
  drag(right(), -40)
  expect([now(left()), now(right())]).toEqual([340, 400])
  // Ignores movement after release.
  fireEvent.pointerMove(left(), { pointerId: 1, clientX: 900 })
  expect(now(left())).toBe(340)
  r.unmount()
  await rig()
  expect([now(left()), now(right())]).toEqual([340, 400])
  fireEvent.doubleClick(left())
  expect(now(left())).toBe(280)
})

test('it cannot get too narrow or too wide, and widening one side leaves the other alone', async () => {
  await rig()
  drag(left(), -900)
  expect(now(left())).toBe(220)
  drag(right(), -2000)
  expect(now(right())).toBe(1440 - 48 - 560 - 220 - 2)
  expect(now(left())).toBe(220)
})

test('arrow keys change it, and there is no handle in a drawer', async () => {
  const r = await rig()
  fireEvent.keyDown(left(), { key: 'ArrowRight' })
  fireEvent.keyDown(right(), { key: 'ArrowRight' })
  expect([now(left()), now(right())]).toEqual([296, 344])
  r.unmount()
  await rig(820)
  expect(screen.queryByRole('separator')).toBeNull()
})

test('uses the initial width when the saved value is damaged', async () => {
  localStorage.setItem('pitter.panelWidths', '{"left":"x"')
  await rig()
  expect([now(left()), now(right())]).toEqual([280, 360])
})
